/**
 * ADRAB / SADIE Backend — Persistent Private Storage Service
 *
 * Implements authenticated file uploads and downloads for surgical cases,
 * private encrypted/protected storage in Supabase Storage (`case-files` bucket)
 * with local development disk storage fallback, cryptographic SHA-256 integrity hashing,
 * secure short-lived signed upload and download URLs, direct-to-storage large image protocol (up to 2 GB),
 * and safe failure/rollback handling.
 *
 * Clinical Safety Invariant:
 * Strictly storage, metadata tracking, and audit logging only.
 * Does NOT perform medical image analysis, rubric grading, or clinical measurement extraction.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { SupabaseClient } from '@supabase/supabase-js';
import { CaseFile } from '../../src/types/index.js';
import {
  AuthUser,
  AppError,
  BadRequestError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
} from '../types/api.js';
import {
  IDatabaseAdapter,
  StoredFileRecord,
  UploadSessionRecord,
  ChecksumVerificationStatus,
  StorageProvider,
} from '../types/database.js';
import { getDatabaseAdapter } from '../db/index.js';
import { getSupabaseAdminClient } from '../db/client.js';
import { getServerEnv } from '../config/env.js';
import { CasesService, getCasesService } from './cases-service.js';

export type { StoredFileRecord } from '../types/database.js';

export interface UploadInput {
  name: string;
  buffer: Buffer;
  mimeType?: string;
  isKeyImaging?: boolean;
}

export interface SignedUrlResult {
  url: string;
  signedUrl?: string;
  token: string;
  expiresAt: string;
  expiresInSeconds: number;
}

export interface CreateUploadSessionInput {
  filename: string;
  declaredSizeBytes: number;
  mimeType?: string;
  clientDeclaredSha256?: string;
  isKeyImaging?: boolean;
}

export interface UploadSessionResponse {
  sessionId: string;
  uploadUrl: string;
  uploadMethod: 'signed-put' | 'resumable-tus';
  storagePath: string;
  bucketName: string;
  expiresAt: string;
  expiresInSeconds: number;
  tusEndpoint?: string;
  uploadToken?: string;
  signedPutUrl?: string;
  chunkSizeBytes?: number;
  headers?: Record<string, string>;
  metadata?: Record<string, string>;
  maxSizeBytes: number;
  planTier: StoragePlanTier;
}

export interface ConfirmUploadInput {
  sessionId: string;
  actualSizeBytes?: number;
  clientSha256?: string;
}

// Official Supabase Platform Limits:
// - Free: 50 MB hard global file size cap
// - Pro: Up to 500 GB file upload limit (configurable per project/bucket)
// - Team: Up to 500 GB file upload limit
// - Enterprise: Custom upload size and storage capacity
export type StoragePlanTier = 'free' | 'pro' | 'team' | 'enterprise';

export const SUPABASE_OFFICIAL_LIMITS_BYTES: Record<StoragePlanTier, number> = {
  free: 50 * 1024 * 1024, // 50 MB (52,428,800 bytes) hard ceiling on Supabase Free Plan
  pro: 500 * 1024 * 1024 * 1024, // Up to 500 GB on Supabase Pro Plan
  team: 500 * 1024 * 1024 * 1024, // Up to 500 GB on Supabase Team Plan
  enterprise: 5000 * 1024 * 1024 * 1024, // Custom / multi-terabyte on Enterprise
};

// ADRAB Application-Level Default Limits:
// This is ADRAB's internal application governance cap for clinical imaging datasets
// (e.g. volumetric CT/CBCT scans and 3D STL models). It is NOT a Supabase platform cap.
export const DEFAULT_ADRAB_APP_LIMIT_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB default application cap

// Backward compatibility aliases
export const PLAN_LIMITS_BYTES = SUPABASE_OFFICIAL_LIMITS_BYTES;
export const MAX_LARGE_FILE_SIZE_BYTES = DEFAULT_ADRAB_APP_LIMIT_BYTES;

// Recommended chunk size for S3/Supabase Storage multipart TUS uploads
export const TUS_CHUNK_SIZE_BYTES = 6 * 1024 * 1024; // 6 MB (6,291,456 bytes)

export interface StorageLimits {
  planTier: StoragePlanTier;
  maxFileSizeBytes: number;
  resumableThresholdBytes: number;
  chunkSizeBytes: number;
}

// Maximum buffered upload size: 100 MB for local, 4.5 MB serverless limit
export const MAX_FILE_SIZE_BYTES = 100 * 1024 * 1024;
export const SERVERLESS_BODY_LIMIT_BYTES = 4.5 * 1024 * 1024;

// Whitelist of allowable clinical imaging and documentation formats
export const ALLOWED_EXTENSIONS: Record<string, { type: CaseFile['type']; viewType: CaseFile['viewType']; defaultMime: string }> = {
  '.dcm': { type: 'CT 3D', viewType: 'axial', defaultMime: 'application/dicom' },
  '.dicom': { type: 'CT 3D', viewType: 'axial', defaultMime: 'application/dicom' },
  '.nrrd': { type: 'CT 3D', viewType: '3d', defaultMime: 'application/octet-stream' },
  '.stl': { type: 'CT 3D', viewType: '3d', defaultMime: 'model/stl' },
  '.obj': { type: 'CT 3D', viewType: '3d', defaultMime: 'model/obj' },
  '.vtk': { type: 'CT 3D', viewType: '3d', defaultMime: 'application/octet-stream' },
  '.nii': { type: 'CT 3D', viewType: '3d', defaultMime: 'application/x-nifti' },
  '.nii.gz': { type: 'CT 3D', viewType: '3d', defaultMime: 'application/gzip' },
  '.tif': { type: 'Cephalometric X-ray', viewType: 'xray', defaultMime: 'image/tiff' },
  '.tiff': { type: 'Cephalometric X-ray', viewType: 'xray', defaultMime: 'image/tiff' },
  '.jpg': { type: 'Clinical Photo', viewType: 'xray', defaultMime: 'image/jpeg' },
  '.jpeg': { type: 'Clinical Photo', viewType: 'xray', defaultMime: 'image/jpeg' },
  '.png': { type: 'Clinical Photo', viewType: 'xray', defaultMime: 'image/png' },
  '.pdf': { type: 'Cephalometric X-ray', viewType: 'xray', defaultMime: 'application/pdf' },
  '.zip': { type: 'CT 3D', viewType: 'axial', defaultMime: 'application/zip' },
  '.tar.gz': { type: 'CT 3D', viewType: 'axial', defaultMime: 'application/gzip' },
};

// Strictly disallowed executable/script extensions
export const BLOCKED_EXTENSIONS = new Set([
  '.exe', '.bat', '.cmd', '.sh', '.php', '.js', '.ts', '.py', '.vbs', '.msi', '.html', '.htm', '.com'
]);

/**
 * Extracts compound extensions (e.g. .nii.gz, .tar.gz) as well as standard extensions
 */
export function getFileExtension(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.nii.gz')) return '.nii.gz';
  if (lower.endsWith('.tar.gz')) return '.tar.gz';
  return path.extname(filename).toLowerCase();
}

/**
 * Resolves and validates the dedicated TUS resumable upload endpoint for Supabase Storage.
 *
 * Official Supabase Storage Specification:
 * - Standard projects: https://<project-ref>.storage.supabase.co/storage/v1/upload/resumable
 * - Dedicated storage hostname prevents routing large chunked uploads through standard API proxies.
 * - For custom domains, vanity domains, or self-hosted instances, SUPABASE_TUS_ENDPOINT provides
 *   an explicit override so hostnames are never guessed.
 */
export function resolveSupabaseTusEndpoint(
  supabaseUrl?: string,
  explicitEndpointOverride?: string
): string {
  // 1. Explicit override takes precedence (custom domains, vanity URLs, self-hosted)
  if (explicitEndpointOverride && explicitEndpointOverride.trim().length > 0) {
    const trimmed = explicitEndpointOverride.trim();
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new BadRequestError(`Invalid SUPABASE_TUS_ENDPOINT "${trimmed}". Must be a valid HTTP or HTTPS URL.`);
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new BadRequestError(`Invalid SUPABASE_TUS_ENDPOINT "${trimmed}". Protocol must be http: or https:.`);
    }

    // Ensure path ends with /storage/v1/upload/resumable
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    if (!cleanPath.endsWith('/storage/v1/upload/resumable')) {
      parsed.pathname = cleanPath === '' || cleanPath === '/'
        ? '/storage/v1/upload/resumable'
        : `${cleanPath}/storage/v1/upload/resumable`;
    }
    return parsed.toString();
  }

  // 2. Derive project reference from standard Supabase URL
  if (!supabaseUrl || supabaseUrl.trim().length === 0) {
    throw new BadRequestError('Cannot resolve TUS endpoint: SUPABASE_URL is not configured.');
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(supabaseUrl.trim());
  } catch {
    throw new BadRequestError(`Invalid SUPABASE_URL "${supabaseUrl}". Must be a valid HTTP or HTTPS URL.`);
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new BadRequestError(`Invalid SUPABASE_URL protocol "${parsedUrl.protocol}". Protocol must be http: or https:.`);
  }

  // Check for standard Supabase hostname: <project-ref>.supabase.co
  const standardMatch = parsedUrl.hostname.match(/^([a-z0-9_-]+)\.supabase\.co$/i);
  if (standardMatch) {
    const projectRef = standardMatch[1];
    return `https://${projectRef}.storage.supabase.co/storage/v1/upload/resumable`;
  }

  // 3. Localhost / local dev stack: use Kong gateway path directly without guessing external hostnames
  if (parsedUrl.hostname === 'localhost' || parsedUrl.hostname === '127.0.0.1') {
    return `${parsedUrl.origin}/storage/v1/upload/resumable`;
  }

  // 4. Non-standard Supabase deployments (custom domains, self-hosted):
  // Strictly avoid guessing hostnames; require explicit SUPABASE_TUS_ENDPOINT
  throw new BadRequestError(
    `Non-standard Supabase URL host "${parsedUrl.hostname}". To prevent misdirected uploads, do not guess storage hostnames. Please provide the dedicated TUS endpoint via the SUPABASE_TUS_ENDPOINT environment variable.`
  );
}

export class StorageService {
  private db: IDatabaseAdapter;
  private casesService: CasesService;
  private storageRoot: string;
  private signingSecret: string;
  private supabaseClient?: SupabaseClient;

  constructor(
    storageRoot = 'data/private_storage',
    db?: IDatabaseAdapter,
    casesService?: CasesService,
    signingSecret = 'adrab-internal-storage-signing-secret-key-32b',
    supabaseClient?: SupabaseClient
  ) {
    this.storageRoot = path.resolve(storageRoot);
    if (!fs.existsSync(this.storageRoot)) {
      try {
        fs.mkdirSync(this.storageRoot, { recursive: true });
      } catch {
        // May fail in read-only environments like Vercel; handled gracefully in cloud mode
      }
    }
    this.db = db || getDatabaseAdapter();
    this.casesService = casesService || getCasesService(this.db);
    this.signingSecret = process.env.STORAGE_SIGNING_SECRET || signingSecret;
    this.supabaseClient = supabaseClient;
  }

  /**
   * Resolves active storage provider.
   * Fail-safe invariant: In production, local storage is strictly disallowed.
   */
  public getStorageProvider(): StorageProvider {
    const isProd = process.env.NODE_ENV === 'production';

    // When an explicit Supabase client is injected (e.g. live cloud integration tests),
    // always route to Supabase Storage regardless of local-dev STORAGE_PROVIDER=local defaults.
    if (this.supabaseClient) {
      return 'supabase';
    }

    const explicitProvider = process.env.STORAGE_PROVIDER as StorageProvider | undefined;

    if (explicitProvider) {
      if (explicitProvider === 'supabase') {
        return 'supabase';
      }
      if (explicitProvider === 'local') {
        if (isProd) {
          throw new AppError(
            'Production configuration error: Local disk storage is disallowed in production. Private Supabase Storage bucket is required.',
            503,
            'STORAGE_UNCONFIGURED'
          );
        }
        return 'local';
      }
    }

    if (isProd) {
      try {
        const env = getServerEnv();
        if (!env.IS_CONFIGURED || !env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
          throw new AppError(
            'Production persistent storage is unconfigured. SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.',
            503,
            'STORAGE_UNCONFIGURED'
          );
        }
        return 'supabase';
      } catch (err) {
        if (err instanceof AppError) throw err;
        throw new AppError(
          'Production persistent storage is unconfigured. Supabase Storage credentials are required.',
          503,
          'STORAGE_UNCONFIGURED'
        );
      }
    }

    // In dev / test, use Supabase if client is explicitly provided or configured
    if (this.supabaseClient) {
      return 'supabase';
    }

    try {
      const env = getServerEnv();
      if (env.IS_CONFIGURED && env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
        return 'supabase';
      }
    } catch {
      // Fallback to local disk for development/testing
    }

    return 'local';
  }

  private getSupabase(): SupabaseClient {
    if (this.supabaseClient) {
      return this.supabaseClient;
    }
    return getSupabaseAdminClient();
  }

  private getBucketName(): string {
    return (
      (this.supabaseClient ? process.env.TEST_LIVE_STORAGE_BUCKET : undefined) ||
      process.env.SUPABASE_STORAGE_BUCKET ||
      'case-files'
    );
  }

  /**
   * Resolves active storage limits distinguishing:
   * 1. Official Supabase platform plan limits (Free: 50 MB; Pro: up to 500 GB; Team: up to 500 GB; Enterprise: custom).
   * 2. ADRAB application-level governance limits (default 2 GB for CT/CBCT datasets, configurable via STORAGE_MAX_FILE_SIZE_BYTES).
   * Note: Setting STORAGE_PLAN_TIER does not prove subscription status on Supabase; it instructs ADRAB which platform rules apply.
   */
  public getStorageLimits(): StorageLimits {
    const rawTier = (process.env.STORAGE_PLAN_TIER || '').trim().toLowerCase();
    const planTier: StoragePlanTier = (rawTier === 'free' || rawTier === 'pro' || rawTier === 'team' || rawTier === 'enterprise')
      ? (rawTier as StoragePlanTier)
      : (process.env.NODE_ENV === 'production' ? 'free' : 'pro');

    const platformCeiling = SUPABASE_OFFICIAL_LIMITS_BYTES[planTier];
    const customMax = parseInt(process.env.STORAGE_MAX_FILE_SIZE_BYTES || '', 10);
    let maxFileSizeBytes: number;

    if (planTier === 'free') {
      // Supabase Free plan strictly enforces a 50 MB global file size cap.
      // Even if an administrator specifies a higher application limit, it is clamped to 50 MB.
      maxFileSizeBytes = (!isNaN(customMax) && customMax > 0)
        ? Math.min(customMax, SUPABASE_OFFICIAL_LIMITS_BYTES.free)
        : SUPABASE_OFFICIAL_LIMITS_BYTES.free;
    } else {
      // Pro, Team, or Enterprise: use custom application limit or ADRAB's default application cap (2 GB)
      // Clamped to the official platform ceiling (up to 500 GB for Pro/Team)
      maxFileSizeBytes = (!isNaN(customMax) && customMax > 0)
        ? Math.min(customMax, platformCeiling)
        : DEFAULT_ADRAB_APP_LIMIT_BYTES;
    }

    const customThreshold = parseInt(process.env.STORAGE_RESUMABLE_THRESHOLD_BYTES || '', 10);
    const resumableThresholdBytes = (!isNaN(customThreshold) && customThreshold > 0)
      ? customThreshold
      : (planTier === 'free' ? 6 * 1024 * 1024 : 50 * 1024 * 1024);

    return {
      planTier,
      maxFileSizeBytes,
      resumableThresholdBytes,
      chunkSizeBytes: TUS_CHUNK_SIZE_BYTES,
    };
  }

  /**
   * Validates file upload constraints (size, extension, safety)
   */
  public validateFile(input: UploadInput): {
    ext: string;
    type: CaseFile['type'];
    viewType: CaseFile['viewType'];
    mimeType: string;
  } {
    if (!input.name || typeof input.name !== 'string' || input.name.trim().length === 0) {
      throw new BadRequestError('File name is mandatory and cannot be empty.');
    }

    if (!input.buffer || !(input.buffer instanceof Buffer)) {
      throw new BadRequestError('Invalid file payload. Expected a binary Buffer.');
    }

    if (input.buffer.length === 0) {
      throw new BadRequestError('File cannot be empty (0 bytes).');
    }

    if (input.buffer.length > MAX_FILE_SIZE_BYTES) {
      throw new BadRequestError(
        `File size (${(input.buffer.length / (1024 * 1024)).toFixed(2)} MB) exceeds maximum allowed limit of 100 MB.`
      );
    }

    const ext = getFileExtension(input.name);
    if (BLOCKED_EXTENSIONS.has(ext)) {
      throw new BadRequestError(`Security violation: File extension "${ext}" is strictly prohibited.`);
    }

    const mapping = ALLOWED_EXTENSIONS[ext];
    if (!mapping) {
      throw new BadRequestError(
        `Unsupported file type "${ext}". Allowed clinical formats: [${Object.keys(ALLOWED_EXTENSIONS).join(', ')}].`
      );
    }

    return {
      ext,
      type: mapping.type,
      viewType: mapping.viewType,
      mimeType: input.mimeType || mapping.defaultMime,
    };
  }

  /**
   * Saves a file buffer to private storage and persists metadata to database.
   * Supports both Supabase Storage and local disk with safe rollback on failure.
   */
  public async uploadFile(
    caseId: string,
    input: UploadInput,
    user: AuthUser
  ): Promise<StoredFileRecord> {
    if (!user || !user.id) {
      throw new UnauthorizedError('Authentication required to upload case files.');
    }

    const caseItem = await this.casesService.getCaseById(caseId, user);
    if (!this.casesService.canUpdateCase(caseItem, user)) {
      throw new ForbiddenError(
        `Access denied. Role "${user.role}" is not authorized to upload files to case "${caseId}".`
      );
    }

    const validated = this.validateFile(input);
    const sha256Hash = crypto.createHash('sha256').update(input.buffer).digest('hex');

    const fileId = this.db.driver === 'postgres'
      ? crypto.randomUUID()
      : `file-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const sanitizedName = path.basename(input.name).replace(/[^a-zA-Z0-9._-]/g, '_');
    const provider = this.getStorageProvider();
    const bucketName = this.getBucketName();

    let storagePath: string;

    if (provider === 'supabase') {
      const client = this.getSupabase();
      storagePath = `cases/${caseId}/${fileId}_${sanitizedName}`;

      const { error: uploadError } = await client.storage
        .from(bucketName)
        .upload(storagePath, input.buffer, {
          contentType: validated.mimeType,
          upsert: false,
        });

      if (uploadError) {
        throw new AppError(
          `Failed to persist file in Supabase Storage: ${uploadError.message}`,
          502,
          'STORAGE_GATEWAY_ERROR'
        );
      }
    } else {
      const caseDir = path.join(this.storageRoot, 'cases', caseId);
      if (!fs.existsSync(caseDir)) {
        fs.mkdirSync(caseDir, { recursive: true });
      }
      storagePath = path.join(caseDir, `${fileId}_${sanitizedName}`);

      try {
        fs.writeFileSync(storagePath, input.buffer);
      } catch (err) {
        throw new Error(`Failed to write file to private storage: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const sizeFormatted = input.buffer.length >= 1024 * 1024
      ? `${(input.buffer.length / (1024 * 1024)).toFixed(1)} MB`
      : `${(input.buffer.length / 1024).toFixed(0)} KB`;

    const nowIso = new Date().toISOString();
    const downloadEndpoint = `/api/cases/${caseId}/files/${fileId}/download`;

    const record: StoredFileRecord = {
      id: fileId,
      caseId,
      name: input.name,
      type: validated.type,
      size: sizeFormatted,
      sizeBytes: input.buffer.length,
      mimeType: validated.mimeType,
      storagePath,
      storageProvider: provider,
      bucketName: provider === 'supabase' ? bucketName : undefined,
      sha256Hash,
      checksumVerificationStatus: 'verified_server',
      status: 'available',
      uploaderId: user.id,
      uploadDate: 'Just now',
      url: downloadEndpoint,
      viewType: validated.viewType,
      isKeyImaging: Boolean(input.isKeyImaging),
      createdAt: nowIso,
    };

    try {
      await this.db.insertFileRecord(record);
    } catch (dbErr) {
      // Safe cleanup of orphaned storage on failure
      if (provider === 'supabase') {
        try {
          const client = this.getSupabase();
          await client.storage.from(bucketName).remove([storagePath]);
        } catch {
          // Ignore rollback failure
        }
      } else {
        if (fs.existsSync(storagePath)) {
          try {
            fs.unlinkSync(storagePath);
          } catch {
            // Ignore rollback failure
          }
        }
      }
      throw dbErr;
    }

    return record;
  }

  /**
   * Creates an upload session for direct-to-storage large image upload (up to 2 GB).
   * Generates a signed upload URL or resumable TUS upload parameters.
   */
  public async createUploadSession(
    caseId: string,
    input: CreateUploadSessionInput,
    user: AuthUser
  ): Promise<UploadSessionResponse> {
    if (!user || !user.id) {
      throw new UnauthorizedError('Authentication required to request upload authorization.');
    }

    const caseItem = await this.casesService.getCaseById(caseId, user);
    if (!this.casesService.canUpdateCase(caseItem, user)) {
      throw new ForbiddenError(
        `Access denied. Role "${user.role}" is not authorized to upload files to case "${caseId}".`
      );
    }

    if (!input.filename || typeof input.filename !== 'string' || input.filename.trim().length === 0) {
      throw new BadRequestError('Filename is required and cannot be empty.');
    }

    if (typeof input.declaredSizeBytes !== 'number' || isNaN(input.declaredSizeBytes) || input.declaredSizeBytes <= 0) {
      throw new BadRequestError('declaredSizeBytes must be a positive number greater than 0.');
    }

    const limits = this.getStorageLimits();

    if (input.declaredSizeBytes > limits.maxFileSizeBytes) {
      const maxMb = (limits.maxFileSizeBytes / (1024 * 1024)).toFixed(0);
      const reqMb = (input.declaredSizeBytes / (1024 * 1024)).toFixed(2);
      if (limits.planTier === 'free') {
        throw new BadRequestError(
          `Declared file size (${reqMb} MB) exceeds maximum allowed limit of 50 MB for configured Supabase plan tier 'free'. Supabase Free plans enforce a strict 50 MB global file limit. To support larger volumetric datasets up to 2 GB, upgrade to Supabase Pro (supports up to 500 GB) and configure STORAGE_PLAN_TIER=pro in server environment variables.`
        );
      } else {
        throw new BadRequestError(
          `Declared file size (${reqMb} MB) exceeds maximum allowed limit of ${maxMb} MB (ADRAB configured application limit of ${maxMb} MB via STORAGE_MAX_FILE_SIZE_BYTES). To support larger files, configure STORAGE_MAX_FILE_SIZE_BYTES in server environment variables (subject to your Supabase plan and bucket limits, up to 500 GB on Pro/Team).`
        );
      }
    }

    const ext = getFileExtension(input.filename);
    if (BLOCKED_EXTENSIONS.has(ext)) {
      throw new BadRequestError(`Security violation: File extension "${ext}" is strictly prohibited.`);
    }

    const mapping = ALLOWED_EXTENSIONS[ext];
    if (!mapping) {
      throw new BadRequestError(
        `Unsupported file type "${ext}". Allowed clinical formats: [${Object.keys(ALLOWED_EXTENSIONS).join(', ')}].`
      );
    }

    const sanitizedName = path.basename(input.filename).replace(/[^a-zA-Z0-9._-]/g, '_');
    const randomSuffix = crypto.randomBytes(6).toString('hex');
    const storagePath = `cases/${caseId}/${Date.now()}-${randomSuffix}_${sanitizedName}`;
    const sessionId = `sess-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const expiresInSeconds = 3600; // 1 hour expiration for large imaging sets
    const expiresAt = new Date(Date.now() + expiresInSeconds * 1000).toISOString();

    const provider = this.getStorageProvider();
    const bucketName = this.getBucketName();
    const isResumable = input.declaredSizeBytes > limits.resumableThresholdBytes;

    let signedUploadUrl: string | undefined;
    let uploadToken: string | undefined;
    let uploadMethod: 'signed-put' | 'resumable-tus' = 'signed-put';
    let tusEndpoint: string | undefined;
    let headers: Record<string, string> | undefined;
    let metadata: Record<string, string> | undefined;

    if (provider === 'supabase') {
      const client = this.getSupabase();

      const { data, error } = await client.storage
        .from(bucketName)
        .createSignedUploadUrl(storagePath);

      if (error || !data) {
        throw new AppError(
          `Failed to generate signed upload URL from Supabase Storage: ${error?.message || 'Unknown error'}`,
          502,
          'STORAGE_GATEWAY_ERROR'
        );
      }

      signedUploadUrl = data.signedUrl;
      uploadToken = data.token;

      if (isResumable) {
        uploadMethod = 'resumable-tus';
        let supabaseUrl =
          process.env.SUPABASE_URL ||
          (this.supabaseClient ? process.env.TEST_LIVE_SUPABASE_URL : undefined);
        if (!supabaseUrl) {
          try {
            const env = getServerEnv();
            supabaseUrl = env.SUPABASE_URL;
          } catch {
            // ignore
          }
        }
        const baseUrl = supabaseUrl || 'https://mock.supabase.co';
        tusEndpoint = resolveSupabaseTusEndpoint(baseUrl, process.env.SUPABASE_TUS_ENDPOINT);

        const b64Bucket = Buffer.from(bucketName).toString('base64');
        const b64Object = Buffer.from(storagePath).toString('base64');
        const b64Mime = Buffer.from(input.mimeType || mapping.defaultMime).toString('base64');
        const b64Cache = Buffer.from('3600').toString('base64');

        // Headers required by Supabase Storage TUS server:
        // x-signature holds the signed upload token. Do NOT mix with Authorization Bearer header.
        headers = {
          'x-signature': uploadToken,
          'Upload-Length': String(input.declaredSizeBytes),
          'Upload-Metadata': `bucketName ${b64Bucket},objectName ${b64Object},contentType ${b64Mime},cacheControl ${b64Cache}`,
          'Tus-Resumable': '1.0.0',
        };

        // Raw metadata for client libraries (e.g. tus-js-client options.metadata)
        metadata = {
          bucketName,
          objectName: storagePath,
          contentType: input.mimeType || mapping.defaultMime,
          cacheControl: '3600',
        };
      }
    } else {
      // Local development storage simulation
      uploadToken = crypto.randomBytes(24).toString('hex');
      signedUploadUrl = `/api/cases/${caseId}/files/upload-direct?token=${uploadToken}&sessionId=${sessionId}`;

      if (isResumable) {
        uploadMethod = 'resumable-tus';
        tusEndpoint = `/api/cases/${caseId}/files/tus-resumable?token=${uploadToken}&sessionId=${sessionId}`;
        headers = {
          'x-signature': uploadToken,
          'Upload-Length': String(input.declaredSizeBytes),
          'Tus-Resumable': '1.0.0',
        };
        metadata = {
          bucketName,
          objectName: storagePath,
          contentType: input.mimeType || mapping.defaultMime,
          cacheControl: '3600',
        };
      }
    }

    const sessionRecord: UploadSessionRecord = {
      id: sessionId,
      caseId,
      uploaderId: user.id,
      filename: input.filename,
      fileType: mapping.type,
      declaredSizeBytes: input.declaredSizeBytes,
      mimeType: input.mimeType || mapping.defaultMime,
      storagePath,
      bucketName,
      uploadToken,
      signedUploadUrl,
      uploadMethod,
      status: 'pending',
      clientDeclaredSha256: input.clientDeclaredSha256,
      isKeyImaging: Boolean(input.isKeyImaging),
      expiresAt,
      createdAt: new Date().toISOString(),
    };

    await this.db.createUploadSession(sessionRecord);

    // When resumable TUS is active, primary uploadUrl is tusEndpoint; signedPutUrl is also provided for fallback
    const primaryUploadUrl = uploadMethod === 'resumable-tus' && tusEndpoint
      ? tusEndpoint
      : (signedUploadUrl || '');

    return {
      sessionId,
      uploadUrl: primaryUploadUrl,
      uploadMethod,
      storagePath,
      bucketName,
      expiresAt,
      expiresInSeconds,
      tusEndpoint,
      uploadToken,
      signedPutUrl: signedUploadUrl,
      chunkSizeBytes: uploadMethod === 'resumable-tus' ? limits.chunkSizeBytes : undefined,
      headers,
      metadata,
      maxSizeBytes: limits.maxFileSizeBytes,
      planTier: limits.planTier,
    };
  }

  /**
   * Confirms a completed direct-to-storage upload, verifies object presence in storage,
   * enforces integrity metadata transparency, and performs atomic multi-table persistence.
   */
  public async confirmUploadSession(
    caseId: string,
    input: ConfirmUploadInput,
    user: AuthUser
  ): Promise<StoredFileRecord> {
    if (!user || !user.id) {
      throw new UnauthorizedError('Authentication required to confirm file upload.');
    }

    const caseItem = await this.casesService.getCaseById(caseId, user);
    if (!this.casesService.canUpdateCase(caseItem, user)) {
      throw new ForbiddenError(
        `Access denied. Role "${user.role}" is not authorized to modify case "${caseId}".`
      );
    }

    const session = await this.db.getUploadSession(input.sessionId);
    if (!session) {
      throw new NotFoundError(`Upload session "${input.sessionId}" not found.`);
    }

    if (session.caseId !== caseId) {
      throw new ForbiddenError(`Upload session "${input.sessionId}" does not belong to case "${caseId}".`);
    }

    if (session.status === 'confirmed') {
      throw new ConflictError(`Upload session "${input.sessionId}" has already been confirmed.`);
    }

    if (session.status === 'expired' || new Date() > new Date(session.expiresAt)) {
      throw new AppError(
        `Upload session "${input.sessionId}" has expired. Please initiate a new upload authorization.`,
        410,
        'UPLOAD_SESSION_EXPIRED'
      );
    }

    if (session.status === 'aborted') {
      throw new BadRequestError(`Upload session "${input.sessionId}" has been marked as aborted.`);
    }

    const provider = this.getStorageProvider();
    let actualSizeBytes = input.actualSizeBytes ?? session.declaredSizeBytes;
    let checksumStatus: ChecksumVerificationStatus = 'unverified';
    let sha256Hash = input.clientSha256 || session.clientDeclaredSha256 || '';

    if (provider === 'supabase') {
      const client = this.getSupabase();
      const dir = path.posix.dirname(session.storagePath);
      const base = path.posix.basename(session.storagePath);

      const { data: listData, error: listErr } = await client.storage
        .from(session.bucketName)
        .list(dir, { search: base, limit: 10 });

      if (listErr) {
        throw new AppError(
          `Failed to verify object presence in Supabase Storage: ${listErr.message}`,
          502,
          'STORAGE_GATEWAY_ERROR'
        );
      }

      const fileItem = listData?.find((item) => item.name === base);
      if (!fileItem) {
        throw new BadRequestError(
          `Storage object "${session.storagePath}" does not exist in bucket "${session.bucketName}". Upload may not have completed.`
        );
      }

      if (fileItem.metadata && typeof fileItem.metadata.size === 'number') {
        actualSizeBytes = fileItem.metadata.size;
      }

      if (actualSizeBytes <= 0) {
        throw new BadRequestError('Stored file is empty (0 bytes).');
      }

      // Checksum transparency rule: For direct uploads where server did not compute hash,
      // record as client_declared if provided, otherwise unverified. Never claim verified_server.
      if (sha256Hash) {
        checksumStatus = 'client_declared';
      } else {
        checksumStatus = 'unverified';
      }
    } else {
      // Local development mode verification
      const localPath = path.isAbsolute(session.storagePath)
        ? session.storagePath
        : path.join(this.storageRoot, session.storagePath);

      if (!fs.existsSync(localPath)) {
        throw new BadRequestError(
          `Storage object does not exist at "${session.storagePath}". Direct upload has not completed.`
        );
      }

      const stat = fs.statSync(localPath);
      actualSizeBytes = stat.size;
      if (actualSizeBytes <= 0) {
        throw new BadRequestError('Stored file is empty (0 bytes).');
      }

      if (sha256Hash) {
        const computed = crypto.createHash('sha256').update(fs.readFileSync(localPath)).digest('hex');
        if (computed.toLowerCase() === sha256Hash.toLowerCase()) {
          checksumStatus = 'verified_server';
        } else {
          throw new BadRequestError(
            `SHA-256 integrity violation: computed hash (${computed}) does not match declared (${sha256Hash}).`
          );
        }
      } else {
        sha256Hash = crypto.createHash('sha256').update(fs.readFileSync(localPath)).digest('hex');
        checksumStatus = 'verified_server';
      }
    }

    const sizeFormatted = actualSizeBytes >= 1024 * 1024
      ? `${(actualSizeBytes / (1024 * 1024)).toFixed(1)} MB`
      : `${(actualSizeBytes / 1024).toFixed(0)} KB`;

    const fileId = this.db.driver === 'postgres'
      ? crypto.randomUUID()
      : `file-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const nowIso = new Date().toISOString();
    const ext = getFileExtension(session.filename);
    const mapping = ALLOWED_EXTENSIONS[ext] || { type: 'CT 3D', viewType: 'axial', defaultMime: session.mimeType };

    const record: StoredFileRecord = {
      id: fileId,
      caseId,
      name: session.filename,
      type: session.fileType || mapping.type,
      size: sizeFormatted,
      sizeBytes: actualSizeBytes,
      mimeType: session.mimeType,
      storagePath: session.storagePath,
      storageProvider: provider,
      bucketName: session.bucketName,
      sha256Hash,
      checksumVerificationStatus: checksumStatus,
      status: 'available',
      uploaderId: user.id,
      uploadDate: 'Just now',
      url: `/api/cases/${caseId}/files/${fileId}/download`,
      viewType: mapping.viewType,
      isKeyImaging: Boolean(session.isKeyImaging),
      createdAt: nowIso,
    };

    const confirmed = await this.db.confirmUploadSession(input.sessionId, record, user.id);
    return confirmed;
  }

  /**
   * Retrieves file metadata for a specific case file
   */
  public async getFileMetadata(caseId: string, fileId: string, user: AuthUser): Promise<StoredFileRecord> {
    const caseItem = await this.casesService.getCaseById(caseId, user);
    if (!this.casesService.canViewCase(caseItem, user)) {
      throw new ForbiddenError(`Access denied to case "${caseId}".`);
    }

    const record = await this.db.getFileRecord(caseId, fileId);
    if (!record) {
      throw new NotFoundError(`File "${fileId}" not found for case "${caseId}".`);
    }

    return record;
  }

  /**
   * Generates a cryptographically signed, short-lived download URL for an authorized case user
   */
  public async generateSignedDownloadUrl(
    caseId: string,
    fileId: string,
    user: AuthUser,
    expiresInSeconds = 900 // 15 minutes default
  ): Promise<SignedUrlResult> {
    const record = await this.getFileMetadata(caseId, fileId, user);
    return await this.issueSignedDownloadUrlForRecord(caseId, fileId, record, expiresInSeconds);
  }

  /**
   * Generates a short-lived signed download URL for an already authorized worker job claim.
   * Validates case/file binding without exposing service-role credentials.
   */
  public async generateWorkerSignedDownloadUrl(
    caseId: string,
    fileId: string,
    expiresInSeconds = 900
  ): Promise<SignedUrlResult & { fileId: string; filename: string; sha256Hash: string }> {
    const record = await this.db.getFileRecord(caseId, fileId);
    if (!record) {
      throw new NotFoundError(`File "${fileId}" not found for case "${caseId}".`);
    }
    const signed = await this.issueSignedDownloadUrlForRecord(caseId, fileId, record, expiresInSeconds);
    return {
      ...signed,
      fileId: record.id,
      filename: record.name,
      sha256Hash: record.sha256Hash || '',
    };
  }

  /**
   * Allocates a short-lived signed PUT upload target for a worker to deposit a derived mesh artifact
   * without holding SUPABASE_SERVICE_ROLE_KEY.
   */
  public async createWorkerDerivedUploadSession(
    caseId: string,
    actorId: string,
    filename: string,
    declaredSizeBytes = 10 * 1024 * 1024
  ): Promise<{
    sessionId: string;
    uploadUrl: string;
    storagePath: string;
    bucketName: string;
    filename: string;
    mimeType: string;
    expiresAt: string;
  }> {
    const sanitizedName = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
    const ext = getFileExtension(sanitizedName);
    const mapping = ALLOWED_EXTENSIONS[ext];
    if (!mapping || (ext !== '.stl' && ext !== '.vtk')) {
      throw new BadRequestError(`Derived worker mesh filename must use .stl or .vtk (got "${filename}").`);
    }

    const sessionId = `sess-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const storagePath = `cases/${caseId}/derived/${Date.now()}-${crypto.randomBytes(4).toString('hex')}_${sanitizedName}`;
    const expiresInSeconds = 900;
    const expiresAt = new Date(Date.now() + expiresInSeconds * 1000).toISOString();
    const provider = this.getStorageProvider();
    const bucketName = this.getBucketName();

    let signedUploadUrl: string;
    let uploadToken: string;

    if (provider === 'supabase') {
      const client = this.getSupabase();
      const { data, error } = await client.storage.from(bucketName).createSignedUploadUrl(storagePath);
      if (error || !data) {
        throw new AppError(
          `Failed to generate signed derived-mesh upload URL: ${error?.message || 'Unknown error'}`,
          502,
          'STORAGE_GATEWAY_ERROR'
        );
      }
      signedUploadUrl = data.signedUrl;
      uploadToken = data.token;
    } else {
      uploadToken = crypto.randomBytes(24).toString('hex');
      signedUploadUrl = `/api/cases/${caseId}/files/upload-direct?token=${uploadToken}&sessionId=${sessionId}`;
    }

    const sessionRecord: UploadSessionRecord = {
      id: sessionId,
      caseId,
      uploaderId: actorId,
      filename: sanitizedName,
      fileType: mapping.type,
      declaredSizeBytes: Math.max(1, declaredSizeBytes),
      mimeType: mapping.defaultMime,
      storagePath,
      bucketName,
      uploadToken,
      signedUploadUrl,
      uploadMethod: 'signed-put',
      status: 'pending',
      isKeyImaging: false,
      expiresAt,
      createdAt: new Date().toISOString(),
    };

    await this.db.createUploadSession(sessionRecord);

    return {
      sessionId,
      uploadUrl: signedUploadUrl,
      storagePath,
      bucketName,
      filename: sanitizedName,
      mimeType: mapping.defaultMime,
      expiresAt,
    };
  }

  /**
   * Confirms a worker-uploaded derived mesh session idempotently after verifying storage presence.
   */
  public async confirmWorkerDerivedUpload(
    caseId: string,
    sessionId: string,
    actorId: string,
    actualSizeBytes?: number,
    sha256?: string
  ): Promise<StoredFileRecord> {
    const existingSession = await this.db.getUploadSession(sessionId);
    if (!existingSession) {
      throw new NotFoundError(`Derived upload session "${sessionId}" not found.`);
    }
    if (existingSession.caseId !== caseId) {
      throw new ForbiddenError(`Derived upload session "${sessionId}" does not belong to case "${caseId}".`);
    }

    const provider = this.getStorageProvider();
    let finalSize = actualSizeBytes ?? existingSession.declaredSizeBytes;
    let finalSha256 = sha256 || existingSession.clientDeclaredSha256 || '';
    let checksumStatus: ChecksumVerificationStatus = finalSha256 ? 'client_declared' : 'unverified';

    if (provider === 'supabase') {
      const client = this.getSupabase();
      const dir = path.posix.dirname(existingSession.storagePath);
      const base = path.posix.basename(existingSession.storagePath);
      const { data: listData, error: listErr } = await client.storage
        .from(existingSession.bucketName)
        .list(dir, { search: base, limit: 10 });

      if (listErr) {
        throw new AppError(`Failed to verify derived object in Supabase Storage: ${listErr.message}`, 502, 'STORAGE_GATEWAY_ERROR');
      }
      const item = listData?.find((f) => f.name === base);
      if (!item) {
        throw new BadRequestError(`Derived mesh object "${existingSession.storagePath}" missing from storage.`);
      }
      if (item.metadata && typeof item.metadata.size === 'number') {
        finalSize = item.metadata.size;
      }
    } else {
      const localPath = path.isAbsolute(existingSession.storagePath)
        ? existingSession.storagePath
        : path.join(this.storageRoot, existingSession.storagePath);
      if (!fs.existsSync(localPath)) {
        throw new BadRequestError(`Derived mesh object missing at "${existingSession.storagePath}".`);
      }
      const stat = fs.statSync(localPath);
      finalSize = stat.size;
      const computed = crypto.createHash('sha256').update(fs.readFileSync(localPath)).digest('hex');
      if (finalSha256 && finalSha256.toLowerCase() !== computed.toLowerCase()) {
        throw new BadRequestError('Derived mesh SHA-256 verification failed.');
      }
      finalSha256 = computed;
      checksumStatus = 'verified_server';
    }

    const fileId = this.db.driver === 'postgres'
      ? crypto.randomUUID()
      : `file-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const sizeFormatted = finalSize >= 1024 * 1024
      ? `${(finalSize / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.max(1, Math.round(finalSize / 1024))} KB`;
    const nowIso = new Date().toISOString();

    const record: StoredFileRecord = {
      id: fileId,
      caseId,
      name: existingSession.filename,
      type: existingSession.fileType,
      size: sizeFormatted,
      sizeBytes: finalSize,
      mimeType: existingSession.mimeType,
      storagePath: existingSession.storagePath,
      storageProvider: provider,
      bucketName: existingSession.bucketName,
      sha256Hash: finalSha256,
      checksumVerificationStatus: checksumStatus,
      status: 'available',
      uploaderId: actorId,
      uploadDate: 'Just now',
      url: `/api/cases/${caseId}/files/${fileId}/download`,
      viewType: '3d',
      isKeyImaging: false,
      createdAt: nowIso,
    };

    return await this.db.confirmUploadSession(sessionId, record, actorId);
  }

  private async issueSignedDownloadUrlForRecord(
    caseId: string,
    fileId: string,
    record: StoredFileRecord,
    expiresInSeconds = 900
  ): Promise<SignedUrlResult> {
    const provider = record.storageProvider || this.getStorageProvider();

    if (provider === 'supabase') {
      const client = this.getSupabase();
      const bucket = record.bucketName || this.getBucketName();
      const { data, error } = await client.storage
        .from(bucket)
        .createSignedUrl(record.storagePath, expiresInSeconds);

      if (error || !data?.signedUrl) {
        throw new AppError(
          `Failed to generate signed download URL from Supabase Storage: ${error?.message || 'Unknown error'}`,
          502,
          'STORAGE_GATEWAY_ERROR'
        );
      }

      const expiresAt = new Date(Date.now() + expiresInSeconds * 1000).toISOString();
      return {
        url: data.signedUrl,
        signedUrl: data.signedUrl,
        token: '',
        expiresAt,
        expiresInSeconds,
      };
    }

    const expiresAtMs = Date.now() + expiresInSeconds * 1000;
    const payload = `${caseId}:${fileId}:${expiresAtMs}`;
    const signature = crypto
      .createHmac('sha256', this.signingSecret)
      .update(payload)
      .digest('hex');

    const token = Buffer.from(JSON.stringify({ c: caseId, f: fileId, exp: expiresAtMs, sig: signature })).toString(
      'base64url'
    );

    const signedUrl = `/api/cases/${caseId}/files/${fileId}/download?token=${token}`;

    return {
      url: signedUrl,
      signedUrl,
      token,
      expiresAt: new Date(expiresAtMs).toISOString(),
      expiresInSeconds,
    };
  }

  /**
   * Validates a signed download token
   */
  public verifySignedToken(caseId: string, fileId: string, token: string): boolean {
    try {
      const raw = Buffer.from(token, 'base64url').toString('utf8');
      const parsed = JSON.parse(raw);

      if (parsed.c !== caseId || parsed.f !== fileId) {
        return false;
      }

      if (typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
        return false;
      }

      const expectedPayload = `${caseId}:${fileId}:${parsed.exp}`;
      const expectedSig = crypto
        .createHmac('sha256', this.signingSecret)
        .update(expectedPayload)
        .digest('hex');

      return crypto.timingSafeEqual(Buffer.from(parsed.sig, 'hex'), Buffer.from(expectedSig, 'hex'));
    } catch {
      return false;
    }
  }

  /**
   * Reads and streams a private file buffer after checking authentication or signed token
   */
  public async getFileBuffer(
    caseId: string,
    fileId: string,
    user?: AuthUser | null,
    token?: string | null
  ): Promise<{ buffer: Buffer; metadata: StoredFileRecord }> {
    const record = await this.db.getFileRecord(caseId, fileId);
    if (!record) {
      throw new NotFoundError(`File "${fileId}" not found for case "${caseId}".`);
    }

    let isAuthorized = false;

    if (token) {
      if (this.verifySignedToken(caseId, fileId, token)) {
        isAuthorized = true;
      } else {
        throw new ForbiddenError('Invalid, expired, or tampered download token.');
      }
    } else if (user) {
      const caseItem = await this.casesService.getCaseById(caseId, user);
      if (this.casesService.canViewCase(caseItem, user)) {
        isAuthorized = true;
      }
    }

    if (!isAuthorized) {
      throw new UnauthorizedError('Authentication or valid short-lived signed token is required to download this file.');
    }

    const provider = record.storageProvider || this.getStorageProvider();
    let buffer: Buffer;

    if (provider === 'supabase') {
      const client = this.getSupabase();
      const bucket = record.bucketName || this.getBucketName();
      const { data, error } = await client.storage
        .from(bucket)
        .download(record.storagePath);

      if (error || !data) {
        throw new NotFoundError(`File contents missing on private storage for file "${fileId}".`);
      }

      const arrayBuffer = await data.arrayBuffer();
      buffer = Buffer.from(arrayBuffer);
    } else {
      const localPath = path.isAbsolute(record.storagePath)
        ? record.storagePath
        : path.join(this.storageRoot, record.storagePath);

      if (!fs.existsSync(localPath)) {
        throw new NotFoundError(`File contents missing on private storage for file "${fileId}".`);
      }

      buffer = fs.readFileSync(localPath);
    }

    // Verify SHA-256 integrity hash if present
    if (record.sha256Hash) {
      const currentHash = crypto.createHash('sha256').update(buffer).digest('hex');
      if (currentHash.toLowerCase() !== record.sha256Hash.toLowerCase()) {
        throw new Error(`Data integrity violation: SHA-256 hash mismatch for file "${fileId}".`);
      }
    }

    return { buffer, metadata: record };
  }

  /**
   * Deletes a file from both private storage and database
   */
  public async deleteFile(caseId: string, fileId: string, user: AuthUser): Promise<boolean> {
    const caseItem = await this.casesService.getCaseById(caseId, user);
    if (!this.casesService.canDeleteCase(caseItem, user)) {
      throw new ForbiddenError(
        `Access denied. Role "${user.role}" is not authorized to delete files from case "${caseId}".`
      );
    }

    const record = await this.db.getFileRecord(caseId, fileId);
    if (!record) {
      throw new NotFoundError(`File "${fileId}" not found.`);
    }

    const provider = record.storageProvider || this.getStorageProvider();

    if (provider === 'supabase') {
      const client = this.getSupabase();
      const bucket = record.bucketName || this.getBucketName();
      const { error } = await client.storage
        .from(bucket)
        .remove([record.storagePath]);

      if (error) {
        console.error(`[STORAGE_DELETE_ERROR] Failed to delete object "${record.storagePath}" from bucket "${bucket}":`, error.message);
      }
    } else {
      const localPath = path.isAbsolute(record.storagePath)
        ? record.storagePath
        : path.join(this.storageRoot, record.storagePath);

      if (fs.existsSync(localPath)) {
        try {
          fs.unlinkSync(localPath);
        } catch {
          // Continue to delete metadata
        }
      }
    }

    return await this.db.deleteFileRecord(caseId, fileId);
  }

  /**
   * Cleans up expired unconfirmed upload sessions and purges unconfirmed storage objects
   */
  public async cleanupExpiredSessions(olderThanMs = 24 * 60 * 60 * 1000): Promise<{
    expiredSessionsCount: number;
    orphanedFilesCleaned: number;
  }> {
    const expiredSessionsCount = await this.db.cleanupExpiredUploadSessions(olderThanMs);
    let orphanedFilesCleaned = 0;

    const sessions = await this.db.listUploadSessions();
    const expiredList = sessions.filter((s) => s.status === 'expired' || s.status === 'aborted');
    const provider = this.getStorageProvider();

    for (const s of expiredList) {
      try {
        if (provider === 'supabase') {
          const client = this.getSupabase();
          await client.storage.from(s.bucketName).remove([s.storagePath]);
          orphanedFilesCleaned++;
        } else {
          const localPath = path.isAbsolute(s.storagePath)
            ? s.storagePath
            : path.join(this.storageRoot, s.storagePath);
          if (fs.existsSync(localPath)) {
            fs.unlinkSync(localPath);
            orphanedFilesCleaned++;
          }
        }
      } catch (err) {
        // Individual cleanup error should not break loop; logged for visibility and retryable on next run
        console.warn(`[STORAGE_CLEANUP_WARNING] Failed to purge unconfirmed object "${s.storagePath}":`, err instanceof Error ? err.message : String(err));
      }
    }

    return { expiredSessionsCount, orphanedFilesCleaned };
  }
}

// Singleton storage service
let defaultStorageService: StorageService | null = null;

export function resetDefaultStorageService(): void {
  defaultStorageService = null;
}

export function getStorageService(
  db?: IDatabaseAdapter,
  supabaseClient?: SupabaseClient
): StorageService {
  if (!defaultStorageService || db || supabaseClient) {
    defaultStorageService = new StorageService(
      'data/private_storage',
      db,
      undefined,
      undefined,
      supabaseClient
    );
  }
  return defaultStorageService;
}

import {
  CaseItem,
  CaseFile,
  UploadSessionResponse,
  SignedUrlResponse,
  UserItem,
  KnowledgeDocument,
  RubricCriterion,
  RubricVersion,
  CopilotConversation,
  CopilotMessage,
  EpistemicState,
  RadiologySource,
  RadiologyMethod,
  VerificationStatus,
  ClinicalExaminationRecord,
  QuestionnaireItemResponse,
  PatientQuestionnaireRecord,
  RadiologicalObservationRecord,
  ImagingJob,
  ImagingJobType,
  ImagingScanEpoch
} from '../types';
import * as tus from 'tus-js-client';

export interface ApiResponse<T> {
  data: T | null;
  error?: string | null;
  loading?: boolean;
  status: number;
  message?: string;
  timestamp?: string;
  count?: number;
}

export function wrapResponse<T>(data: T, message?: string, status: number = 200): ApiResponse<T> {
  return {
    data,
    error: null,
    loading: false,
    status,
    message,
    timestamp: new Date().toISOString()
  };
}

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;
  requestId?: string;

  constructor(status: number, message: string, code?: string, details?: unknown, requestId?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

// Helper for cross-environment safe variable lookup (Vite browser vs Node test environments)
const getEnvVar = (key: string): string | undefined => {
  if (typeof import.meta !== 'undefined' && import.meta.env) {
    const val = (import.meta.env as Record<string, any>)[key];
    if (typeof val === 'string') return val;
  }
  const g = globalThis as Record<string, any>;
  if (typeof g.process !== 'undefined' && g.process.env) {
    return g.process.env[key];
  }
  return undefined;
};

/**
 * Retrieves the active session Bearer token from localStorage or session environment.
 * In production mode, never hardcodes or defaults to any test token.
 */
export function getAuthToken(): string | null {
  if (typeof window !== 'undefined' && window.localStorage) {
    const token =
      localStorage.getItem('supabase_access_token') ||
      localStorage.getItem('sb-access-token') ||
      sessionStorage.getItem('supabase_access_token');
    if (token) return token;
  }

  // Never hardcode test tokens in production environments
  const g = globalThis as Record<string, any>;
  const isProd =
    Boolean(import.meta.env?.PROD) ||
    (typeof g.process !== 'undefined' && g.process.env?.NODE_ENV === 'production');

  if (!isProd) {
    const devToken = getEnvVar('VITE_DEV_AUTH_TOKEN');
    if (devToken) return devToken;

    // Default development role token for offline testing against local SQLite
    return 'test-token-chief-surgeon';
  }

  return null;
}

export const getApiBase = (): string => {
  return getEnvVar('VITE_API_BASE_URL') || '/api';
};

export interface ApiFetchOptions extends RequestInit {
  token?: string;
  params?: Record<string, string | number | boolean | undefined | null>;
}

/**
 * Standard HTTP fetch adapter for the ADRAB backend API.
 * Unwraps standardized { success, data, meta } envelopes and maps errors into ApiError instances.
 */
export async function apiFetch<T>(endpoint: string, options: ApiFetchOptions = {}): Promise<T> {
  const { token, params, headers: customHeaders, ...restOptions } = options;

  let url = `${getApiBase()}${endpoint}`;
  if (params) {
    const searchParams = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') {
        searchParams.append(key, String(value));
      }
    }
    const queryString = searchParams.toString();
    if (queryString) {
      url += (url.includes('?') ? '&' : '?') + queryString;
    }
  }

  const authToken = token !== undefined ? token : getAuthToken();
  const headers = new Headers(customHeaders || {});

  if (!headers.has('Content-Type') && restOptions.body && typeof restOptions.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...restOptions,
      headers,
    });
  } catch (netErr: any) {
    throw new ApiError(0, `Network error: Unable to reach ${url}. ${netErr?.message || ''}`, 'NETWORK_ERROR');
  }

  let json: any = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      json = await response.json();
    } catch {
      throw new ApiError(response.status, 'Invalid JSON response from server', 'PARSE_ERROR');
    }
  }

  if (!response.ok || (json && json.success === false)) {
    const errorPayload = json?.error;
    const message = errorPayload?.message || `HTTP ${response.status}: Request failed`;
    const code =
      errorPayload?.code ||
      (response.status === 404
        ? 'NOT_FOUND'
        : response.status === 401
          ? 'UNAUTHORIZED'
          : response.status === 403
            ? 'FORBIDDEN'
            : response.status === 501
              ? 'CLINICAL_GUARDRAIL_BLOCKED'
              : 'API_ERROR');
    if (response.status === 401 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('adrab:auth:unauthorized'));
    }

    throw new ApiError(response.status, message, code, errorPayload?.details, errorPayload?.requestId);
  }

  if (json && typeof json === 'object' && 'success' in json && 'data' in json) {
    return json.data as T;
  }

  return json as T;
}

import {
  mockUsers,
  mockKnowledgeDocuments,
  mockRubricCriteria,
  mockRubricVersions
} from '../data/mockData';

// Local in-memory state initialized from mock data for non-case domains (users, knowledge)
let usersState: UserItem[] = [...mockUsers];
let knowledgeDocsState: KnowledgeDocument[] = [...mockKnowledgeDocuments];

const delay = (ms: number = 180) => new Promise((resolve) => setTimeout(resolve, ms));

export const api = {
  // =========================================================================
  // Case Management APIs (OP-01 to OP-06 + OP-07 Guardrail)
  // =========================================================================

  /**
   * OP-01: List, search, and filter cases
   */
  async getCases(
    filter?: {
      search?: string;
      tab?: 'all' | 'mine' | 'shared';
      status?: string;
      procedure?: string;
      currentUserId?: string;
    },
    options?: ApiFetchOptions
  ): Promise<CaseItem[]> {
    const params: Record<string, string | undefined> = {};
    if (filter?.search) params.search = filter.search;
    if (filter?.tab) params.tab = filter.tab;
    if (filter?.status && filter.status !== 'all') params.status = filter.status;
    if (filter?.procedure && filter.procedure !== 'all') params.procedure = filter.procedure;
    if (filter?.currentUserId) params.currentUserId = filter.currentUserId;

    return await apiFetch<CaseItem[]>('/cases', {
      method: 'GET',
      params,
      ...options,
    });
  },

  /**
   * OP-02: Retrieve case details by ID
   */
  async getCaseById(id: string, options?: ApiFetchOptions): Promise<CaseItem | null> {
    if (!id || typeof id !== 'string') return null;
    try {
      return await apiFetch<CaseItem>(`/cases/${encodeURIComponent(id)}`, {
        method: 'GET',
        ...options,
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        return null;
      }
      throw err;
    }
  },

  /**
   * OP-03: Create a new surgical case
   */
  async createCase(data: Partial<CaseItem>, options?: ApiFetchOptions): Promise<CaseItem> {
    return await apiFetch<CaseItem>('/cases', {
      method: 'POST',
      body: JSON.stringify(data),
      ...options,
    });
  },

  /**
   * OP-04: Update an existing case
   */
  async updateCase(id: string, data: Partial<CaseItem>, options?: ApiFetchOptions): Promise<CaseItem> {
    if (!id) throw new ApiError(400, 'Case ID is required for update.', 'BAD_REQUEST');
    return await apiFetch<CaseItem>(`/cases/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
      ...options,
    });
  },

  /**
   * OP-05: Delete or soft-archive a case
   */
  async deleteCase(id: string, options?: ApiFetchOptions): Promise<boolean> {
    if (!id) throw new ApiError(400, 'Case ID is required for deletion.', 'BAD_REQUEST');
    const res = await apiFetch<{ success: boolean; id?: string }>(`/cases/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      ...options,
    });
    return res?.success ?? true;
  },

  /**
   * OP-06: Duplicate a case as a new draft
   */
  async duplicateCase(id: string, options?: ApiFetchOptions): Promise<CaseItem> {
    if (!id) throw new ApiError(400, 'Case ID is required for duplication.', 'BAD_REQUEST');
    return await apiFetch<CaseItem>(`/cases/${encodeURIComponent(id)}/duplicate`, {
      method: 'POST',
      ...options,
    });
  },

  /**
   * OP-07: Trigger clinical analysis (Protected by strict clinical safety guardrail)
   * Strictly calls POST /api/cases/:id/analyze which returns HTTP 501 CLINICAL_GUARDRAIL_BLOCKED.
   * No scores or predictions are fabricated.
   */
  async runAnalysis(id: string, options?: ApiFetchOptions): Promise<CaseItem> {
    if (!id) throw new ApiError(400, 'Case ID is required for analysis.', 'BAD_REQUEST');
    return await apiFetch<CaseItem>(`/cases/${encodeURIComponent(id)}/analyze`, {
      method: 'POST',
      ...options,
    });
  },

  // =========================================================================
  // Medical Imaging & Case Files APIs (Phase 2: OP-08 to OP-14)
  // =========================================================================

  /**
   * OP-08: List case files
   */
  async getCaseFiles(caseId: string, options?: ApiFetchOptions): Promise<CaseFile[]> {
    if (!caseId) throw new ApiError(400, 'Case ID is required to fetch files.', 'BAD_REQUEST');
    return await apiFetch<CaseFile[]>(`/cases/${encodeURIComponent(caseId)}/files`, {
      method: 'GET',
      ...options,
    });
  },

  /**
   * OP-09: Upload small/buffered case file (<= 4.5 MB) via base64 payload
   */
  async uploadSmallFile(
    caseId: string,
    input: {
      name: string;
      data: string;
      mimeType?: string;
      isKeyImaging?: boolean;
    },
    options?: ApiFetchOptions
  ): Promise<CaseFile> {
    if (!caseId) throw new ApiError(400, 'Case ID is required for file upload.', 'BAD_REQUEST');
    if (!input.name) throw new ApiError(400, 'Filename is required.', 'BAD_REQUEST');
    if (!input.data) throw new ApiError(400, 'File data is required.', 'BAD_REQUEST');

    return await apiFetch<CaseFile>(`/cases/${encodeURIComponent(caseId)}/files`, {
      method: 'POST',
      body: JSON.stringify(input),
      ...options,
    });
  },

  /**
   * OP-10: Request direct-to-storage upload authorization session
   */
  async createUploadSession(
    caseId: string,
    input: {
      filename: string;
      fileSizeBytes: number;
      mimeType?: string;
      clientDeclaredSha256?: string;
      isKeyImaging?: boolean;
    },
    options?: ApiFetchOptions
  ): Promise<UploadSessionResponse> {
    if (!caseId) throw new ApiError(400, 'Case ID is required for upload session.', 'BAD_REQUEST');
    if (!input.filename) throw new ApiError(400, 'Filename is required.', 'BAD_REQUEST');
    if (typeof input.fileSizeBytes !== 'number' || isNaN(input.fileSizeBytes) || input.fileSizeBytes <= 0) {
      throw new ApiError(400, 'fileSizeBytes must be a positive number.', 'BAD_REQUEST');
    }

    return await apiFetch<UploadSessionResponse>(`/cases/${encodeURIComponent(caseId)}/files/upload-url`, {
      method: 'POST',
      body: JSON.stringify(input),
      ...options,
    });
  },

  /**
   * OP-11: Confirm completed direct-to-storage upload and commit metadata
   */
  async confirmUploadSession(
    caseId: string,
    input: {
      sessionId: string;
      actualSizeBytes?: number;
      clientSha256?: string;
    },
    options?: ApiFetchOptions
  ): Promise<CaseFile> {
    if (!caseId) throw new ApiError(400, 'Case ID is required for confirmation.', 'BAD_REQUEST');
    if (!input.sessionId) throw new ApiError(400, 'sessionId is required.', 'BAD_REQUEST');

    return await apiFetch<CaseFile>(`/cases/${encodeURIComponent(caseId)}/files/confirm`, {
      method: 'POST',
      body: JSON.stringify(input),
      ...options,
    });
  },

  /**
   * OP-12: Download file URL generator (with optional signed token)
   */
  downloadCaseFileUrl(caseId: string, fileId: string, token?: string): string {
    return `${getApiBase()}/cases/${encodeURIComponent(caseId)}/files/${encodeURIComponent(fileId)}/download${
      token ? `?token=${encodeURIComponent(token)}` : ''
    }`;
  },

  /**
   * OP-13: Obtain short-lived signed download URL for secure viewing
   */
  async getSignDownloadUrl(
    caseId: string,
    fileId: string,
    expiresInSeconds: number = 900,
    options?: ApiFetchOptions
  ): Promise<SignedUrlResponse> {
    if (!caseId || !fileId) throw new ApiError(400, 'Case ID and File ID are required.', 'BAD_REQUEST');

    return await apiFetch<SignedUrlResponse>(
      `/cases/${encodeURIComponent(caseId)}/files/${encodeURIComponent(fileId)}/sign`,
      {
        method: 'POST',
        body: JSON.stringify({ expiresInSeconds }),
        ...options,
      }
    );
  },

  /**
   * OP-14: Delete a case file
   */
  async deleteCaseFile(caseId: string, fileId: string, options?: ApiFetchOptions): Promise<boolean> {
    if (!caseId || !fileId) throw new ApiError(400, 'Case ID and File ID are required for deletion.', 'BAD_REQUEST');

    const res = await apiFetch<{ success: boolean; fileId: string }>(
      `/cases/${encodeURIComponent(caseId)}/files/${encodeURIComponent(fileId)}`,
      {
        method: 'DELETE',
        ...options,
      }
    );
    return res?.success ?? true;
  },

  // =========================================================================
  // Asynchronous 3D Imaging Processing Jobs (Phase 03 Step 03)
  // =========================================================================

  /**
   * List asynchronous 3D Slicer imaging jobs for a case
   */
  async getImagingJobs(caseId: string, options?: ApiFetchOptions): Promise<ImagingJob[]> {
    if (!caseId) throw new ApiError(400, 'Case ID is required to list imaging jobs.', 'BAD_REQUEST');
    return await apiFetch<ImagingJob[]>(`/cases/${encodeURIComponent(caseId)}/imaging/jobs`, {
      method: 'GET',
      ...options,
    });
  },

  /**
   * Enqueue a new 3D Slicer processing job for an uploaded volumetric scan
   */
  async createImagingJob(
    caseId: string,
    input: {
      sourceFileId: string;
      secondaryFileId?: string;
      scanEpoch?: ImagingScanEpoch;
      jobType?: ImagingJobType;
      parameters?: Record<string, unknown>;
      idempotencyKey?: string;
    },
    options?: ApiFetchOptions
  ): Promise<ImagingJob> {
    if (!caseId) throw new ApiError(400, 'Case ID is required to queue imaging job.', 'BAD_REQUEST');
    if (!input.sourceFileId) throw new ApiError(400, 'sourceFileId is required.', 'BAD_REQUEST');

    return await apiFetch<ImagingJob>(`/cases/${encodeURIComponent(caseId)}/imaging/jobs`, {
      method: 'POST',
      body: JSON.stringify(input),
      ...options,
    });
  },

  /**
   * Retrieve status and extracted evidence for a single imaging job
   */
  async getImagingJob(caseId: string, jobId: string, options?: ApiFetchOptions): Promise<ImagingJob> {
    if (!caseId || !jobId) throw new ApiError(400, 'Case ID and Job ID are required.', 'BAD_REQUEST');
    return await apiFetch<ImagingJob>(
      `/cases/${encodeURIComponent(caseId)}/imaging/jobs/${encodeURIComponent(jobId)}`,
      {
        method: 'GET',
        ...options,
      }
    );
  },

  /**
   * Retry a failed, cancelled, or lease-expired imaging job
   */
  async retryImagingJob(caseId: string, jobId: string, options?: ApiFetchOptions): Promise<ImagingJob> {
    if (!caseId || !jobId) throw new ApiError(400, 'Case ID and Job ID are required to retry job.', 'BAD_REQUEST');
    return await apiFetch<ImagingJob>(
      `/cases/${encodeURIComponent(caseId)}/imaging/jobs/${encodeURIComponent(jobId)}/retry`,
      {
        method: 'POST',
        ...options,
      }
    );
  },

  /**
   * Cancel a queued or running imaging job
   */
  async cancelImagingJob(caseId: string, jobId: string, options?: ApiFetchOptions): Promise<ImagingJob> {
    if (!caseId || !jobId) throw new ApiError(400, 'Case ID and Job ID are required to cancel job.', 'BAD_REQUEST');
    return await apiFetch<ImagingJob>(
      `/cases/${encodeURIComponent(caseId)}/imaging/jobs/${encodeURIComponent(jobId)}`,
      {
        method: 'DELETE',
        ...options,
      }
    );
  },

  /**
   * High-Level Upload Workflow:
   * Handles format validation, small-file buffered uploads (<= 4.5 MB),
   * and direct-to-storage uploads (> 4.5 MB via signed PUT or TUS).
   */
  async uploadFile(
    caseId: string,
    file: File,
    options?: {
      onProgress?: (percent: number) => void;
      isKeyImaging?: boolean;
      sha256?: string;
    }
  ): Promise<CaseFile> {
    if (!caseId) throw new ApiError(400, 'Case ID is required for upload.', 'BAD_REQUEST');
    if (!file) throw new ApiError(400, 'File is required for upload.', 'BAD_REQUEST');

    // 1. Validate File Format against approved clinical extensions (must stay aligned with storage-service ALLOWED_EXTENSIONS)
    const supportedExtensions = [
      '.dcm', '.dicom', '.nrrd', '.stl', '.obj', '.vtk', '.nii', '.nii.gz',
      '.tif', '.tiff', '.jpg', '.jpeg', '.png', '.pdf', '.zip', '.tar.gz'
    ];
    const lowerName = file.name.toLowerCase();
    const isSupported = supportedExtensions.some((ext) => lowerName.endsWith(ext));
    if (!isSupported) {
      throw new ApiError(
        400,
        `Unsupported file format for "${file.name}". Supported extensions: DICOM (.dcm, .dicom), NRRD (.nrrd), NIfTI (.nii, .nii.gz), 3D Meshes (.stl, .obj, .vtk), TIFF, PNG, JPG, PDF, ZIP.`,
        'INVALID_FILE_TYPE'
      );
    }

    const SERVERLESS_BODY_LIMIT_BYTES = 4.5 * 1024 * 1024; // 4.5 MB limit

    // 2. Small files (<= 4.5 MB): Upload via buffered small-file API
    if (file.size <= SERVERLESS_BODY_LIMIT_BYTES) {
      options?.onProgress?.(20);
      let base64Data: string;

      if (typeof FileReader !== 'undefined') {
        base64Data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            options?.onProgress?.(50);
            resolve(reader.result as string);
          };
          reader.onerror = () => reject(new ApiError(0, 'Failed to read file from disk.', 'FILE_READ_ERROR'));
          reader.readAsDataURL(file);
        });
      } else if (typeof (file as unknown as { arrayBuffer?: () => Promise<ArrayBuffer> }).arrayBuffer === 'function') {
        const ab = await file.arrayBuffer();
        const g = globalThis as Record<string, unknown>;
        if (typeof (g as { Buffer?: { from: (buf: ArrayBuffer) => { toString: (enc: string) => string } } }).Buffer !== 'undefined') {
          base64Data = `data:${file.type || 'application/octet-stream'};base64,${(g as { Buffer: { from: (buf: ArrayBuffer) => { toString: (enc: string) => string } } }).Buffer.from(ab).toString('base64')}`;
        } else {
          let binary = '';
          const bytes = new Uint8Array(ab);
          for (let i = 0; i < bytes.byteLength; i++) {
            binary += String.fromCharCode(bytes[i]);
          }
          base64Data = `data:${file.type || 'application/octet-stream'};base64,${btoa(binary)}`;
        }
      } else {
        throw new ApiError(0, 'Unsupported runtime for reading file bytes.', 'FILE_READ_ERROR');
      }

      options?.onProgress?.(75);
      const record = await this.uploadSmallFile(caseId, {
        name: file.name,
        data: base64Data,
        mimeType: file.type || undefined,
        isKeyImaging: options?.isKeyImaging,
      });
      options?.onProgress?.(100);
      return record;
    }

    // 3. Large files (> 4.5 MB): Use Direct-to-Storage Upload Session Protocol
    options?.onProgress?.(5);
    const session = await this.createUploadSession(caseId, {
      filename: file.name,
      fileSizeBytes: file.size,
      mimeType: file.type || undefined,
      clientDeclaredSha256: options?.sha256,
      isKeyImaging: options?.isKeyImaging,
    });

    // Transfer direct to storage
    if (session.uploadMethod === 'resumable-tus') {
      let endpoint = session.tusEndpoint || session.uploadUrl;
      if (endpoint.startsWith('/api')) {
        const base = getApiBase();
        endpoint = base.startsWith('http') ? `${base.replace(/\/api$/, '')}${endpoint}` : endpoint;
      }
      const uploadToken = session.uploadToken || (session.headers ? session.headers['x-signature'] : '');

      await new Promise<void>((resolve, reject) => {
        const tusUpload = new tus.Upload(file, {
          endpoint,
          chunkSize: session.chunkSizeBytes || 6 * 1024 * 1024,
          headers: {
            'x-signature': uploadToken,
          },
          uploadDataDuringCreation: true,
          removeFingerprintOnSuccess: true,
          metadata: session.metadata || {
            bucketName: session.bucketName,
            objectName: session.storagePath,
            contentType: file.type || 'application/octet-stream',
          },
          uploadSize: file.size,
          onProgress: (bytesUploaded, bytesTotal) => {
            if (bytesTotal > 0 && options?.onProgress) {
              const pct = 10 + Math.round((bytesUploaded / bytesTotal) * 80);
              options.onProgress(pct);
            }
          },
          onError: (err) => {
            reject(new ApiError(0, `TUS resumable upload failed: ${err.message}`, 'TUS_UPLOAD_FAILED'));
          },
          onSuccess: () => {
            options?.onProgress?.(92);
            resolve();
          },
        });
        tusUpload.start();
      });
    } else {
      // Standard Signed PUT upload
      let uploadTarget = session.signedPutUrl || session.uploadUrl;
      if (!uploadTarget) {
        throw new ApiError(500, 'Server did not return a valid signed upload destination.', 'STORAGE_CONFIG_ERROR');
      }
      if (uploadTarget.startsWith('/api')) {
        const base = getApiBase();
        uploadTarget = base.startsWith('http') ? `${base.replace(/\/api$/, '')}${uploadTarget}` : uploadTarget;
      }

      await new Promise<void>((resolve, reject) => {
        if (typeof XMLHttpRequest !== 'undefined') {
          const xhr = new XMLHttpRequest();
          xhr.open('PUT', uploadTarget);
          if (file.type) {
            xhr.setRequestHeader('Content-Type', file.type);
          }
          xhr.upload.onprogress = (evt) => {
            if (evt.lengthComputable && options?.onProgress) {
              const pct = 10 + Math.round((evt.loaded / evt.total) * 80);
              options.onProgress(pct);
            }
          };
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
              options?.onProgress?.(92);
              resolve();
            } else {
              reject(new ApiError(xhr.status, `Signed direct PUT failed with HTTP ${xhr.status}`, 'PUT_UPLOAD_FAILED'));
            }
          };
          xhr.onerror = () => {
            reject(new ApiError(0, 'Network failure during direct file transfer to storage.', 'NETWORK_ERROR'));
          };
          xhr.send(file);
        } else {
          // Node or fetch environment
          fetch(uploadTarget, {
            method: 'PUT',
            body: file,
            headers: file.type ? { 'Content-Type': file.type } : {},
          })
            .then((r) => {
              if (r.ok) {
                options?.onProgress?.(92);
                resolve();
              } else {
                reject(new ApiError(r.status, `Signed direct PUT failed with HTTP ${r.status}`, 'PUT_UPLOAD_FAILED'));
              }
            })
            .catch((e) => reject(new ApiError(0, `Network failure: ${e.message}`, 'NETWORK_ERROR')));
        }
      });
    }

    // Step 3: Confirm with backend to atomically persist metadata
    options?.onProgress?.(95);
    const confirmed = await this.confirmUploadSession(caseId, {
      sessionId: session.sessionId,
      actualSizeBytes: file.size,
      clientSha256: options?.sha256,
    });
    options?.onProgress?.(100);
    return confirmed;
  },

  // =========================================================================
  // Raw Clinical Records APIs (Phase 3: OP-15 to OP-21)
  // =========================================================================

  /**
   * OP-15: Retrieve clinician examination notes for a case
   */
  async getExaminations(caseId: string, options?: ApiFetchOptions): Promise<ClinicalExaminationRecord[]> {
    if (!caseId) throw new ApiError(400, 'Case ID is required to fetch examinations.', 'BAD_REQUEST');
    return await apiFetch<ClinicalExaminationRecord[]>(`/cases/${encodeURIComponent(caseId)}/clinical/examinations`, {
      method: 'GET',
      ...options,
    });
  },

  /**
   * OP-16: Record a new clinician examination note (raw records only)
   */
  async recordExamination(
    caseId: string,
    input: {
      examDate?: string;
      clinicalStage: string;
      domain: string;
      notes?: string;
      epistemicState?: EpistemicState;
      stateReason?: string;
      findings?: ClinicalExaminationRecord['findings'];
    },
    options?: ApiFetchOptions
  ): Promise<ClinicalExaminationRecord> {
    if (!caseId) throw new ApiError(400, 'Case ID is required to record examination.', 'BAD_REQUEST');
    if (!input.domain?.trim()) throw new ApiError(400, 'Examination domain is required.', 'BAD_REQUEST');
    if (!input.clinicalStage?.trim()) throw new ApiError(400, 'Clinical stage is required.', 'BAD_REQUEST');

    return await apiFetch<ClinicalExaminationRecord>(`/cases/${encodeURIComponent(caseId)}/clinical/examinations`, {
      method: 'POST',
      body: JSON.stringify(input),
      ...options,
    });
  },

  /**
   * OP-17: Retrieve patient-reported questionnaire responses (PROMs)
   */
  async getQuestionnaires(caseId: string, options?: ApiFetchOptions): Promise<PatientQuestionnaireRecord[]> {
    if (!caseId) throw new ApiError(400, 'Case ID is required to fetch questionnaires.', 'BAD_REQUEST');
    return await apiFetch<PatientQuestionnaireRecord[]>(
      `/cases/${encodeURIComponent(caseId)}/clinical/questionnaires`,
      {
        method: 'GET',
        ...options,
      }
    );
  },

  /**
   * OP-18: Record patient-reported questionnaire response (PROM)
   */
  async recordQuestionnaire(
    caseId: string,
    input: {
      instrumentName: string;
      instrumentVersion?: string;
      respondentType?: 'patient' | 'proxy' | 'parent';
      completionDate?: string;
      responses: QuestionnaireItemResponse[];
      epistemicState?: EpistemicState;
    },
    options?: ApiFetchOptions
  ): Promise<PatientQuestionnaireRecord> {
    if (!caseId) throw new ApiError(400, 'Case ID is required to record questionnaire.', 'BAD_REQUEST');
    if (!input.instrumentName?.trim()) throw new ApiError(400, 'Instrument name is required.', 'BAD_REQUEST');
    if (!Array.isArray(input.responses)) throw new ApiError(400, 'Responses array is required.', 'BAD_REQUEST');

    return await apiFetch<PatientQuestionnaireRecord>(
      `/cases/${encodeURIComponent(caseId)}/clinical/questionnaires`,
      {
        method: 'POST',
        body: JSON.stringify(input),
        ...options,
      }
    );
  },

  /**
   * OP-19: Retrieve raw radiological observations for a case
   */
  async getRadiologyObservations(
    caseId: string,
    options?: ApiFetchOptions
  ): Promise<RadiologicalObservationRecord[]> {
    if (!caseId) throw new ApiError(400, 'Case ID is required to fetch radiological observations.', 'BAD_REQUEST');
    return await apiFetch<RadiologicalObservationRecord[]>(
      `/cases/${encodeURIComponent(caseId)}/clinical/radiology`,
      {
        method: 'GET',
        ...options,
      }
    );
  },

  /**
   * OP-20: Record a raw radiological observation (no scoring or AI diagnosis)
   */
  async recordRadiologyObservation(
    caseId: string,
    input: {
      anatomicalRegion: string;
      observationText: string;
      observationSource: RadiologySource;
      observationMethod: RadiologyMethod;
      imagingFileId?: string;
      measurementValue?: number;
      measurementUnit?: string;
      referenceRange?: [number, number];
      epistemicState?: EpistemicState;
      epistemicNotes?: string;
    },
    options?: ApiFetchOptions
  ): Promise<RadiologicalObservationRecord> {
    if (!caseId) throw new ApiError(400, 'Case ID is required to record observation.', 'BAD_REQUEST');
    if (!input.anatomicalRegion?.trim()) throw new ApiError(400, 'Anatomical region is required.', 'BAD_REQUEST');
    if (!input.observationText?.trim()) throw new ApiError(400, 'Observation text is required.', 'BAD_REQUEST');

    return await apiFetch<RadiologicalObservationRecord>(
      `/cases/${encodeURIComponent(caseId)}/clinical/radiology`,
      {
        method: 'POST',
        body: JSON.stringify(input),
        ...options,
      }
    );
  },

  /**
   * OP-21: Verify, refute, or amend a raw radiological observation
   */
  async verifyRadiologyObservation(
    caseId: string,
    obsId: string,
    status: VerificationStatus,
    amendedText?: string,
    options?: ApiFetchOptions
  ): Promise<RadiologicalObservationRecord> {
    if (!caseId || !obsId) {
      throw new ApiError(400, 'Case ID and Observation ID are required for verification.', 'BAD_REQUEST');
    }
    return await apiFetch<RadiologicalObservationRecord>(
      `/cases/${encodeURIComponent(caseId)}/clinical/radiology/${encodeURIComponent(obsId)}/verify`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status, amendedText }),
        ...options,
      }
    );
  },

  // Users APIs
  async getUsers(): Promise<UserItem[]> {
    await delay();
    return [...usersState];
  },

  async inviteUser(userData: Partial<UserItem>): Promise<UserItem> {
    await delay();
    const newUser: UserItem = {
      id: `usr-${Date.now()}`,
      name: userData.name || 'New Surgeon',
      email: userData.email || 'user@sadie-omfs.org',
      role: userData.role || 'Resident',
      status: 'Active',
      department: userData.department || 'Oral & Maxillofacial Surgery',
      casesCount: 0,
      lastActive: 'Just invited',
      ...userData
    };
    usersState = [...usersState, newUser];
    return newUser;
  },

  async updateUser(id: string, data: Partial<UserItem>): Promise<UserItem> {
    await delay();
    const idx = usersState.findIndex(u => u.id === id);
    if (idx === -1) throw new Error('User not found');
    usersState[idx] = { ...usersState[idx], ...data };
    return { ...usersState[idx] };
  },

  async deactivateUser(id: string): Promise<UserItem> {
    await delay();
    const idx = usersState.findIndex(u => u.id === id);
    if (idx === -1) throw new Error('User not found');
    usersState[idx] = {
      ...usersState[idx],
      status: usersState[idx].status === 'Suspended' ? 'Active' : 'Suspended'
    };
    return { ...usersState[idx] };
  },

  // Knowledge Documents & Rubric APIs
  async getKnowledgeDocs(): Promise<KnowledgeDocument[]> {
    await delay();
    return [...knowledgeDocsState];
  },

  async getRubricCriteria(): Promise<RubricCriterion[]> {
    await delay();
    return [...mockRubricCriteria];
  },

  async getRubricVersions(): Promise<RubricVersion[]> {
    await delay();
    return [...mockRubricVersions];
  },

  // =========================================================================
  // Copilot APIs (Phase 4: OP-22 to OP-26)
  // =========================================================================

  /**
   * OP-22: List persistent copilot conversations
   */
  async getConversations(options?: ApiFetchOptions): Promise<CopilotConversation[]> {
    return await apiFetch<CopilotConversation[]>('/copilot/conversations', {
      method: 'GET',
      ...options,
    });
  },

  /**
   * Retrieve a single conversation with full persisted message history
   */
  async getConversation(id: string, options?: ApiFetchOptions): Promise<CopilotConversation> {
    if (!id) throw new ApiError(400, 'Conversation ID is required.', 'BAD_REQUEST');
    return await apiFetch<CopilotConversation>(`/copilot/conversations/${encodeURIComponent(id)}`, {
      method: 'GET',
      ...options,
    });
  },

  /**
   * OP-23: Create a new persistent copilot conversation
   */
  async createConversation(
    title: string,
    caseId?: string,
    options?: ApiFetchOptions
  ): Promise<CopilotConversation> {
    return await apiFetch<CopilotConversation>('/copilot/conversations', {
      method: 'POST',
      body: JSON.stringify({ title, caseId }),
      ...options,
    });
  },

  /**
   * OP-24: Rename an existing copilot conversation
   */
  async renameConversation(id: string, title: string, options?: ApiFetchOptions): Promise<boolean> {
    if (!id) throw new ApiError(400, 'Conversation ID is required.', 'BAD_REQUEST');
    if (!title?.trim()) throw new ApiError(400, 'Conversation title cannot be empty.', 'BAD_REQUEST');
    return await apiFetch<boolean>(`/copilot/conversations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: title.trim() }),
      ...options,
    });
  },

  /**
   * OP-25: Delete a copilot conversation
   */
  async deleteConversation(id: string, options?: ApiFetchOptions): Promise<boolean> {
    if (!id) throw new ApiError(400, 'Conversation ID is required.', 'BAD_REQUEST');
    return await apiFetch<boolean>(`/copilot/conversations/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      ...options,
    });
  },

  /**
   * OP-26: Send a message in a conversation and receive intent-routed response
   */
  async sendMessage(
    convoId: string,
    text: string,
    options?: ApiFetchOptions & { caseId?: string }
  ): Promise<CopilotMessage> {
    if (!convoId) throw new ApiError(400, 'Conversation ID is required.', 'BAD_REQUEST');
    if (!text?.trim()) throw new ApiError(400, 'Message text cannot be empty.', 'BAD_REQUEST');
    const { caseId, ...fetchOptions } = options || {};
    return await apiFetch<CopilotMessage>(`/copilot/conversations/${encodeURIComponent(convoId)}/messages`, {
      method: 'POST',
      body: JSON.stringify({ text: text.trim(), caseId }),
      ...fetchOptions,
    });
  },
};

/**
 * ADRAB / SADIE Backend — Asynchronous 3D Imaging Processing Jobs Service
 *
 * Orchestrates secure background 3D Slicer processing jobs connecting:
 * - Frontend CaseWorkspace / ImagingViewer triggers & status polling
 * - Case-scoped RBAC & ownership enforcement
 * - Short-lived signed Storage download & derived-mesh upload URLs (no service-role key exposed)
 * - Idempotent claim / completion / retry / failure state transitions
 * - Clinical safety guardrails & schema-validated evidence persistence
 *
 * Safety Invariant: Extracts geometric metrics & quality audits ONLY.
 * Strictly prohibits outcome grades, treatment-success conclusions, or scoring fields.
 */

import crypto from 'node:crypto';
import {
  ImagingJob,
  ImagingJobType,
  ImagingScanEpoch,
  CaseItem,
} from '../../src/types/index.js';
import {
  AuthUser,
  AppError,
  BadRequestError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
  GuardrailBlockedError,
} from '../types/api.js';
import {
  IDatabaseAdapter,
  ImagingJobRecord,
  StoredFileRecord,
} from '../types/database.js';
import { RadiologicalObservationRecord } from '../types/clinical-records.js';
import { getDatabaseAdapter } from '../db/index.js';
import { CasesService, getCasesService } from './cases-service.js';
import { StorageService, getStorageService, getFileExtension } from './storage-service.js';
import { hashCallbackToken, verifyCallbackTokenHash } from '../middleware/auth.js';

export const VALID_IMAGING_JOB_TYPES: ImagingJobType[] = [
  'inspect_ct_volume',
  'export_bone_surface',
  'surface_mirror_distance',
];

export const VALID_SCAN_EPOCHS: ImagingScanEpoch[] = [
  'pre_op',
  'post_op',
  'baseline',
  'followup',
];

export const PROCESSABLE_VOLUME_EXTENSIONS = new Set([
  '.nrrd',
  '.nhdr',
  '.nii',
  '.nii.gz',
  '.dcm',
  '.dicom',
]);

const PROHIBITED_CLINICAL_KEYS = new Set([
  'final_grade',
  'outcome_score',
  'pass_fail_status',
  'surgical_success',
  'clinical_grade',
  'clinical_recommendation',
  'revision_indicated',
  'score',
  'grade',
  'healinggrade',
  'healingclassification',
  'prediction',
  'treatmentrecommendation',
  'domainscores',
  'confidenceinterval',
]);

const PSEUDONYMOUS_CASE_ID_RE = /^CASE-[A-Z0-9]{4,12}$/;

const CANONICAL_UNITS_BY_CONSTRUCT: Record<string, string[]> = {
  SKELETAL_SURFACE_DISTANCE_RMSD: ['MILLIMETERS'],
  SKELETAL_SURFACE_DISTANCE_MSD: ['MILLIMETERS'],
  MAXIMUM_SURFACE_DEVIATION: ['MILLIMETERS'],
  ORBITAL_VOLUME_DELTA: ['CUBIC_CENTIMETERS', 'MILLILITERS'],
  MIDLINE_DEVIATION: ['MILLIMETERS'],
  SYMMETRY_INDEX: ['PERCENT', 'UNITLESS_RATIO'],
  OSTEOTOMY_GAP_DISTANCE: ['MILLIMETERS'],
  ANGULAR_DEVIATION: ['DEGREES'],
};

export interface CreateImagingJobInput {
  sourceFileId: string;
  secondaryFileId?: string;
  scanEpoch?: ImagingScanEpoch;
  jobType?: ImagingJobType;
  parameters?: Record<string, unknown>;
  idempotencyKey?: string;
}

export interface ClaimedWorkerJobPayload {
  job: ImagingJob;
  pseudonymousCaseId: string;
  callbackToken: string;
  leaseExpiresAt: string;
  sourceDownload: {
    fileId: string;
    filename: string;
    url: string;
    sha256: string;
    expiresAt: string;
  };
  secondaryDownload?: {
    fileId: string;
    filename: string;
    url: string;
    sha256: string;
    expiresAt: string;
  };
  derivedUploads: {
    outputMesh?: {
      sessionId: string;
      uploadUrl: string;
      filename: string;
      mimeType: string;
      expiresAt: string;
    };
    mirroredMesh?: {
      sessionId: string;
      uploadUrl: string;
      filename: string;
      mimeType: string;
      expiresAt: string;
    };
  };
}

export interface WorkerDerivedMeshRef {
  sessionId: string;
  actualSizeBytes?: number;
  sha256?: string;
}

export interface CompleteImagingJobInput {
  attemptCount?: number;
  workerPipelineVersion?: string;
  resultContract: Record<string, unknown>;
  derivedUploads?: {
    outputMesh?: WorkerDerivedMeshRef;
    mirroredMesh?: WorkerDerivedMeshRef;
  };
}

export interface FailImagingJobInput {
  attemptCount?: number;
  errorCode?: string;
  errorMessage: string;
}

export class ImagingJobsService {
  private db: IDatabaseAdapter;
  private casesService: CasesService;
  private storageService: StorageService;

  constructor(
    db?: IDatabaseAdapter,
    casesService?: CasesService,
    storageService?: StorageService
  ) {
    this.db = db || getDatabaseAdapter();
    this.casesService = casesService || getCasesService(this.db);
    this.storageService = storageService || getStorageService(this.db);
  }

  /**
   * Produces a deterministic de-identified CASE-[A-Z0-9]{4,12} identifier without leaking PHI.
   */
  public derivePseudonymousCaseId(caseItem: CaseItem): string {
    const rawNum = (caseItem.caseNumber || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (rawNum.length >= 4 && rawNum.length <= 12) {
      return `CASE-${rawNum}`;
    }
    const hash = crypto
      .createHash('sha256')
      .update(caseItem.id)
      .digest('hex')
      .toUpperCase()
      .slice(0, 8);
    return `CASE-${hash}`;
  }

  /**
   * Removes server-internal lease/hash fields before serializing jobs to clients.
   */
  public sanitizeJob(record: ImagingJobRecord): ImagingJob {
    return {
      id: record.id,
      caseId: record.caseId,
      sourceFileId: record.sourceFileId,
      secondaryFileId: record.secondaryFileId,
      scanEpoch: record.scanEpoch,
      outputMeshFileId: record.outputMeshFileId,
      mirroredMeshFileId: record.mirroredMeshFileId,
      jobType: record.jobType,
      status: record.status,
      parameters: record.parameters || {},
      resultContract: (record.resultContract as ImagingJob['resultContract']) ?? null,
      humanReviewStatus: record.humanReviewStatus,
      workerPipelineVersion: record.workerPipelineVersion,
      attemptCount: record.attemptCount,
      maxAttempts: record.maxAttempts,
      idempotencyKey: record.idempotencyKey,
      resultPersistedAt: record.resultPersistedAt,
      errorCode: record.errorCode,
      errorMessage: record.errorMessage,
      requestedBy: record.requestedBy,
      createdAt: record.createdAt,
      startedAt: record.startedAt,
      completedAt: record.completedAt,
    };
  }

  /**
   * Validates that an uploaded file has a supported volumetric extension ready for Slicer.
   */
  private assertProcessableVolume(file: StoredFileRecord, roleLabel: string): void {
    if (file.status && file.status !== 'available') {
      throw new BadRequestError(`${roleLabel} file "${file.name}" is not available (status: ${file.status}).`);
    }
    const ext = getFileExtension(file.name);
    if (!PROCESSABLE_VOLUME_EXTENSIONS.has(ext)) {
      throw new BadRequestError(
        `Unsupported ${roleLabel} format "${ext || 'unknown'}" for file "${file.name}". ` +
        `3D Slicer processing requires volumetric scans: [${Array.from(PROCESSABLE_VOLUME_EXTENSIONS).join(', ')}].`
      );
    }
  }

  /**
   * Normalizes and validates Slicer execution parameters.
   */
  private sanitizeJobParameters(raw?: Record<string, unknown>): Record<string, unknown> {
    const params = raw || {};
    const side = params.affectedSide === 'right' ? 'right' : 'left';
    const lowerRaw = typeof params.lowerThresholdHu === 'number' ? params.lowerThresholdHu : 200;
    const upperRaw = typeof params.upperThresholdHu === 'number' ? params.upperThresholdHu : 3000;

    if (!Number.isFinite(lowerRaw) || !Number.isFinite(upperRaw) || lowerRaw >= upperRaw) {
      throw new BadRequestError('Invalid HU thresholds: lowerThresholdHu must be finite and less than upperThresholdHu.');
    }

    return {
      affectedSide: side,
      lowerThresholdHu: lowerRaw,
      upperThresholdHu: upperRaw,
      absentContralateral: Boolean(params.absentContralateral),
      severeMetalStreak: Boolean(params.severeMetalStreak),
      motionArtifact: Boolean(params.motionArtifact),
      incompleteFov: Boolean(params.incompleteFov),
    };
  }

  /**
   * Recursively blocks any clinical grade, outcome score, or treatment recommendation fields.
   */
  public assertNoClinicalOutcomeScores(payload: unknown, pathPrefix = ''): void {
    if (Array.isArray(payload)) {
      payload.forEach((item, idx) => this.assertNoClinicalOutcomeScores(item, `${pathPrefix}[${idx}]`));
      return;
    }
    if (!payload || typeof payload !== 'object') {
      return;
    }
    for (const [key, val] of Object.entries(payload as Record<string, unknown>)) {
      const normalized = key.trim().toLowerCase();
      if (PROHIBITED_CLINICAL_KEYS.has(normalized) && val !== undefined && val !== null) {
        throw new GuardrailBlockedError(
          `Clinical safety violation: worker payload must not include outcome score or grading field "${pathPrefix ? `${pathPrefix}.` : ''}${key}".`
        );
      }
      this.assertNoClinicalOutcomeScores(val, pathPrefix ? `${pathPrefix}.${key}` : key);
    }
  }

  /**
   * Validates returned worker JSON against Slicer contract & clinical governance rules.
   */
  public validateWorkerResultContract(jobType: ImagingJobType, contract: Record<string, unknown>): void {
    if (!contract || typeof contract !== 'object' || Array.isArray(contract)) {
      throw new BadRequestError('resultContract must be a JSON object.');
    }

    this.assertNoClinicalOutcomeScores(contract);

    const caseId = contract.pseudonymous_case_id;
    if (typeof caseId !== 'string' || !PSEUDONYMOUS_CASE_ID_RE.test(caseId)) {
      throw new BadRequestError(
        `Invalid pseudonymous_case_id "${String(caseId)}" in resultContract. Must match ^CASE-[A-Z0-9]{4,12}$.`
      );
    }

    if (contract.human_review_status !== 'AUTOMATED_EXTRACTION_UNCONFIRMED') {
      throw new BadRequestError(
        'Worker evidence outputs must carry human_review_status = "AUTOMATED_EXTRACTION_UNCONFIRMED". Workers cannot self-verify measurements.'
      );
    }

    if (jobType === 'surface_mirror_distance') {
      if (contract.contract_version !== '1.0.0') {
        throw new BadRequestError(`Unsupported imaging contract_version "${String(contract.contract_version)}". Expected "1.0.0".`);
      }
      if (!contract.image_quality_audit || typeof contract.image_quality_audit !== 'object') {
        throw new BadRequestError('resultContract missing image_quality_audit object.');
      }
      if (!contract.provenance || typeof contract.provenance !== 'object') {
        throw new BadRequestError('resultContract missing provenance object.');
      }
      if (!Array.isArray(contract.measurements) || contract.measurements.length === 0) {
        throw new BadRequestError('surface_mirror_distance resultContract must include non-empty measurements array.');
      }

      for (const m of contract.measurements as Record<string, unknown>[]) {
        const construct = String(m.construct || '');
        const unit = String(m.unit || '');
        const allowedUnits = CANONICAL_UNITS_BY_CONSTRUCT[construct];
        if (allowedUnits && !allowedUnits.includes(unit)) {
          throw new BadRequestError(
            `Unit mismatch in measurement "${construct}": got "${unit}", expected [${allowedUnits.join(', ')}].`
          );
        }
        const qFlag = String(m.quality_flag || '');
        if (m.numerical_value === null) {
          if (!qFlag.startsWith('UNMEASURABLE_')) {
            throw new BadRequestError(
              `Measurement "${String(m.measurement_id)}" has null numerical_value without an explicit UNMEASURABLE_* quality_flag.`
            );
          }
        } else if (typeof m.numerical_value !== 'number' || !Number.isFinite(m.numerical_value)) {
          throw new BadRequestError(`Measurement "${String(m.measurement_id)}" numerical_value must be a finite number or null.`);
        }
      }
    } else {
      if (contract.execution_status !== 'SUCCESS') {
        throw new BadRequestError(`Worker submitted ${jobType} with non-SUCCESS execution_status "${String(contract.execution_status)}".`);
      }
    }
  }

  /**
   * Queues a new asynchronous 3D Slicer processing job for an authorized case file.
   */
  public async createJob(
    caseId: string,
    input: CreateImagingJobInput,
    user: AuthUser
  ): Promise<{ job: ImagingJob; idempotentReplay: boolean }> {
    if (!user || !user.id) {
      throw new UnauthorizedError('Authentication required to create imaging jobs.');
    }

    const caseItem = await this.casesService.getCaseById(caseId, user);
    if (!this.casesService.canUpdateCase(caseItem, user)) {
      throw new ForbiddenError(
        `Access denied. Role "${user.role}" is not authorized to trigger imaging processing for case "${caseId}".`
      );
    }

    if (!input.sourceFileId || typeof input.sourceFileId !== 'string') {
      throw new BadRequestError('sourceFileId is required.');
    }

    const jobType: ImagingJobType = input.jobType || 'surface_mirror_distance';
    if (!VALID_IMAGING_JOB_TYPES.includes(jobType)) {
      throw new BadRequestError(
        `Invalid jobType "${jobType}". Allowed: [${VALID_IMAGING_JOB_TYPES.join(', ')}].`
      );
    }

    const scanEpoch: ImagingScanEpoch = input.scanEpoch || 'post_op';
    if (!VALID_SCAN_EPOCHS.includes(scanEpoch)) {
      throw new BadRequestError(
        `Invalid scanEpoch "${scanEpoch}". Allowed: [${VALID_SCAN_EPOCHS.join(', ')}].`
      );
    }

    const trimmedKey = typeof input.idempotencyKey === 'string' && input.idempotencyKey.trim().length > 0
      ? input.idempotencyKey.trim().slice(0, 128)
      : undefined;

    if (trimmedKey) {
      const existingByKey = await this.db.findImagingJobByIdempotencyKey(caseId, trimmedKey);
      if (existingByKey) {
        return { job: this.sanitizeJob(existingByKey), idempotentReplay: true };
      }
    }

    const sourceFile = await this.db.getFileRecord(caseId, input.sourceFileId);
    if (!sourceFile) {
      throw new NotFoundError(`Source imaging file "${input.sourceFileId}" was not found for case "${caseId}".`);
    }
    this.assertProcessableVolume(sourceFile, 'source');

    let secondaryFileId: string | undefined;
    if (input.secondaryFileId) {
      if (input.secondaryFileId === input.sourceFileId) {
        throw new BadRequestError('secondaryFileId cannot be identical to sourceFileId.');
      }
      const secondaryFile = await this.db.getFileRecord(caseId, input.secondaryFileId);
      if (!secondaryFile) {
        throw new NotFoundError(`Paired imaging file "${input.secondaryFileId}" was not found for case "${caseId}".`);
      }
      this.assertProcessableVolume(secondaryFile, 'paired');
      secondaryFileId = secondaryFile.id;
    }

    // Prevent concurrent duplicate active jobs for the same scan & mode
    const existingJobs = await this.db.listImagingJobsForCase(caseId);
    const activeDuplicate = existingJobs.find((j) => {
      const isActive = j.status === 'queued' || (
        j.status === 'running' && (!j.leaseExpiresAt || new Date(j.leaseExpiresAt) > new Date())
      );
      return (
        isActive &&
        j.sourceFileId === sourceFile.id &&
        (j.secondaryFileId || undefined) === secondaryFileId &&
        j.jobType === jobType &&
        j.scanEpoch === scanEpoch
      );
    });

    if (activeDuplicate) {
      throw new ConflictError(
        `An active ${jobType} job (${activeDuplicate.id}) is already ${activeDuplicate.status} for this imaging file and epoch.`,
        { existingJobId: activeDuplicate.id }
      );
    }

    const sanitizedParams = this.sanitizeJobParameters(input.parameters);
    const id = this.db.driver === 'postgres'
      ? crypto.randomUUID()
      : `imgjob-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const nowIso = new Date().toISOString();

    const record: ImagingJobRecord = {
      id,
      caseId,
      sourceFileId: sourceFile.id,
      secondaryFileId,
      scanEpoch,
      jobType,
      status: 'queued',
      parameters: sanitizedParams,
      resultContract: null,
      humanReviewStatus: 'AUTOMATED_EXTRACTION_UNCONFIRMED',
      attemptCount: 0,
      maxAttempts: 3,
      idempotencyKey: trimmedKey,
      requestedBy: user.id,
      createdAt: nowIso,
    };

    const created = await this.db.createImagingJob(record);
    return { job: this.sanitizeJob(created), idempotentReplay: false };
  }

  /**
   * Lists imaging jobs for an authorized case viewer.
   */
  public async listJobsForCase(caseId: string, user: AuthUser): Promise<ImagingJob[]> {
    const caseItem = await this.casesService.getCaseById(caseId, user);
    if (!this.casesService.canViewCase(caseItem, user)) {
      throw new ForbiddenError(`Access denied to imaging jobs for case "${caseId}".`);
    }
    const jobs = await this.db.listImagingJobsForCase(caseId);
    return jobs.map((j) => this.sanitizeJob(j));
  }

  /**
   * Retrieves a single imaging job for an authorized case viewer.
   */
  public async getJobById(caseId: string, jobId: string, user: AuthUser): Promise<ImagingJob> {
    const caseItem = await this.casesService.getCaseById(caseId, user);
    if (!this.casesService.canViewCase(caseItem, user)) {
      throw new ForbiddenError(`Access denied to imaging job "${jobId}".`);
    }
    const job = await this.db.getImagingJob(caseId, jobId);
    if (!job) {
      throw new NotFoundError(`Imaging job "${jobId}" not found for case "${caseId}".`);
    }
    return this.sanitizeJob(job);
  }

  /**
   * Cancels a queued or running imaging job and revokes its active worker lease.
   */
  public async cancelJob(caseId: string, jobId: string, user: AuthUser): Promise<ImagingJob> {
    const caseItem = await this.casesService.getCaseById(caseId, user);
    if (!this.casesService.canUpdateCase(caseItem, user)) {
      throw new ForbiddenError(`Access denied. Not authorized to cancel jobs on case "${caseId}".`);
    }
    const existing = await this.db.getImagingJob(caseId, jobId);
    if (!existing) {
      throw new NotFoundError(`Imaging job "${jobId}" not found.`);
    }
    if (existing.status === 'succeeded') {
      throw new ConflictError('Cannot cancel a job that has already succeeded.');
    }
    if (existing.status === 'cancelled') {
      return this.sanitizeJob(existing);
    }

    const updated = await this.db.updateImagingJob(caseId, jobId, {
      status: 'cancelled',
      completionTokenHash: undefined,
      leaseExpiresAt: undefined,
      completedAt: new Date().toISOString(),
    });
    return this.sanitizeJob(updated);
  }

  /**
   * Re-queues a failed, cancelled, or lease-expired job without allowing duplicate success results.
   */
  public async retryJob(caseId: string, jobId: string, user: AuthUser): Promise<ImagingJob> {
    const caseItem = await this.casesService.getCaseById(caseId, user);
    if (!this.casesService.canUpdateCase(caseItem, user)) {
      throw new ForbiddenError(`Access denied. Not authorized to retry jobs on case "${caseId}".`);
    }
    const existing = await this.db.getImagingJob(caseId, jobId);
    if (!existing) {
      throw new NotFoundError(`Imaging job "${jobId}" not found for case "${caseId}".`);
    }

    if (existing.status === 'succeeded' || existing.resultPersistedAt) {
      throw new ConflictError(
        `Job "${jobId}" already succeeded and persisted its evidence. Retrying a completed job is prohibited to prevent duplicate records.`
      );
    }

    if (existing.status === 'queued') {
      throw new ConflictError(`Job "${jobId}" is already queued.`);
    }

    const leaseExpired = existing.leaseExpiresAt ? new Date(existing.leaseExpiresAt) < new Date() : false;
    if (existing.status === 'running' && !leaseExpired) {
      throw new ConflictError(`Job "${jobId}" is currently running under an active worker lease.`);
    }

    if (existing.attemptCount >= existing.maxAttempts) {
      throw new ConflictError(
        `Job "${jobId}" has exhausted its maximum attempts (${existing.attemptCount}/${existing.maxAttempts}).`
      );
    }

    const updated = await this.db.updateImagingJob(caseId, jobId, {
      status: 'queued',
      workerId: undefined,
      completionTokenHash: undefined,
      leaseExpiresAt: undefined,
      errorCode: undefined,
      errorMessage: undefined,
      completedAt: undefined,
    });
    return this.sanitizeJob(updated);
  }

  /**
   * Atomically claims the next queued job for an authenticated worker container and issues
   * short-lived signed storage download & derived-mesh upload URLs + a single-attempt callback token.
   */
  public async claimNextJobForWorker(options: {
    workerId: string;
    caseId?: string;
    jobId?: string;
    leaseSeconds?: number;
  }): Promise<ClaimedWorkerJobPayload | null> {
    const workerId = (options.workerId || 'slicer-worker').trim().slice(0, 80);
    const leaseSeconds = Math.min(Math.max(options.leaseSeconds || 900, 60), 3600);
    const leaseExpiresAt = new Date(Date.now() + leaseSeconds * 1000).toISOString();

    const callbackToken = crypto.randomBytes(32).toString('hex');
    const completionTokenHash = hashCallbackToken(callbackToken);

    const claimed = await this.db.claimNextImagingJob({
      workerId,
      caseId: options.caseId,
      jobId: options.jobId,
      completionTokenHash,
      leaseExpiresAt,
    });

    if (!claimed) {
      return null;
    }

    const caseItem = await this.db.getById(claimed.caseId);
    if (!caseItem) {
      await this.db.updateImagingJob(claimed.caseId, claimed.id, {
        status: 'failed',
        errorCode: 'CASE_NOT_FOUND',
        errorMessage: 'Parent case was deleted before processing.',
        completionTokenHash: undefined,
        leaseExpiresAt: undefined,
        completedAt: new Date().toISOString(),
      });
      return null;
    }

    const pseudonymousCaseId = this.derivePseudonymousCaseId(caseItem);
    const sourceDownload = await this.storageService.generateWorkerSignedDownloadUrl(
      claimed.caseId,
      claimed.sourceFileId,
      leaseSeconds
    );

    let secondaryDownload: ClaimedWorkerJobPayload['secondaryDownload'];
    if (claimed.secondaryFileId) {
      const sec = await this.storageService.generateWorkerSignedDownloadUrl(
        claimed.caseId,
        claimed.secondaryFileId,
        leaseSeconds
      );
      secondaryDownload = {
        fileId: sec.fileId,
        filename: sec.filename,
        url: sec.url,
        sha256: sec.sha256Hash,
        expiresAt: sec.expiresAt,
      };
    }

    const derivedUploads: ClaimedWorkerJobPayload['derivedUploads'] = {};
    const actorId = claimed.requestedBy || caseItem.ownerId;
    if (claimed.jobType === 'export_bone_surface' || claimed.jobType === 'surface_mirror_distance') {
      derivedUploads.outputMesh = await this.storageService.createWorkerDerivedUploadSession(
        claimed.caseId,
        actorId,
        `${pseudonymousCaseId}_${claimed.id.slice(0, 8)}_bone_surface.stl`
      );
    }
    if (claimed.jobType === 'surface_mirror_distance') {
      derivedUploads.mirroredMesh = await this.storageService.createWorkerDerivedUploadSession(
        claimed.caseId,
        actorId,
        `${pseudonymousCaseId}_${claimed.id.slice(0, 8)}_mirrored_mesh.stl`
      );
    }

    return {
      job: this.sanitizeJob(claimed),
      pseudonymousCaseId,
      callbackToken,
      leaseExpiresAt,
      sourceDownload: {
        fileId: sourceDownload.fileId,
        filename: sourceDownload.filename,
        url: sourceDownload.url,
        sha256: sourceDownload.sha256Hash,
        expiresAt: sourceDownload.expiresAt,
      },
      secondaryDownload,
      derivedUploads,
    };
  }

  /**
   * Completes a running job from a worker callback with scoped token validation,
   * guardrail checks, idempotent replay handling, and radiological observation persistence.
   */
  public async completeJobFromWorker(
    caseId: string,
    jobId: string,
    callbackToken: string,
    input: CompleteImagingJobInput
  ): Promise<{
    job: ImagingJob;
    idempotentReplay: boolean;
    observationsCreated: RadiologicalObservationRecord[];
  }> {
    if (!callbackToken) {
      throw new UnauthorizedError('Missing scoped worker callback token.');
    }

    const existing = await this.db.getImagingJob(caseId, jobId);
    if (!existing) {
      throw new NotFoundError(`Imaging job "${jobId}" not found for case "${caseId}".`);
    }

    if (!verifyCallbackTokenHash(callbackToken, existing.completionTokenHash)) {
      throw new ForbiddenError('Invalid or revoked worker callback token for this job.');
    }

    if (
      typeof input.attemptCount === 'number' &&
      input.attemptCount !== existing.attemptCount
    ) {
      throw new ConflictError(
        `Stale worker attempt callback: expected attempt ${existing.attemptCount}, received ${input.attemptCount}.`
      );
    }

    // Idempotent replay handling: identical attempt already persisted cleanly
    if (existing.status === 'succeeded' && existing.resultPersistedAt) {
      return {
        job: this.sanitizeJob(existing),
        idempotentReplay: true,
        observationsCreated: [],
      };
    }

    if (existing.status !== 'running') {
      throw new ConflictError(`Cannot complete job "${jobId}" in status "${existing.status}".`);
    }

    if (existing.leaseExpiresAt && new Date(existing.leaseExpiresAt) < new Date()) {
      throw new ConflictError(`Worker lease for job "${jobId}" has expired.`);
    }

    this.validateWorkerResultContract(existing.jobType, input.resultContract);

    const caseItem = await this.db.getById(caseId);
    const actorId = existing.requestedBy || caseItem?.ownerId || 'usr-1';
    const sourceFile = await this.db.getFileRecord(caseId, existing.sourceFileId);

    // Confirm derived mesh upload sessions if worker uploaded meshes (idempotent on existing file IDs)
    let outputMeshFileId = existing.outputMeshFileId;
    if (!outputMeshFileId && input.derivedUploads?.outputMesh?.sessionId) {
      const confirmedMesh = await this.storageService.confirmWorkerDerivedUpload(
        caseId,
        input.derivedUploads.outputMesh.sessionId,
        actorId,
        input.derivedUploads.outputMesh.actualSizeBytes,
        input.derivedUploads.outputMesh.sha256
      );
      outputMeshFileId = confirmedMesh.id;
    }

    let mirroredMeshFileId = existing.mirroredMeshFileId;
    if (!mirroredMeshFileId && input.derivedUploads?.mirroredMesh?.sessionId) {
      const confirmedMirrored = await this.storageService.confirmWorkerDerivedUpload(
        caseId,
        input.derivedUploads.mirroredMesh.sessionId,
        actorId,
        input.derivedUploads.mirroredMesh.actualSizeBytes,
        input.derivedUploads.mirroredMesh.sha256
      );
      mirroredMeshFileId = confirmedMirrored.id;
    }

    // Persist unverified raw radiological observations once (guarded by !resultPersistedAt)
    const nowIso = new Date().toISOString();
    const observationsCreated: RadiologicalObservationRecord[] = [];
    const measurements = Array.isArray(input.resultContract.measurements)
      ? (input.resultContract.measurements as Record<string, unknown>[])
      : [];

    if (!existing.resultPersistedAt && measurements.length > 0) {
      const obsSource = sourceFile?.type === 'CBCT' ? 'CBCT' : 'CT 3D';
      const obsMethod = existing.jobType === 'export_bone_surface'
        ? 'volumetric_segmentation'
        : '3d_multiplanar_reconstruction';

      for (const m of measurements) {
        const numVal = typeof m.numerical_value === 'number' ? m.numerical_value : undefined;
        const unitStr = typeof m.unit === 'string' ? m.unit : undefined;
        const construct = String(m.construct || 'SKELETAL_METRIC');
        const subsite = String(m.anatomical_subsite || 'MIDFACE_AND_ORBITS');
        const qualityFlag = String(m.quality_flag || 'AUTOMATED');

        const obs: RadiologicalObservationRecord = {
          id: this.db.driver === 'postgres'
            ? crypto.randomUUID()
            : `rad-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          caseId,
          anatomicalRegion: subsite,
          observationText:
            numVal !== undefined
              ? `Automated 3D Slicer ${construct} (${existing.scanEpoch}): ${numVal} ${unitStr || ''} [${qualityFlag}].`
              : `Automated 3D Slicer ${construct} (${existing.scanEpoch}): unmeasurable [${qualityFlag}].`,
          observationSource: obsSource,
          observationMethod: obsMethod,
          imagingFileId: existing.sourceFileId,
          measurementValue: numVal,
          measurementUnit: unitStr,
          epistemicState: numVal !== undefined ? 'observed' : 'uncertain',
          epistemicNotes: `Automated Slicer extraction | job:${existing.id} | attempt:${existing.attemptCount} | review:AUTOMATED_EXTRACTION_UNCONFIRMED`,
          recordedBy: actorId,
          verificationStatus: 'pending_review',
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        await this.db.insertRadiologicalObservation(obs);
        observationsCreated.push(obs);
      }
    }

    const pipelineVersion =
      input.workerPipelineVersion ||
      ((input.resultContract.provenance as Record<string, unknown> | undefined)?.pipeline_version as string | undefined) ||
      'slicer-5.12.4';

    const updated = await this.db.updateImagingJob(caseId, jobId, {
      status: 'succeeded',
      outputMeshFileId,
      mirroredMeshFileId,
      resultContract: input.resultContract,
      humanReviewStatus: 'AUTOMATED_EXTRACTION_UNCONFIRMED',
      workerPipelineVersion: pipelineVersion,
      errorCode: undefined,
      errorMessage: undefined,
      completedAt: nowIso,
      resultPersistedAt: existing.resultPersistedAt || nowIso,
      leaseExpiresAt: undefined,
    });

    return {
      job: this.sanitizeJob(updated),
      idempotentReplay: false,
      observationsCreated,
    };
  }

  /**
   * Records a worker execution failure for an active attempt while redacting query strings/tokens.
   */
  public async failJobFromWorker(
    caseId: string,
    jobId: string,
    callbackToken: string,
    input: FailImagingJobInput
  ): Promise<ImagingJob> {
    if (!callbackToken) {
      throw new UnauthorizedError('Missing scoped worker callback token.');
    }

    const existing = await this.db.getImagingJob(caseId, jobId);
    if (!existing) {
      throw new NotFoundError(`Imaging job "${jobId}" not found for case "${caseId}".`);
    }

    if (!verifyCallbackTokenHash(callbackToken, existing.completionTokenHash)) {
      throw new ForbiddenError('Invalid or revoked worker callback token for this job.');
    }

    if (
      typeof input.attemptCount === 'number' &&
      input.attemptCount !== existing.attemptCount
    ) {
      throw new ConflictError(
        `Stale worker attempt failure callback: expected attempt ${existing.attemptCount}, received ${input.attemptCount}.`
      );
    }

    if (existing.status === 'succeeded') {
      throw new ConflictError(`Cannot mark succeeded job "${jobId}" as failed.`);
    }

    if (existing.status !== 'running') {
      throw new ConflictError(`Cannot fail job "${jobId}" in status "${existing.status}".`);
    }

    // Strip any URL query parameters before saving error details
    const sanitizedError = (input.errorMessage || 'Worker execution failed')
      .replace(/\?[^\s"']+/g, '?[REDACTED]')
      .slice(0, 500);
    const errorCode = (input.errorCode || 'WORKER_EXECUTION_FAILED').slice(0, 64);

    const updated = await this.db.updateImagingJob(caseId, jobId, {
      status: 'failed',
      errorCode,
      errorMessage: sanitizedError,
      completionTokenHash: undefined,
      leaseExpiresAt: undefined,
      completedAt: new Date().toISOString(),
    });

    return this.sanitizeJob(updated);
  }
}

let defaultImagingJobsService: ImagingJobsService | null = null;

export function resetDefaultImagingJobsService(): void {
  defaultImagingJobsService = null;
}

export function getImagingJobsService(
  db?: IDatabaseAdapter,
  casesService?: CasesService,
  storageService?: StorageService
): ImagingJobsService {
  if (!defaultImagingJobsService || db || casesService || storageService) {
    defaultImagingJobsService = new ImagingJobsService(db, casesService, storageService);
  }
  return defaultImagingJobsService;
}

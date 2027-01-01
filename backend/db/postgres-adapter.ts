/**
 * ADRAB / SADIE Backend — Production PostgreSQL / Supabase Persistence Adapter
 *
 * Implements persistent database operations using Supabase Client (PostgREST / PostgreSQL 15+).
 * Adheres strictly to the unified IDatabaseAdapter contract.
 *
 * Safety Invariants:
 * - Strictly raw data and descriptive records only.
 * - Does NOT calculate rubric scores, assign healing grades, or run clinical predictions.
 * - Enforces append-only immutable audit trail.
 * - Prevents SQL injection via parameterized queries.
 */

import crypto from 'node:crypto';
import { SupabaseClient } from '@supabase/supabase-js';
import {
  CaseItem,
  UserItem,
  KnowledgeDocument,
  RubricCriterion,
  RubricVersion,
  CopilotConversation,
  CopilotMessage,
  ImagingJobType,
  ImagingJobStatus,
  ImagingScanEpoch,
  ImagingHumanReviewStatus,
} from '../../src/types/index.js';
import {
  ClinicalExaminationRecord,
  PatientQuestionnaireRecord,
  RadiologicalObservationRecord,
  VerificationStatus,
} from '../types/clinical-records.js';
import {
  ResearchDocument,
  ResearchChunk,
  ResearchCorpusStats,
  AccessLevel,
  DocumentType,
} from '../types/research-ai.js';
import {
  IDatabaseAdapter,
  StoredFileRecord,
  UploadSessionRecord,
  ChecksumVerificationStatus,
  StorageProvider,
  FileAvailabilityStatus,
  CaseFilter,
  ResearchChunkSearchResult,
  ResearchInquiryRecord,
  ImagingJobRecord,
  ClaimImagingJobInput,
} from '../types/database.js';
import {
  AppError,
  NotFoundError,
  ConflictError,
} from '../types/api.js';
import { getSupabaseAdminClient } from './client.js';

export class PostgresDatabaseAdapter implements IDatabaseAdapter {
  public readonly driver = 'postgres' as const;
  private client: SupabaseClient;

  constructor(client?: SupabaseClient) {
    if (client) {
      this.client = client;
    } else {
      this.client = getSupabaseAdminClient();
    }
  }

  /**
   * Translates Supabase PostgREST error codes to standard ADRAB AppError instances
   */
  private handlePostgresError(error: { code?: string; message: string; details?: string }): never {
    const code = error.code;
    const msg = error.message || 'Database operation failed';

    // 23505: Unique violation
    if (code === '23505') {
      throw new ConflictError(`Database constraint violation: duplicate record detected. Details: ${msg}`);
    }
    // 23503: Foreign key violation
    if (code === '23503') {
      throw new NotFoundError(`Referenced record does not exist. Details: ${msg}`);
    }
    // 42P01: Undefined table / missing migration
    if (code === '42P01') {
      throw new AppError(`Database schema error: table does not exist. Please apply migrations. Details: ${msg}`, 503, 'SCHEMA_ERROR');
    }
    // PGRST116: The result contains 0 rows when expecting 1
    if (code === 'PGRST116') {
      throw new NotFoundError(`Record not found: ${msg}`);
    }

    throw new AppError(`PostgreSQL persistence error: ${msg}`, 500, 'DATABASE_ERROR', { code: error.code, details: error.details });
  }

  public async init(): Promise<void> {
    try {
      const { error } = await this.client.from('cases').select('id', { count: 'exact', head: true });
      if (error && error.code !== 'PGRST116') {
        this.handlePostgresError(error);
      }
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(`Production PostgreSQL initialization failed: ${err instanceof Error ? err.message : String(err)}`, 503, 'DATABASE_UNAVAILABLE');
    }
  }

  public async seedResearchCorpus(): Promise<void> {
    // Check if corpus is already seeded
    const { count } = await this.client.from('research_documents').select('id', { count: 'exact', head: true });
    if (count && count > 0) return;

    // Production seed should be executed through migration or administrative CLI
  }

  // =========================================================================
  // 1. Case Management
  // =========================================================================

  public async list(filter?: CaseFilter): Promise<CaseItem[]> {
    let query = this.client.from('cases').select('*, case_measurements(*), case_files(*)');

    // Soft deletion filter
    if (!filter?.includeArchived) {
      query = query.eq('is_deleted', false);
    }

    if (filter?.status && filter.status !== 'all') {
      query = query.eq('status', filter.status);
    }

    if (filter?.procedure && filter.procedure !== 'all') {
      query = query.eq('procedure', filter.procedure);
    }

    if (filter?.tab === 'mine' && filter.currentUserId) {
      query = query.eq('owner_id', filter.currentUserId);
    } else if (filter?.tab === 'shared') {
      query = query.eq('is_shared', true);
    }

    if (filter?.search) {
      const s = `%${filter.search.trim()}%`;
      query = query.or(`case_number.ilike.${s},patient_name.ilike.${s},patient_id.ilike.${s},procedure.ilike.${s},primary_surgeon.ilike.${s}`);
    }

    query = query.order('last_updated', { ascending: false });

    const { data, error } = await query;
    if (error) {
      this.handlePostgresError(error);
    }

    return (data || []).map((row) => this.mapCaseRowToItem(row));
  }

  public async getById(id: string): Promise<CaseItem | null> {
    const { data, error } = await this.client
      .from('cases')
      .select('*, case_measurements(*), case_files(*)')
      .eq('id', id)
      .eq('is_deleted', false)
      .maybeSingle();

    if (error) {
      this.handlePostgresError(error);
    }
    if (!data) return null;

    return this.mapCaseRowToItem(data);
  }

  public async getByCaseNumber(caseNumber: string): Promise<CaseItem | null> {
    const { data, error } = await this.client
      .from('cases')
      .select('*, case_measurements(*), case_files(*)')
      .eq('case_number', caseNumber)
      .eq('is_deleted', false)
      .maybeSingle();

    if (error) {
      this.handlePostgresError(error);
    }
    if (!data) return null;

    return this.mapCaseRowToItem(data);
  }

  public async insert(c: Partial<CaseItem>, actorId: string): Promise<CaseItem> {
    const id = c.id || crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const caseNumber = c.caseNumber || `MX-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;

    const caseRow = {
      id,
      case_number: caseNumber,
      patient_name: c.patientName || 'Anonymous Patient',
      patient_id: c.patientId || `MRN-${Math.floor(100000 + Math.random() * 899999)}`,
      patient_age: c.age || null,
      patient_gender: c.gender || null,
      procedure: c.procedure || 'Bimaxillary Osteotomy',
      stage: c.stage || 'Pre-Operative Planning',
      status: c.status || 'draft',
      last_updated: nowIso,
      surgery_date: c.surgeryDate || null,
      primary_surgeon: c.primarySurgeon || 'Staff Surgeon',
      evaluator: c.evaluator || 'Staff Evaluator',
      owner_id: c.ownerId || actorId,
      is_shared: c.isShared ? true : false,
      needs_attention: c.needsAttention ? true : false,
      attention_reason: c.attentionReason || null,
      notes: c.notes || null,
      is_archived: false,
      is_deleted: false,
      created_at: nowIso,
      updated_at: nowIso,
    };

    const { error: insertError } = await this.client.from('cases').insert(caseRow);
    if (insertError) {
      this.handlePostgresError(insertError);
    }

    // Insert measurements if provided
    if (c.measurements && c.measurements.length > 0) {
      const measurementRows = c.measurements.map((m) => ({
        id: m.id || crypto.randomUUID(),
        case_id: id,
        name: m.name,
        landmark: m.landmark,
        pre_op: m.preOp,
        post_op: m.postOp,
        change: m.change,
        unit: m.unit,
        expected_range_min: m.expectedRange?.[0] ?? null,
        expected_range_max: m.expectedRange?.[1] ?? null,
        status: m.status,
        category: m.category,
        notes: m.notes,
        created_at: nowIso,
      }));

      const { error: mError } = await this.client.from('case_measurements').insert(measurementRows);
      if (mError) {
        // Rollback case creation on measurement failure
        await this.client.from('cases').delete().eq('id', id);
        this.handlePostgresError(mError);
      }
    }

    // Append-only audit record
    await this.logAudit(id, actorId, 'CREATE_CASE', `Case ${caseNumber} created.`);

    const created = await this.getById(id);
    if (!created) {
      throw new AppError('Failed to retrieve newly created case.', 500, 'DATABASE_ERROR');
    }
    return created;
  }

  public async update(id: string, patch: Partial<CaseItem>, actorId: string): Promise<CaseItem> {
    const existing = await this.getById(id);
    if (!existing) {
      throw new NotFoundError(`Case "${id}" not found.`);
    }

    const nowIso = new Date().toISOString();
    const updatePayload: Record<string, unknown> = {
      updated_at: nowIso,
      last_updated: nowIso,
    };

    if (patch.caseNumber !== undefined) updatePayload.case_number = patch.caseNumber;
    if (patch.patientName !== undefined) updatePayload.patient_name = patch.patientName;
    if (patch.patientId !== undefined) updatePayload.patient_id = patch.patientId;
    if (patch.age !== undefined) updatePayload.patient_age = patch.age;
    if (patch.gender !== undefined) updatePayload.patient_gender = patch.gender;
    if (patch.procedure !== undefined) updatePayload.procedure = patch.procedure;
    if (patch.stage !== undefined) updatePayload.stage = patch.stage;
    if (patch.status !== undefined) updatePayload.status = patch.status;
    if (patch.surgeryDate !== undefined) updatePayload.surgery_date = patch.surgeryDate;
    if (patch.primarySurgeon !== undefined) updatePayload.primary_surgeon = patch.primarySurgeon;
    if (patch.evaluator !== undefined) updatePayload.evaluator = patch.evaluator;
    if (patch.isShared !== undefined) updatePayload.is_shared = patch.isShared;
    if (patch.needsAttention !== undefined) updatePayload.needs_attention = patch.needsAttention;
    if (patch.attentionReason !== undefined) updatePayload.attention_reason = patch.attentionReason;
    if (patch.notes !== undefined) updatePayload.notes = patch.notes;

    const { error: updateError } = await this.client.from('cases').update(updatePayload).eq('id', id);
    if (updateError) {
      this.handlePostgresError(updateError);
    }

    // Sync measurements if patched
    if (patch.measurements) {
      await this.client.from('case_measurements').delete().eq('case_id', id);
      if (patch.measurements.length > 0) {
        const rows = patch.measurements.map((m) => ({
          id: m.id || `m-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          case_id: id,
          name: m.name,
          landmark: m.landmark,
          pre_op: m.preOp,
          post_op: m.postOp,
          change: m.change,
          unit: m.unit,
          expected_range_min: m.expectedRange?.[0] ?? null,
          expected_range_max: m.expectedRange?.[1] ?? null,
          status: m.status,
          category: m.category,
          notes: m.notes,
          created_at: nowIso,
        }));
        const { error: mErr } = await this.client.from('case_measurements').insert(rows);
        if (mErr) this.handlePostgresError(mErr);
      }
    }

    await this.logAudit(id, actorId, 'UPDATE_CASE', `Case ${existing.caseNumber} metadata updated.`);

    const updated = await this.getById(id);
    if (!updated) {
      throw new AppError('Failed to retrieve updated case.', 500, 'DATABASE_ERROR');
    }
    return updated;
  }

  public async delete(id: string, actorId: string): Promise<boolean> {
    const existing = await this.getById(id);
    if (!existing) {
      throw new NotFoundError(`Case "${id}" not found.`);
    }

    const nowIso = new Date().toISOString();
    const { error } = await this.client
      .from('cases')
      .update({ is_deleted: true, is_archived: true, updated_at: nowIso, last_updated: nowIso })
      .eq('id', id);

    if (error) {
      this.handlePostgresError(error);
    }

    await this.logAudit(id, actorId, 'SOFT_DELETE_CASE', `Case ${existing.caseNumber} soft-deleted.`);
    return true;
  }

  public async archive(id: string, actorId: string): Promise<CaseItem> {
    const existing = await this.getById(id);
    if (!existing) {
      throw new NotFoundError(`Case "${id}" not found.`);
    }

    const nowIso = new Date().toISOString();
    const { error } = await this.client
      .from('cases')
      .update({ is_archived: true, status: 'archived', updated_at: nowIso, last_updated: nowIso })
      .eq('id', id);

    if (error) {
      this.handlePostgresError(error);
    }

    await this.logAudit(id, actorId, 'ARCHIVE_CASE', `Case ${existing.caseNumber} archived.`);
    return (await this.getById(id))!;
  }

  // =========================================================================
  // 2. Case Files Metadata
  // =========================================================================

  public async insertFileRecord(file: StoredFileRecord): Promise<void> {
    const nowIso = new Date().toISOString();
    const validUploadDate =
      file.uploadDate && !isNaN(Date.parse(file.uploadDate)) ? file.uploadDate : nowIso;
    const validFileTypes = ['dicom', 'mesh_stl', 'mesh_obj', 'photograph', 'report_pdf', 'other'];
    const normalizedFileType = validFileTypes.includes((file.type || '').toLowerCase())
      ? file.type.toLowerCase()
      : 'other';
    const row = {
      id: file.id,
      case_id: file.caseId,
      name: file.name,
      file_type: normalizedFileType,
      type: file.type,
      size: file.size,
      size_bytes: file.sizeBytes || 0,
      mime_type: file.mimeType,
      storage_path: file.storagePath,
      storage_provider: file.storageProvider || 'supabase',
      bucket_name: file.bucketName || 'case-files',
      sha256_hash: file.sha256Hash,
      checksum_verification_status: file.checksumVerificationStatus || 'unverified',
      status: file.status || 'available',
      uploaded_by: file.uploaderId,
      uploader_id: file.uploaderId,
      upload_date: validUploadDate,
      url: file.url,
      view_type: file.viewType,
      is_key_imaging: file.isKeyImaging ? true : false,
      created_at: file.createdAt || nowIso,
    };

    const { error } = await this.client.from('case_files').insert(row);
    if (error) {
      this.handlePostgresError(error);
    }

    await this.logAudit(file.caseId, file.uploaderId, 'UPLOAD_FILE', `Uploaded file ${file.name} (SHA-256: ${file.sha256Hash.substring(0, 8)}...).`);
  }

  public async getFileRecord(caseId: string, fileId: string): Promise<StoredFileRecord | null> {
    const { data, error } = await this.client
      .from('case_files')
      .select('*')
      .eq('case_id', caseId)
      .eq('id', fileId)
      .maybeSingle();

    if (error) {
      this.handlePostgresError(error);
    }
    if (!data) return null;

    return this.mapFileRowToRecord(data);
  }

  public async listFilesForCase(caseId: string): Promise<StoredFileRecord[]> {
    const { data, error } = await this.client
      .from('case_files')
      .select('*')
      .eq('case_id', caseId)
      .order('upload_date', { ascending: false });

    if (error) {
      this.handlePostgresError(error);
    }

    return (data || []).map((r) => this.mapFileRowToRecord(r));
  }

  public async deleteFileRecord(caseId: string, fileId: string): Promise<boolean> {
    const file = await this.getFileRecord(caseId, fileId);
    if (!file) {
      throw new NotFoundError(`File "${fileId}" not found for case "${caseId}".`);
    }

    const { error } = await this.client
      .from('case_files')
      .delete()
      .eq('case_id', caseId)
      .eq('id', fileId);

    if (error) {
      this.handlePostgresError(error);
    }

    await this.logAudit(caseId, file.uploaderId, 'DELETE_FILE', `File ${file.name} removed from case records.`);
    return true;
  }

  // --- Upload Sessions ---

  public async createUploadSession(session: UploadSessionRecord): Promise<void> {
    const row = {
      id: session.id,
      case_id: session.caseId,
      uploader_id: session.uploaderId,
      filename: session.filename,
      file_type: session.fileType,
      declared_size_bytes: session.declaredSizeBytes,
      mime_type: session.mimeType,
      storage_path: session.storagePath,
      bucket_name: session.bucketName || 'case-files',
      upload_token: session.uploadToken || null,
      signed_upload_url: session.signedUploadUrl || null,
      upload_method: session.uploadMethod,
      status: session.status,
      client_declared_sha256: session.clientDeclaredSha256 || null,
      is_key_imaging: session.isKeyImaging ? true : false,
      expires_at: session.expiresAt,
      created_at: session.createdAt,
      confirmed_at: session.confirmedAt || null,
    };

    const { error } = await this.client.from('file_upload_sessions').insert(row);
    if (error) {
      this.handlePostgresError(error);
    }

    await this.logAudit(
      session.caseId,
      session.uploaderId,
      'CREATE_UPLOAD_SESSION',
      `Upload session created for ${session.filename} (${session.declaredSizeBytes} bytes).`
    );
  }

  public async getUploadSession(sessionId: string): Promise<UploadSessionRecord | null> {
    const { data, error } = await this.client
      .from('file_upload_sessions')
      .select('*')
      .eq('id', sessionId)
      .maybeSingle();

    if (error) {
      this.handlePostgresError(error);
    }
    if (!data) return null;

    return this.mapUploadSessionRow(data);
  }

  public async confirmUploadSession(
    sessionId: string,
    fileRecord: StoredFileRecord,
    actorId: string
  ): Promise<StoredFileRecord> {
    // 1. Attempt database-side atomic RPC transaction first
    const { data: rpcData, error: rpcError } = await this.client.rpc('confirm_file_upload_atomic', {
      p_session_id: sessionId,
      p_actual_size_bytes: fileRecord.sizeBytes || 0,
      p_sha256_hash: fileRecord.sha256Hash || '',
      p_checksum_status: fileRecord.checksumVerificationStatus || 'unverified',
      p_actor_id: actorId,
    });

    if (!rpcError && rpcData) {
      return {
        id: rpcData.id,
        caseId: rpcData.caseId,
        name: rpcData.name,
        type: rpcData.type,
        size: rpcData.size,
        sizeBytes: rpcData.sizeBytes,
        mimeType: rpcData.mimeType,
        storagePath: rpcData.storagePath,
        storageProvider: rpcData.storageProvider || 'supabase',
        bucketName: rpcData.bucketName || 'case-files',
        sha256Hash: rpcData.sha256Hash,
        checksumVerificationStatus: rpcData.checksumVerificationStatus,
        status: rpcData.status,
        uploaderId: rpcData.uploaderId,
        uploadDate: rpcData.uploadDate,
        url: rpcData.url,
        viewType: rpcData.viewType,
        isKeyImaging: rpcData.isKeyImaging,
        createdAt: rpcData.createdAt,
      };
    }

    if (rpcError) {
      if (rpcError.message?.includes('already been confirmed') || rpcError.code === '23505') {
        throw new ConflictError(`Upload session "${sessionId}" has already been confirmed.`);
      }
      if (rpcError.message?.includes('expired')) {
        throw new AppError(`Upload session "${sessionId}" has expired.`, 410, 'UPLOAD_SESSION_EXPIRED');
      }
      if (rpcError.message?.includes('does not exist') || rpcError.code === 'P0002') {
        throw new NotFoundError(`Upload session "${sessionId}" does not exist.`);
      }
      const functionMissing = rpcError.code === '42883' || rpcError.message?.includes('does not exist');
      if (!functionMissing) {
        this.handlePostgresError(rpcError);
      }
    }

    // Fallback: Multi-step update
    const session = await this.getUploadSession(sessionId);
    if (!session) {
      throw new NotFoundError(`Upload session "${sessionId}" not found.`);
    }
    if (session.status === 'confirmed') {
      throw new ConflictError(`Upload session "${sessionId}" has already been confirmed.`);
    }
    if (session.status === 'expired' || new Date() > new Date(session.expiresAt)) {
      throw new AppError(`Upload session "${sessionId}" has expired.`, 410, 'UPLOAD_SESSION_EXPIRED');
    }

    const nowIso = new Date().toISOString();
    const { error: sessErr } = await this.client
      .from('file_upload_sessions')
      .update({ status: 'confirmed', confirmed_at: nowIso })
      .eq('id', sessionId);
    if (sessErr) this.handlePostgresError(sessErr);

    await this.insertFileRecord(fileRecord);

    await this.client
      .from('cases')
      .update({ last_updated: nowIso, updated_at: nowIso })
      .eq('id', fileRecord.caseId);

    await this.logAudit(
      fileRecord.caseId,
      actorId,
      'CONFIRM_UPLOAD',
      `Confirmed upload for ${fileRecord.name} (SHA-256: ${(fileRecord.sha256Hash || '').substring(0, 8)}...).`
    );

    return fileRecord;
  }

  public async listUploadSessions(caseId?: string): Promise<UploadSessionRecord[]> {
    let query = this.client
      .from('file_upload_sessions')
      .select('*')
      .order('created_at', { ascending: false });

    if (caseId) {
      query = query.eq('case_id', caseId);
    }

    const { data, error } = await query;
    if (error) {
      this.handlePostgresError(error);
    }

    return (data || []).map((r) => this.mapUploadSessionRow(r));
  }

  public async cleanupExpiredUploadSessions(olderThanMs = 24 * 60 * 60 * 1000): Promise<number> {
    const cutoff = new Date(Date.now() - olderThanMs).toISOString();
    const nowIso = new Date().toISOString();

    const { data, error } = await this.client
      .from('file_upload_sessions')
      .update({ status: 'expired' })
      .eq('status', 'pending')
      .or(`expires_at.lt.${nowIso},created_at.lt.${cutoff}`)
      .select('id');

    if (error) {
      this.handlePostgresError(error);
    }

    return data ? data.length : 0;
  }

  // =========================================================================
  // 3. Raw Clinical Records
  // =========================================================================

  public async insertExamination(record: ClinicalExaminationRecord): Promise<void> {
    const row = {
      id: record.id,
      case_id: record.caseId,
      examiner_id: record.examinerId,
      examiner_name: record.examinerName,
      examiner_role: record.examinerRole,
      exam_date: record.examDate,
      clinical_stage: record.clinicalStage,
      domain: record.domain,
      notes: record.notes,
      epistemic_state: record.epistemicState,
      state_reason: record.stateReason,
      findings_json: record.findings ? JSON.stringify(record.findings) : '[]',
      created_at: record.createdAt || new Date().toISOString(),
    };

    const { error } = await this.client.from('raw_clinical_examinations').insert(row);
    if (error) {
      this.handlePostgresError(error);
    }
  }

  public async listExaminationsForCase(caseId: string): Promise<ClinicalExaminationRecord[]> {
    const { data, error } = await this.client
      .from('raw_clinical_examinations')
      .select('*')
      .eq('case_id', caseId)
      .order('exam_date', { ascending: false });

    if (error) {
      this.handlePostgresError(error);
    }

    return (data || []).map((r) => ({
      id: r.id,
      caseId: r.case_id,
      examinerId: r.examiner_id,
      examinerName: r.examiner_name,
      examinerRole: r.examiner_role,
      examDate: r.exam_date,
      clinicalStage: r.clinical_stage,
      domain: r.domain,
      notes: r.notes,
      epistemicState: r.epistemic_state,
      stateReason: r.state_reason,
      findings: typeof r.findings_json === 'string' ? JSON.parse(r.findings_json) : r.findings_json,
      createdAt: r.created_at,
    }));
  }

  public async insertQuestionnaire(record: PatientQuestionnaireRecord): Promise<void> {
    const row = {
      id: record.id,
      case_id: record.caseId,
      instrument_name: record.instrumentName,
      instrument_version: record.instrumentVersion || '1.0',
      respondent_type: record.respondentType,
      completion_date: record.completionDate,
      responses_json: JSON.stringify(record.responses),
      epistemic_state: record.epistemicState,
      recorded_by: record.recordedBy,
      created_at: record.createdAt || new Date().toISOString(),
    };

    const { error } = await this.client.from('raw_patient_questionnaires').insert(row);
    if (error) {
      this.handlePostgresError(error);
    }
  }

  public async listQuestionnairesForCase(caseId: string): Promise<PatientQuestionnaireRecord[]> {
    const { data, error } = await this.client
      .from('raw_patient_questionnaires')
      .select('*')
      .eq('case_id', caseId)
      .order('completion_date', { ascending: false });

    if (error) {
      this.handlePostgresError(error);
    }

    return (data || []).map((r) => ({
      id: r.id,
      caseId: r.case_id,
      instrumentName: r.instrument_name,
      instrumentVersion: r.instrument_version,
      respondentType: r.respondent_type,
      completionDate: r.completion_date,
      responses: typeof r.responses_json === 'string' ? JSON.parse(r.responses_json) : r.responses_json,
      epistemicState: r.epistemic_state,
      recordedBy: r.recorded_by,
      createdAt: r.created_at,
    }));
  }

  public async insertRadiologicalObservation(record: RadiologicalObservationRecord): Promise<void> {
    const row = {
      id: record.id,
      case_id: record.caseId,
      anatomical_region: record.anatomicalRegion,
      observation_text: record.observationText,
      observation_source: record.observationSource,
      observation_method: record.observationMethod,
      imaging_file_id: record.imagingFileId || null,
      measurement_value: record.measurementValue ?? null,
      measurement_unit: record.measurementUnit || null,
      reference_range_min: record.referenceRange?.[0] ?? null,
      reference_range_max: record.referenceRange?.[1] ?? null,
      epistemic_state: record.epistemicState,
      epistemic_notes: record.epistemicNotes || null,
      recorded_by: record.recordedBy,
      reviewer_id: record.reviewerId || null,
      reviewer_role: record.reviewerRole || null,
      review_timestamp: record.reviewTimestamp || null,
      verification_status: record.verificationStatus || 'pending_review',
      created_at: record.createdAt || new Date().toISOString(),
      updated_at: record.updatedAt || new Date().toISOString(),
    };

    const { error } = await this.client.from('raw_radiological_observations').insert(row);
    if (error) {
      this.handlePostgresError(error);
    }
  }

  public async getRadiologicalObservation(caseId: string, id: string): Promise<RadiologicalObservationRecord | null> {
    const { data, error } = await this.client
      .from('raw_radiological_observations')
      .select('*')
      .eq('case_id', caseId)
      .eq('id', id)
      .maybeSingle();

    if (error) {
      this.handlePostgresError(error);
    }
    if (!data) return null;

    return this.mapRadRowToRecord(data);
  }

  public async listRadiologicalObservationsForCase(caseId: string): Promise<RadiologicalObservationRecord[]> {
    const { data, error } = await this.client
      .from('raw_radiological_observations')
      .select('*')
      .eq('case_id', caseId)
      .order('created_at', { ascending: false });

    if (error) {
      this.handlePostgresError(error);
    }

    return (data || []).map((r) => this.mapRadRowToRecord(r));
  }

  public async updateRadiologicalVerification(
    caseId: string,
    observationId: string,
    reviewerId: string,
    reviewerRole: string,
    status: VerificationStatus,
    amendedText?: string
  ): Promise<RadiologicalObservationRecord> {
    const existing = await this.getRadiologicalObservation(caseId, observationId);
    if (!existing) {
      throw new NotFoundError(`Radiological observation "${observationId}" not found for case "${caseId}".`);
    }

    const nowIso = new Date().toISOString();
    const updatePayload: Record<string, unknown> = {
      verification_status: status,
      reviewer_id: reviewerId,
      reviewer_role: reviewerRole,
      review_timestamp: nowIso,
      updated_at: nowIso,
    };

    if (status === 'amended' && amendedText) {
      updatePayload.observation_text = amendedText.trim();
    }

    const { error } = await this.client
      .from('raw_radiological_observations')
      .update(updatePayload)
      .eq('case_id', caseId)
      .eq('id', observationId);

    if (error) {
      this.handlePostgresError(error);
    }

    return (await this.getRadiologicalObservation(caseId, observationId))!;
  }

  // =========================================================================
  // 4. Users & Team Management (Authoritative public.profiles table)
  // =========================================================================

  public async listUsers(): Promise<UserItem[]> {
    const { data, error } = await this.client.from('profiles').select('*').order('name');
    if (error) {
      this.handlePostgresError(error);
    }

    return (data || []).map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      status: u.status || (u.active === false ? 'Suspended' : 'Active'),
      department: u.department,
      casesCount: u.cases_count || 0,
      lastActive: u.last_active || u.updated_at || u.created_at,
      avatarUrl: u.avatar_url,
    }));
  }

  public async getUserById(id: string): Promise<UserItem | null> {
    const { data, error } = await this.client.from('profiles').select('*').eq('id', id).maybeSingle();
    if (error) this.handlePostgresError(error);
    if (!data) return null;

    return {
      id: data.id,
      name: data.name,
      email: data.email,
      role: data.role,
      status: data.status || (data.active === false ? 'Suspended' : 'Active'),
      department: data.department,
      casesCount: data.cases_count || 0,
      lastActive: data.last_active || data.updated_at || data.created_at,
      avatarUrl: data.avatar_url,
    };
  }

  public async getUserByEmail(email: string): Promise<UserItem | null> {
    const { data, error } = await this.client.from('profiles').select('*').eq('email', email.trim()).maybeSingle();
    if (error) this.handlePostgresError(error);
    if (!data) return null;

    return {
      id: data.id,
      name: data.name,
      email: data.email,
      role: data.role,
      status: data.status || (data.active === false ? 'Suspended' : 'Active'),
      department: data.department,
      casesCount: data.cases_count || 0,
      lastActive: data.last_active || data.updated_at || data.created_at,
      avatarUrl: data.avatar_url,
    };
  }

  public async insertUser(u: Partial<UserItem>): Promise<UserItem> {
    const id = u.id || crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const status = u.status || 'Active';

    const row = {
      id,
      name: u.name || 'New Clinician',
      email: u.email!,
      role: u.role || 'Resident',
      status,
      active: status !== 'Suspended',
      department: u.department || 'Oral & Maxillofacial Surgery',
      cases_count: u.casesCount || 0,
      last_active: nowIso,
      avatar_url: u.avatarUrl || null,
      created_at: nowIso,
      updated_at: nowIso,
    };

    const { error } = await this.client.from('profiles').insert(row);
    if (error) {
      this.handlePostgresError(error);
    }

    return (await this.getUserById(id))!;
  }

  public async updateUser(id: string, data: Partial<UserItem>): Promise<UserItem> {
    const existing = await this.getUserById(id);
    if (!existing) {
      throw new NotFoundError(`User "${id}" not found.`);
    }

    const updatePayload: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (data.name !== undefined) updatePayload.name = data.name;
    if (data.email !== undefined) updatePayload.email = data.email;
    if (data.role !== undefined) updatePayload.role = data.role;
    if (data.status !== undefined) {
      updatePayload.status = data.status;
      updatePayload.active = data.status !== 'Suspended';
    }
    if (data.department !== undefined) updatePayload.department = data.department;
    if (data.casesCount !== undefined) updatePayload.cases_count = data.casesCount;

    const { error } = await this.client.from('profiles').update(updatePayload).eq('id', id);
    if (error) {
      this.handlePostgresError(error);
    }

    return (await this.getUserById(id))!;
  }

  public async toggleUserStatus(id: string): Promise<UserItem> {
    const existing = await this.getUserById(id);
    if (!existing) {
      throw new NotFoundError(`User "${id}" not found.`);
    }

    const newStatus = existing.status === 'Active' ? 'Suspended' : 'Active';
    return this.updateUser(id, { status: newStatus as UserItem['status'] });
  }

  // =========================================================================
  // 5. Knowledge & Rubric Reference Data
  // =========================================================================

  public async listKnowledgeDocs(): Promise<KnowledgeDocument[]> {
    const { data, error } = await this.client.from('knowledge_documents').select('*').order('title');
    if (error) this.handlePostgresError(error);

    return (data || []).map((d) => ({
      id: d.id,
      title: d.title,
      category: d.category,
      version: d.version,
      lastUpdated: d.last_updated,
      pages: d.pages,
      author: d.author,
      summary: d.summary,
      downloadUrl: d.download_url,
      contentMarkdown: d.content_markdown,
    }));
  }

  public async getKnowledgeDocById(id: string): Promise<KnowledgeDocument | null> {
    const { data, error } = await this.client.from('knowledge_documents').select('*').eq('id', id).maybeSingle();
    if (error) this.handlePostgresError(error);
    if (!data) return null;

    return {
      id: data.id,
      title: data.title,
      category: data.category,
      version: data.version,
      lastUpdated: data.last_updated,
      pages: data.pages,
      author: data.author,
      summary: data.summary,
      downloadUrl: data.download_url,
      contentMarkdown: data.content_markdown,
    };
  }

  public async listRubricCriteria(): Promise<RubricCriterion[]> {
    const { data, error } = await this.client.from('rubric_criteria').select('*').order('code');
    if (error) this.handlePostgresError(error);

    return (data || []).map((r) => ({
      id: r.id,
      code: r.code,
      title: r.title,
      domain: r.domain,
      weight: r.weight,
      targetRange: r.target_range,
      toleranceMm: r.tolerance_mm,
      description: r.description,
      updatedInVersion: r.updated_in_version,
    }));
  }

  public async listRubricVersions(): Promise<RubricVersion[]> {
    const { data, error } = await this.client.from('rubric_versions').select('*').order('release_date', { ascending: false });
    if (error) this.handlePostgresError(error);

    return (data || []).map((v) => ({
      version: v.version,
      releaseDate: v.release_date,
      status: v.status,
      changelog: typeof v.changelog_json === 'string' ? JSON.parse(v.changelog_json) : v.changelog_json,
      reviewedBy: v.reviewed_by,
    }));
  }

  // =========================================================================
  // 6. Copilot Dialogue Persistence
  // =========================================================================

  public async listConversations(ownerId?: string): Promise<CopilotConversation[]> {
    let query = this.client.from('copilot_conversations').select('*');
    if (ownerId) {
      query = query.eq('owner_id', ownerId);
    }
    query = query.order('updated_at', { ascending: false });

    const { data, error } = await query;
    if (error) this.handlePostgresError(error);

    const convos: CopilotConversation[] = [];
    for (const row of data || []) {
      const messages = await this.getConversationMessages(row.id);
      convos.push({
        id: row.id,
        title: row.title,
        caseId: row.case_id,
        caseName: row.case_name,
        messages,
      });
    }
    return convos;
  }

  public async getConversationById(id: string): Promise<CopilotConversation | null> {
    const { data, error } = await this.client.from('copilot_conversations').select('*').eq('id', id).maybeSingle();
    if (error) this.handlePostgresError(error);
    if (!data) return null;

    const messages = await this.getConversationMessages(id);
    return {
      id: data.id,
      title: data.title,
      caseId: data.case_id,
      caseName: data.case_name,
      messages,
    };
  }

  public async createConversation(title: string, caseId?: string, ownerId = 'usr-1'): Promise<CopilotConversation> {
    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    let caseName: string | undefined;
    if (caseId) {
      const c = await this.getById(caseId);
      if (c) caseName = `${c.patientName} (${c.caseNumber})`;
    }

    const row = {
      id,
      title: title.trim(),
      case_id: caseId || null,
      case_name: caseName || null,
      owner_id: ownerId,
      created_at: nowIso,
      updated_at: nowIso,
    };

    const { error } = await this.client.from('copilot_conversations').insert(row);
    if (error) this.handlePostgresError(error);

    return {
      id,
      title: title.trim(),
      caseId,
      caseName,
      messages: [],
    };
  }

  public async renameConversation(id: string, title: string): Promise<boolean> {
    const { error } = await this.client
      .from('copilot_conversations')
      .update({ title: title.trim(), updated_at: new Date().toISOString() })
      .eq('id', id);

    if (error) this.handlePostgresError(error);
    return true;
  }

  public async deleteConversation(id: string): Promise<boolean> {
    await this.client.from('copilot_messages').delete().eq('conversation_id', id);
    const { error } = await this.client.from('copilot_conversations').delete().eq('id', id);
    if (error) this.handlePostgresError(error);
    return true;
  }

  public async getConversationMessages(convoId: string): Promise<CopilotMessage[]> {
    const { data, error } = await this.client
      .from('copilot_messages')
      .select('*')
      .eq('conversation_id', convoId)
      .order('timestamp', { ascending: true });

    if (error) this.handlePostgresError(error);

    return (data || []).map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      timestamp: m.timestamp,
      userName: m.user_name,
      userRole: m.user_role,
      caseContextId: m.case_context_id,
      thinkingTrace: m.thinking_trace_json ? JSON.parse(m.thinking_trace_json) : undefined,
      clinicalDossier: m.clinical_dossier_json ? JSON.parse(m.clinical_dossier_json) : undefined,
      sources: m.sources_json ? JSON.parse(m.sources_json) : undefined,
      nestedCard: m.nested_card_json ? JSON.parse(m.nested_card_json) : undefined,
      suggestions: m.suggestions_json ? JSON.parse(m.suggestions_json) : undefined,
    }));
  }

  public async addCopilotMessage(convoId: string, msg: CopilotMessage): Promise<CopilotMessage> {
    const id = msg.id || crypto.randomUUID();
    const nowIso = new Date().toISOString();

    const row = {
      id,
      conversation_id: convoId,
      role: msg.role,
      content: msg.content,
      timestamp: msg.timestamp || nowIso,
      user_name: msg.userName || null,
      user_role: msg.userRole || null,
      case_context_id: msg.caseContextId || null,
      thinking_trace_json: msg.thinkingTrace ? JSON.stringify(msg.thinkingTrace) : null,
      clinical_dossier_json: msg.clinicalDossier ? JSON.stringify(msg.clinicalDossier) : null,
      sources_json: msg.sources ? JSON.stringify(msg.sources) : null,
      nested_card_json: msg.nestedCard ? JSON.stringify(msg.nestedCard) : null,
      suggestions_json: msg.suggestions ? JSON.stringify(msg.suggestions) : null,
      created_at: nowIso,
    };

    const { error } = await this.client.from('copilot_messages').insert(row);
    if (error) this.handlePostgresError(error);

    // Update conversation timestamp
    await this.client.from('copilot_conversations').update({ updated_at: nowIso }).eq('id', convoId);

    return { ...msg, id };
  }

  // =========================================================================
  // 7. Non-Clinical Research AI Literature Corpus
  // =========================================================================

  public async insertResearchDocument(doc: ResearchDocument): Promise<void> {
    const row = {
      id: doc.id,
      title: doc.title,
      authors_json: JSON.stringify(doc.authors),
      publication_details_json: JSON.stringify(doc.publicationDetails),
      document_type: doc.documentType,
      access_level: doc.accessLevel,
      verification_status: doc.verificationStatus,
      approved_for_ai: doc.approvedForAi ? 1 : 0,
      file_path: doc.filePath || null,
      abstract_text: doc.abstractText || null,
      governance_notes: doc.governanceNotes || null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const { error } = await this.client.from('research_documents').insert(row);
    if (error) this.handlePostgresError(error);

    if (doc.chunks && doc.chunks.length > 0) {
      for (const chunk of doc.chunks) {
        await this.insertResearchChunk(chunk);
      }
    }
  }

  public async insertResearchChunk(chunk: ResearchChunk): Promise<void> {
    const row = {
      id: chunk.id,
      document_id: chunk.documentId,
      section_title: chunk.sectionTitle,
      page_start: chunk.pageStart || null,
      page_end: chunk.pageEnd || null,
      content: chunk.content,
      keywords_json: JSON.stringify(chunk.keywords || []),
      created_at: new Date().toISOString(),
    };

    const { error } = await this.client.from('research_document_chunks').insert(row);
    if (error) this.handlePostgresError(error);
  }

  public async listResearchDocuments(filter?: {
    approvedOnly?: boolean;
    accessLevel?: AccessLevel;
    documentType?: DocumentType;
  }): Promise<ResearchDocument[]> {
    let query = this.client.from('research_documents').select('*');

    if (filter?.approvedOnly !== false) {
      query = query.eq('approved_for_ai', 1).eq('verification_status', 'approved');
    }
    if (filter?.accessLevel) {
      query = query.eq('access_level', filter.accessLevel);
    }
    if (filter?.documentType) {
      query = query.eq('document_type', filter.documentType);
    }

    const { data, error } = await query;
    if (error) this.handlePostgresError(error);

    return (data || []).map((d) => ({
      id: d.id,
      title: d.title,
      authors: JSON.parse(d.authors_json || '[]'),
      publicationDetails: JSON.parse(d.publication_details_json || '{}'),
      documentType: d.document_type,
      accessLevel: d.access_level,
      verificationStatus: d.verification_status,
      approvedForAi: d.approved_for_ai === 1,
      filePath: d.file_path,
      abstractText: d.abstract_text,
      governanceNotes: d.governance_notes,
    }));
  }

  public async getResearchDocumentById(id: string): Promise<ResearchDocument | null> {
    const { data, error } = await this.client.from('research_documents').select('*').eq('id', id).maybeSingle();
    if (error) this.handlePostgresError(error);
    if (!data) return null;

    const chunks = await this.getResearchDocumentChunks(id);
    return {
      id: data.id,
      title: data.title,
      authors: JSON.parse(data.authors_json || '[]'),
      publicationDetails: JSON.parse(data.publication_details_json || '{}'),
      documentType: data.document_type,
      accessLevel: data.access_level,
      verificationStatus: data.verification_status,
      approvedForAi: data.approved_for_ai === 1,
      filePath: data.file_path,
      abstractText: data.abstract_text,
      governanceNotes: data.governance_notes,
      chunks,
    };
  }

  public async getResearchDocumentChunks(documentId: string): Promise<ResearchChunk[]> {
    const { data, error } = await this.client
      .from('research_document_chunks')
      .select('*')
      .eq('document_id', documentId);

    if (error) this.handlePostgresError(error);

    return (data || []).map((c) => ({
      id: c.id,
      documentId: c.document_id,
      sectionTitle: c.section_title,
      pageStart: c.page_start,
      pageEnd: c.page_end,
      content: c.content,
      keywords: JSON.parse(c.keywords_json || '[]'),
    }));
  }

  public async searchResearchChunks(
    queryTerms: string[],
    options?: { approvedOnly?: boolean; accessLevel?: AccessLevel; limit?: number }
  ): Promise<ResearchChunkSearchResult[]> {
    const approvedOnly = options?.approvedOnly ?? true;
    const limit = options?.limit ?? 10;

    const RESEARCH_STOPWORDS = new Set([
      'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'else', 'when',
      'at', 'by', 'for', 'with', 'about', 'against', 'between', 'into',
      'through', 'during', 'before', 'after', 'above', 'below', 'to', 'from',
      'up', 'down', 'in', 'out', 'on', 'off', 'over', 'under', 'again',
      'further', 'once', 'here', 'there', 'all', 'any', 'both',
      'each', 'few', 'more', 'most', 'other', 'some', 'such', 'no', 'nor',
      'not', 'only', 'own', 'same', 'so', 'than', 'too', 'very', 'can',
      'will', 'just', 'should', 'now', 'is', 'am', 'are', 'was', 'were',
      'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did',
      'what', 'which', 'who', 'whom', 'this', 'that', 'these', 'those',
      'how', 'why', 'where', 'regarding', 'first', 'first-line', 'standard'
    ]);

    const filteredTerms = queryTerms
      .map((t) => t.toLowerCase().trim())
      .filter((t) => t.length >= 3 && !RESEARCH_STOPWORDS.has(t));

    if (filteredTerms.length === 0) return [];

    let chunkQuery = this.client
      .from('research_document_chunks')
      .select('*, research_documents!inner(*)');

    if (approvedOnly) {
      chunkQuery = chunkQuery
        .eq('research_documents.approved_for_ai', 1)
        .eq('research_documents.verification_status', 'approved');
    }

    if (options?.accessLevel) {
      chunkQuery = chunkQuery.eq('research_documents.access_level', options.accessLevel);
    }

    const { data, error } = await chunkQuery;
    if (error) this.handlePostgresError(error);

    const scored: ResearchChunkSearchResult[] = [];

    for (const row of data || []) {
      const docRaw = row.research_documents;
      const content = (row.content || '').toLowerCase();
      const section = (row.section_title || '').toLowerCase();
      const keywords = (JSON.parse(row.keywords_json || '[]') as string[]).map((k) => k.toLowerCase());
      const title = (docRaw.title || '').toLowerCase();

      let score = 0;
      let matchedTerms = 0;

      for (const term of filteredTerms) {
        let termMatched = false;
        if (keywords.includes(term)) {
          score += 10.0;
          termMatched = true;
        } else if (keywords.some((k) => k.includes(term) || term.includes(k))) {
          score += 5.0;
          termMatched = true;
        }

        const termRegex = new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
        if (termRegex.test(section)) {
          score += 8.0;
          termMatched = true;
        }
        if (termRegex.test(title)) {
          score += 4.0;
          termMatched = true;
        }
        if (termRegex.test(content)) {
          score += 2.0;
          termMatched = true;
        }

        if (termMatched) matchedTerms++;
      }

      if (matchedTerms >= 1 && score >= 8.0) {
        scored.push({
          id: row.id,
          documentId: row.document_id,
          sectionTitle: row.section_title,
          pageStart: row.page_start,
          pageEnd: row.page_end,
          content: row.content,
          keywords: JSON.parse(row.keywords_json || '[]'),
          score,
          document: {
            id: docRaw.id,
            title: docRaw.title,
            authors: JSON.parse(docRaw.authors_json || '[]'),
            publicationDetails: JSON.parse(docRaw.publication_details_json || '{}'),
            documentType: docRaw.document_type,
            accessLevel: docRaw.access_level,
            verificationStatus: docRaw.verification_status,
            approvedForAi: docRaw.approved_for_ai === 1,
            filePath: docRaw.file_path,
            abstractText: docRaw.abstract_text,
            governanceNotes: docRaw.governance_notes,
          },
        });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  }

  public async getResearchCorpusStats(): Promise<ResearchCorpusStats> {
    const { count: totalDocs } = await this.client.from('research_documents').select('id', { count: 'exact', head: true });
    const { count: approvedDocs } = await this.client.from('research_documents').select('id', { count: 'exact', head: true }).eq('approved_for_ai', 1);
    const { count: fullTextDocs } = await this.client.from('research_documents').select('id', { count: 'exact', head: true }).eq('access_level', 'full_text');
    const { count: abstractOnlyDocs } = await this.client.from('research_documents').select('id', { count: 'exact', head: true }).eq('access_level', 'abstract_only');
    const { count: totalChunks } = await this.client.from('research_document_chunks').select('id', { count: 'exact', head: true });

    return {
      totalDocuments: totalDocs || 0,
      approvedForAiCount: approvedDocs || 0,
      fullTextCount: fullTextDocs || 0,
      abstractOnlyCount: abstractOnlyDocs || 0,
      totalChunks: totalChunks || 0,
      verificationRequired: true,
      nonClinicalInvariantEnforced: true,
    };
  }

  public async logResearchInquiry(inquiry: ResearchInquiryRecord): Promise<void> {
    const row = {
      id: inquiry.id,
      user_id: inquiry.userId,
      query_text: inquiry.query,
      evidence_found: inquiry.evidenceFound ? 1 : 0,
      citation_count: inquiry.citations.length,
      citations_json: JSON.stringify(inquiry.citations),
      created_at: new Date().toISOString(),
    };

    const { error } = await this.client.from('research_inquiry_logs').insert(row);
    if (error) this.handlePostgresError(error);
  }

  // =========================================================================
  // 8. Asynchronous 3D Imaging Processing Jobs (Migration 009)
  // =========================================================================

  private mapImagingJobRow(r: Record<string, unknown>): ImagingJobRecord {
    return {
      id: r.id as string,
      caseId: r.case_id as string,
      sourceFileId: r.source_file_id as string,
      secondaryFileId: (r.secondary_file_id as string) || undefined,
      scanEpoch: ((r.scan_epoch as string) || 'post_op') as ImagingScanEpoch,
      outputMeshFileId: (r.output_mesh_file_id as string) || undefined,
      mirroredMeshFileId: (r.mirrored_mesh_file_id as string) || undefined,
      jobType: r.job_type as ImagingJobType,
      status: r.status as ImagingJobStatus,
      parameters: (r.parameters_json as Record<string, unknown>) || {},
      resultContract: (r.result_contract_json as Record<string, unknown> | null) ?? null,
      humanReviewStatus: ((r.human_review_status as string) || 'AUTOMATED_EXTRACTION_UNCONFIRMED') as ImagingHumanReviewStatus,
      workerPipelineVersion: (r.worker_pipeline_version as string) || undefined,
      workerId: (r.worker_id as string) || undefined,
      attemptCount: typeof r.attempt_count === 'number' ? r.attempt_count : 0,
      maxAttempts: typeof r.max_attempts === 'number' ? r.max_attempts : 3,
      idempotencyKey: (r.idempotency_key as string) || undefined,
      completionTokenHash: (r.completion_token_hash as string) || undefined,
      leaseExpiresAt: (r.lease_expires_at as string) || undefined,
      resultPersistedAt: (r.result_persisted_at as string) || undefined,
      errorCode: (r.error_code as string) || undefined,
      errorMessage: (r.error_message as string) || undefined,
      requestedBy: (r.requested_by as string) || '',
      createdAt: r.created_at as string,
      startedAt: (r.started_at as string) || undefined,
      completedAt: (r.completed_at as string) || undefined,
    };
  }

  public async createImagingJob(job: ImagingJobRecord): Promise<ImagingJobRecord> {
    const row = {
      id: job.id,
      case_id: job.caseId,
      source_file_id: job.sourceFileId,
      secondary_file_id: job.secondaryFileId || null,
      scan_epoch: job.scanEpoch || 'post_op',
      output_mesh_file_id: job.outputMeshFileId || null,
      mirrored_mesh_file_id: job.mirroredMeshFileId || null,
      job_type: job.jobType,
      status: job.status,
      parameters_json: job.parameters || {},
      result_contract_json: job.resultContract || null,
      human_review_status: job.humanReviewStatus || 'AUTOMATED_EXTRACTION_UNCONFIRMED',
      worker_pipeline_version: job.workerPipelineVersion || null,
      worker_id: job.workerId || null,
      attempt_count: job.attemptCount ?? 0,
      max_attempts: job.maxAttempts ?? 3,
      idempotency_key: job.idempotencyKey || null,
      completion_token_hash: job.completionTokenHash || null,
      lease_expires_at: job.leaseExpiresAt || null,
      result_persisted_at: job.resultPersistedAt || null,
      error_code: job.errorCode || null,
      error_message: job.errorMessage || null,
      requested_by: job.requestedBy || null,
      created_at: job.createdAt,
      started_at: job.startedAt || null,
      completed_at: job.completedAt || null,
    };

    const { data, error } = await this.client
      .from('imaging_processing_jobs')
      .insert(row)
      .select('*')
      .single();

    if (error) {
      this.handlePostgresError(error);
    }

    await this.logAudit(
      job.caseId,
      job.requestedBy,
      'CREATE_IMAGING_JOB',
      `Queued ${job.jobType} job ${job.id} (${job.scanEpoch}) for source file ${job.sourceFileId}.`
    );

    return this.mapImagingJobRow(data as Record<string, unknown>);
  }

  public async getImagingJob(caseId: string, jobId: string): Promise<ImagingJobRecord | null> {
    const { data, error } = await this.client
      .from('imaging_processing_jobs')
      .select('*')
      .eq('case_id', caseId)
      .eq('id', jobId)
      .maybeSingle();

    if (error) {
      this.handlePostgresError(error);
    }
    return data ? this.mapImagingJobRow(data as Record<string, unknown>) : null;
  }

  public async findImagingJobByIdempotencyKey(caseId: string, idempotencyKey: string): Promise<ImagingJobRecord | null> {
    const { data, error } = await this.client
      .from('imaging_processing_jobs')
      .select('*')
      .eq('case_id', caseId)
      .eq('idempotency_key', idempotencyKey)
      .maybeSingle();

    if (error) {
      this.handlePostgresError(error);
    }
    return data ? this.mapImagingJobRow(data as Record<string, unknown>) : null;
  }

  public async listImagingJobsForCase(caseId: string): Promise<ImagingJobRecord[]> {
    const { data, error } = await this.client
      .from('imaging_processing_jobs')
      .select('*')
      .eq('case_id', caseId)
      .order('created_at', { ascending: false });

    if (error) {
      this.handlePostgresError(error);
    }

    return (data || []).map((r) => this.mapImagingJobRow(r as Record<string, unknown>));
  }

  public async claimNextImagingJob(input: ClaimImagingJobInput): Promise<ImagingJobRecord | null> {
    const nowIso = new Date().toISOString();
    let query = this.client
      .from('imaging_processing_jobs')
      .select('*')
      .or(`status.eq.queued,and(status.eq.running,lease_expires_at.lt.${nowIso})`)
      .order('created_at', { ascending: true })
      .limit(10);

    if (input.caseId) {
      query = query.eq('case_id', input.caseId);
    }
    if (input.jobId) {
      query = query.eq('id', input.jobId);
    }

    const { data: candidates, error } = await query;
    if (error) {
      this.handlePostgresError(error);
    }

    for (const candidate of candidates || []) {
      const attemptCount = typeof candidate.attempt_count === 'number' ? candidate.attempt_count : 0;
      const maxAttempts = typeof candidate.max_attempts === 'number' ? candidate.max_attempts : 3;
      if (attemptCount >= maxAttempts) {
        continue;
      }

      const { data: claimed, error: updateErr } = await this.client
        .from('imaging_processing_jobs')
        .update({
          status: 'running',
          worker_id: input.workerId,
          attempt_count: attemptCount + 1,
          completion_token_hash: input.completionTokenHash,
          lease_expires_at: input.leaseExpiresAt,
          started_at: candidate.started_at || nowIso,
          error_code: null,
          error_message: null,
        })
        .eq('id', candidate.id)
        .eq('attempt_count', attemptCount)
        .in('status', ['queued', 'running'])
        .select('*')
        .maybeSingle();

      if (updateErr) {
        this.handlePostgresError(updateErr);
      }

      if (claimed) {
        return this.mapImagingJobRow(claimed as Record<string, unknown>);
      }
    }

    return null;
  }

  public async updateImagingJob(caseId: string, jobId: string, patch: Partial<ImagingJobRecord>): Promise<ImagingJobRecord> {
    const updatePayload: Record<string, unknown> = {};
    if (patch.status !== undefined) updatePayload.status = patch.status;
    if (patch.outputMeshFileId !== undefined) updatePayload.output_mesh_file_id = patch.outputMeshFileId || null;
    if (patch.mirroredMeshFileId !== undefined) updatePayload.mirrored_mesh_file_id = patch.mirroredMeshFileId || null;
    if (patch.resultContract !== undefined) updatePayload.result_contract_json = patch.resultContract || null;
    if (patch.humanReviewStatus !== undefined) updatePayload.human_review_status = patch.humanReviewStatus;
    if ('workerPipelineVersion' in patch) updatePayload.worker_pipeline_version = patch.workerPipelineVersion || null;
    if ('workerId' in patch) updatePayload.worker_id = patch.workerId || null;
    if ('completionTokenHash' in patch) updatePayload.completion_token_hash = patch.completionTokenHash || null;
    if ('leaseExpiresAt' in patch) updatePayload.lease_expires_at = patch.leaseExpiresAt || null;
    if ('resultPersistedAt' in patch) updatePayload.result_persisted_at = patch.resultPersistedAt || null;
    if ('errorCode' in patch) updatePayload.error_code = patch.errorCode || null;
    if ('errorMessage' in patch) updatePayload.error_message = patch.errorMessage || null;
    if ('startedAt' in patch) updatePayload.started_at = patch.startedAt || null;
    if ('completedAt' in patch) updatePayload.completed_at = patch.completedAt || null;

    const { data, error } = await this.client
      .from('imaging_processing_jobs')
      .update(updatePayload)
      .eq('case_id', caseId)
      .eq('id', jobId)
      .select('*')
      .single();

    if (error) {
      this.handlePostgresError(error);
    }

    return this.mapImagingJobRow(data as Record<string, unknown>);
  }

  // =========================================================================
  // Internal Helpers & Audit Logging
  // =========================================================================

  private async logAudit(caseId: string, userId: string, action: string, details: string): Promise<void> {
    const auditRow = {
      id: crypto.randomUUID(),
      case_id: caseId,
      user_id: userId,
      action,
      details: { message: details },
      created_at: new Date().toISOString(),
    };

    const { error } = await this.client.from('case_audit_logs').insert(auditRow);
    if (error) {
      // Non-fatal logging failure logged to stderr but operation proceeds
      console.error('[AUDIT_LOG_ERROR]', error.message);
    }
  }

  private mapCaseRowToItem(r: Record<string, unknown>): CaseItem {
    const measurementsRaw = (r.case_measurements as Record<string, unknown>[]) || [];
    const filesRaw = (r.case_files as Record<string, unknown>[]) || [];

    const measurements = measurementsRaw.map((m) => ({
      id: m.id as string,
      name: (m.name as string) || (m.label as string) || 'Measurement',
      landmark: (m.landmark as string) || 'Anatomical Point',
      preOp: typeof m.pre_op === 'number' ? m.pre_op : (typeof m.value === 'number' ? m.value : 0),
      postOp: typeof m.post_op === 'number' ? m.post_op : 0,
      change: typeof m.change === 'number' ? m.change : 0,
      unit: (m.unit as string) || 'mm',
      expectedRange: [
        typeof m.expected_range_min === 'number' ? m.expected_range_min : 0,
        typeof m.expected_range_max === 'number' ? m.expected_range_max : 5,
      ] as [number, number],
      status: (m.status as string) || (m.flag as string) || 'normal',
      category: (m.category as string) || 'Cephalometrics',
      notes: m.notes as string | undefined,
    }));

    const files = filesRaw.map((f) => ({
      id: f.id as string,
      name: f.name as string,
      type: ((f.type as string) || (f.file_type as string) || 'CT 3D') as CaseItem['files'][0]['type'],
      size: (f.size as string) || `${Math.round(((f.size_bytes as number) || 0) / (1024 * 1024))} MB`,
      sizeBytes: typeof f.size_bytes === 'number' ? f.size_bytes : (f.size_bytes ? Number(f.size_bytes) : undefined),
      sha256Hash: (f.sha256_hash as string) || (f.sha256 as string) || undefined,
      checksumVerificationStatus: (f.checksum_verification_status as any) || undefined,
      uploaderId: (f.uploader_id as string) || undefined,
      storageProvider: (f.storage_provider as any) || undefined,
      status: (f.status as string) || undefined,
      uploadDate: (f.upload_date as string) || (f.created_at as string) || '',
      url: (f.url as string) || '',
      viewType: ((f.view_type as string) || 'axial') as CaseItem['files'][0]['viewType'],
      isKeyImaging: Boolean(f.is_key_imaging),
    }));

    return {
      id: r.id as string,
      caseNumber: r.case_number as string,
      patientName: (r.patient_name as string) || 'Anonymous Patient',
      patientId: (r.patient_id as string) || (r.mrn_hash as string) || 'MRN-UNKNOWN',
      age: (r.patient_age as number) || 0,
      gender: ((r.patient_gender as string) || 'Other') as CaseItem['gender'],
      procedure: ((r.procedure as string) || (r.procedure_type as string) || 'Bimaxillary Osteotomy') as CaseItem['procedure'],
      stage: ((r.stage as string) || 'Pre-Operative Planning') as CaseItem['stage'],
      status: ((r.status as string) || 'draft') as CaseItem['status'],
      lastUpdated: (r.last_updated as string) || (r.updated_at as string) || '',
      surgeryDate: (r.surgery_date as string) || '',
      primarySurgeon: (r.primary_surgeon as string) || 'Staff Surgeon',
      evaluator: (r.evaluator as string) || 'Staff Evaluator',
      ownerId: (r.owner_id as string) || 'usr-1',
      isShared: Boolean(r.is_shared),
      needsAttention: Boolean(r.needs_attention),
      attentionReason: r.attention_reason as string | undefined,
      notes: r.notes as string | undefined,
      domainScores: [],
      measurements,
      evidence: [],
      files,
    };
  }

  private mapFileRowToRecord(r: Record<string, unknown>): StoredFileRecord {
    return {
      id: r.id as string,
      caseId: r.case_id as string,
      name: r.name as string,
      type: r.type as string,
      size: r.size as string,
      sizeBytes: typeof r.size_bytes === 'number' ? r.size_bytes : 0,
      mimeType: r.mime_type as string,
      storagePath: r.storage_path as string,
      storageProvider: (r.storage_provider as StorageProvider) || 'supabase',
      bucketName: (r.bucket_name as string) || 'case-files',
      sha256Hash: (r.sha256_hash as string) || '',
      checksumVerificationStatus: (r.checksum_verification_status as ChecksumVerificationStatus) || 'unverified',
      status: (r.status as FileAvailabilityStatus) || 'available',
      uploaderId: r.uploader_id as string,
      uploadDate: r.upload_date as string,
      url: r.url as string,
      viewType: r.view_type as string,
      isKeyImaging: Boolean(r.is_key_imaging),
      createdAt: r.created_at as string,
    };
  }

  private mapUploadSessionRow(r: Record<string, unknown>): UploadSessionRecord {
    return {
      id: r.id as string,
      caseId: r.case_id as string,
      uploaderId: r.uploader_id as string,
      filename: r.filename as string,
      fileType: r.file_type as string,
      declaredSizeBytes: typeof r.declared_size_bytes === 'number' ? r.declared_size_bytes : Number(r.declared_size_bytes || 0),
      mimeType: r.mime_type as string,
      storagePath: r.storage_path as string,
      bucketName: (r.bucket_name as string) || 'case-files',
      uploadToken: (r.upload_token as string) || undefined,
      signedUploadUrl: (r.signed_upload_url as string) || undefined,
      uploadMethod: (r.upload_method as 'signed-put' | 'resumable-tus') || 'signed-put',
      status: (r.status as 'pending' | 'confirmed' | 'expired' | 'aborted') || 'pending',
      clientDeclaredSha256: (r.client_declared_sha256 as string) || undefined,
      isKeyImaging: Boolean(r.is_key_imaging),
      expiresAt: r.expires_at as string,
      createdAt: r.created_at as string,
      confirmedAt: (r.confirmed_at as string) || undefined,
    };
  }

  private mapRadRowToRecord(r: Record<string, unknown>): RadiologicalObservationRecord {
    return {
      id: r.id as string,
      caseId: r.case_id as string,
      anatomicalRegion: r.anatomical_region as string,
      observationText: r.observation_text as string,
      observationSource: r.observation_source as RadiologicalObservationRecord['observationSource'],
      observationMethod: r.observation_method as RadiologicalObservationRecord['observationMethod'],
      imagingFileId: r.imaging_file_id as string | undefined,
      measurementValue: typeof r.measurement_value === 'number' ? r.measurement_value : undefined,
      measurementUnit: r.measurement_unit as string | undefined,
      referenceRange: (typeof r.reference_range_min === 'number' && typeof r.reference_range_max === 'number')
        ? [r.reference_range_min, r.reference_range_max]
        : undefined,
      epistemicState: r.epistemic_state as RadiologicalObservationRecord['epistemicState'],
      epistemicNotes: r.epistemic_notes as string | undefined,
      recordedBy: r.recorded_by as string,
      reviewerId: r.reviewer_id as string | undefined,
      reviewerRole: r.reviewer_role as string | undefined,
      reviewTimestamp: r.review_timestamp as string | undefined,
      verificationStatus: r.verification_status as VerificationStatus,
      createdAt: r.created_at as string,
      updatedAt: r.updated_at as string,
    };
  }

  public async close(): Promise<void> {
    // Supabase client manages connection lifecycle over HTTP
  }
}

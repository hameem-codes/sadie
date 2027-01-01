/**
 * ADRAB / SADIE Backend — Unified Database Persistence Interface
 *
 * Defines the contract implemented by both the local SQLite development engine
 * and the production PostgreSQL/Supabase persistence adapter.
 *
 * Safety Invariant: Does NOT store or compute clinical scores, rubric grades,
 * or predictions.
 */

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
} from './clinical-records.js';
import {
  ResearchDocument,
  ResearchChunk,
  CitationItem,
  ResearchCorpusStats,
  AccessLevel,
  DocumentType,
} from './research-ai.js';

export type ChecksumVerificationStatus = 'unverified' | 'client_declared' | 'verified_server';
export type StorageProvider = 'local' | 'supabase';
export type FileAvailabilityStatus = 'pending_upload' | 'available' | 'archived';

export interface StoredFileRecord {
  id: string;
  caseId: string;
  name: string;
  type: string;
  size: string;
  sizeBytes?: number;
  mimeType: string;
  storagePath: string;
  storageProvider?: StorageProvider;
  bucketName?: string;
  sha256Hash: string;
  checksumVerificationStatus?: ChecksumVerificationStatus;
  status?: FileAvailabilityStatus;
  uploaderId: string;
  uploadDate: string;
  url: string;
  viewType: string;
  isKeyImaging: boolean;
  createdAt: string;
}

export interface UploadSessionRecord {
  id: string;
  caseId: string;
  uploaderId: string;
  filename: string;
  fileType: string;
  declaredSizeBytes: number;
  mimeType: string;
  storagePath: string;
  bucketName: string;
  uploadToken?: string;
  signedUploadUrl?: string;
  uploadMethod: 'signed-put' | 'resumable-tus';
  status: 'pending' | 'confirmed' | 'expired' | 'aborted';
  clientDeclaredSha256?: string;
  isKeyImaging: boolean;
  expiresAt: string;
  createdAt: string;
  confirmedAt?: string;
}

export interface CaseFilter {
  search?: string;
  tab?: 'all' | 'mine' | 'shared';
  status?: string;
  procedure?: string;
  currentUserId?: string;
  includeArchived?: boolean;
}

export interface ResearchChunkSearchResult extends ResearchChunk {
  document: ResearchDocument;
  score: number;
}

export interface ResearchInquiryRecord {
  id: string;
  userId: string;
  query: string;
  evidenceFound: boolean;
  citations: CitationItem[];
}

export interface ImagingJobRecord {
  id: string;
  caseId: string;
  sourceFileId: string;
  secondaryFileId?: string;
  scanEpoch: ImagingScanEpoch;
  outputMeshFileId?: string;
  mirroredMeshFileId?: string;
  jobType: ImagingJobType;
  status: ImagingJobStatus;
  parameters: Record<string, unknown>;
  resultContract?: Record<string, unknown> | null;
  humanReviewStatus: ImagingHumanReviewStatus;
  workerPipelineVersion?: string;
  workerId?: string;
  attemptCount: number;
  maxAttempts: number;
  idempotencyKey?: string;
  completionTokenHash?: string;
  leaseExpiresAt?: string;
  resultPersistedAt?: string;
  errorCode?: string;
  errorMessage?: string;
  requestedBy: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
}

export interface ClaimImagingJobInput {
  workerId: string;
  caseId?: string;
  jobId?: string;
  completionTokenHash: string;
  leaseExpiresAt: string;
}

export interface IDatabaseAdapter {
  /**
   * Driver identifier ('sqlite' or 'postgres')
   */
  readonly driver: 'sqlite' | 'postgres';

  /**
   * Initializes schema and seed catalogs if required
   */
  init(): Promise<void> | void;

  /**
   * Seeds research AI literature corpus
   */
  seedResearchCorpus(): Promise<void> | void;

  // --- Case Management ---
  list(filter?: CaseFilter): Promise<CaseItem[]> | CaseItem[];
  getById(id: string): Promise<CaseItem | null> | CaseItem | null;
  getByCaseNumber(caseNumber: string): Promise<CaseItem | null> | CaseItem | null;
  insert(c: Partial<CaseItem>, actorId: string): Promise<CaseItem> | CaseItem;
  update(id: string, patch: Partial<CaseItem>, actorId: string): Promise<CaseItem> | CaseItem;
  delete(id: string, actorId: string): Promise<boolean> | boolean;
  archive(id: string, actorId: string): Promise<CaseItem> | CaseItem;

  // --- Case Files Metadata ---
  insertFileRecord(file: StoredFileRecord): Promise<void> | void;
  getFileRecord(caseId: string, fileId: string): Promise<StoredFileRecord | null> | StoredFileRecord | null;
  listFilesForCase(caseId: string): Promise<StoredFileRecord[]> | StoredFileRecord[];
  deleteFileRecord(caseId: string, fileId: string): Promise<boolean> | boolean;

  // --- Upload Sessions ---
  createUploadSession(session: UploadSessionRecord): Promise<void> | void;
  getUploadSession(sessionId: string): Promise<UploadSessionRecord | null> | UploadSessionRecord | null;
  confirmUploadSession(
    sessionId: string,
    fileRecord: StoredFileRecord,
    actorId: string
  ): Promise<StoredFileRecord> | StoredFileRecord;
  listUploadSessions(caseId?: string): Promise<UploadSessionRecord[]> | UploadSessionRecord[];
  cleanupExpiredUploadSessions(olderThanMs?: number): Promise<number> | number;

  // --- Raw Clinical Records ---
  insertExamination(record: ClinicalExaminationRecord): Promise<void> | void;
  listExaminationsForCase(caseId: string): Promise<ClinicalExaminationRecord[]> | ClinicalExaminationRecord[];
  insertQuestionnaire(record: PatientQuestionnaireRecord): Promise<void> | void;
  listQuestionnairesForCase(caseId: string): Promise<PatientQuestionnaireRecord[]> | PatientQuestionnaireRecord[];
  insertRadiologicalObservation(record: RadiologicalObservationRecord): Promise<void> | void;
  getRadiologicalObservation(caseId: string, id: string): Promise<RadiologicalObservationRecord | null> | RadiologicalObservationRecord | null;
  listRadiologicalObservationsForCase(caseId: string): Promise<RadiologicalObservationRecord[]> | RadiologicalObservationRecord[];
  updateRadiologicalVerification(
    caseId: string,
    observationId: string,
    reviewerId: string,
    reviewerRole: string,
    status: VerificationStatus,
    amendedText?: string
  ): Promise<RadiologicalObservationRecord> | RadiologicalObservationRecord;

  // --- Users & Team Management ---
  listUsers(): Promise<UserItem[]> | UserItem[];
  getUserById(id: string): Promise<UserItem | null> | UserItem | null;
  getUserByEmail(email: string): Promise<UserItem | null> | UserItem | null;
  insertUser(u: Partial<UserItem>): Promise<UserItem> | UserItem;
  updateUser(id: string, data: Partial<UserItem>): Promise<UserItem> | UserItem;
  toggleUserStatus(id: string): Promise<UserItem> | UserItem;

  // --- Knowledge & Rubric Reference Data ---
  listKnowledgeDocs(): Promise<KnowledgeDocument[]> | KnowledgeDocument[];
  getKnowledgeDocById(id: string): Promise<KnowledgeDocument | null> | KnowledgeDocument | null;
  listRubricCriteria(): Promise<RubricCriterion[]> | RubricCriterion[];
  listRubricVersions(): Promise<RubricVersion[]> | RubricVersion[];

  // --- Copilot Dialogue Persistence ---
  listConversations(ownerId?: string): Promise<CopilotConversation[]> | CopilotConversation[];
  getConversationById(id: string): Promise<CopilotConversation | null> | CopilotConversation | null;
  createConversation(title: string, caseId?: string, ownerId?: string): Promise<CopilotConversation> | CopilotConversation;
  renameConversation(id: string, title: string): Promise<boolean> | boolean;
  deleteConversation(id: string): Promise<boolean> | boolean;
  getConversationMessages(convoId: string): Promise<CopilotMessage[]> | CopilotMessage[];
  addCopilotMessage(convoId: string, msg: CopilotMessage): Promise<CopilotMessage> | CopilotMessage;

  // --- Non-Clinical Research AI Corpus ---
  insertResearchDocument(doc: ResearchDocument): Promise<void> | void;
  insertResearchChunk(chunk: ResearchChunk): Promise<void> | void;
  listResearchDocuments(filter?: {
    approvedOnly?: boolean;
    accessLevel?: AccessLevel;
    documentType?: DocumentType;
  }): Promise<ResearchDocument[]> | ResearchDocument[];
  getResearchDocumentById(id: string): Promise<ResearchDocument | null> | ResearchDocument | null;
  getResearchDocumentChunks(documentId: string): Promise<ResearchChunk[]> | ResearchChunk[];
  searchResearchChunks(
    queryTerms: string[],
    options?: { approvedOnly?: boolean; accessLevel?: AccessLevel; limit?: number }
  ): Promise<ResearchChunkSearchResult[]> | ResearchChunkSearchResult[];
  getResearchCorpusStats(): Promise<ResearchCorpusStats> | ResearchCorpusStats;
  logResearchInquiry(inquiry: ResearchInquiryRecord): Promise<void> | void;

  // --- Asynchronous 3D Imaging Processing Jobs ---
  createImagingJob(job: ImagingJobRecord): Promise<ImagingJobRecord> | ImagingJobRecord;
  getImagingJob(caseId: string, jobId: string): Promise<ImagingJobRecord | null> | ImagingJobRecord | null;
  findImagingJobByIdempotencyKey(caseId: string, idempotencyKey: string): Promise<ImagingJobRecord | null> | ImagingJobRecord | null;
  listImagingJobsForCase(caseId: string): Promise<ImagingJobRecord[]> | ImagingJobRecord[];
  claimNextImagingJob(input: ClaimImagingJobInput): Promise<ImagingJobRecord | null> | ImagingJobRecord | null;
  updateImagingJob(caseId: string, jobId: string, patch: Partial<ImagingJobRecord>): Promise<ImagingJobRecord> | ImagingJobRecord;

  /**
   * Closes database connections or pools cleanly
   */
  close(): Promise<void> | void;
}


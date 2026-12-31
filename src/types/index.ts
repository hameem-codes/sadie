export type AnalysisStatus = 'completed' | 'processing' | 'failed' | 'draft';

export interface ApiResponse<T> {
  data: T | null;
  error?: string | null;
  loading?: boolean;
  status?: number | 'idle' | 'loading' | 'success' | 'error';
  message?: string;
}

export type ProcedureType = 
  | 'Le Fort I Osteotomy'
  | 'BSSO (Bilateral Sagittal Split)'
  | 'Bimaxillary Osteotomy'
  | 'Genioplasty'
  | 'ZMC Fracture Repair'
  | 'Mandibular Reconstruction (Fibula)'
  | 'Distraction Osteogenesis'
  | 'TMJ Alloplastic Replacement'
  | 'SARPE (Palatal Expansion)';

export type SurgicalStage = 
  | 'Pre-Operative Planning'
  | 'Immediate Post-Op (24-48h)'
  | 'Early Follow-up (6 Weeks)'
  | 'Intermediate (6 Months)'
  | 'Final Review (12 Months)';

export interface MeasurementItem {
  id: string;
  name: string;
  landmark: string;
  preOp: number;
  postOp: number;
  change: number;
  unit: 'mm' | '°' | 'cm³' | '%';
  expectedRange: [number, number];
  status: 'within-norm' | 'marginal' | 'out-of-range';
  category: 'Skeletal' | 'Dental' | 'Soft Tissue' | 'Airway';
  notes?: string;
}

export interface DomainScore {
  domain: string;
  score: number; // 0-100
  maxScore: number;
  weight: number; // percentage
  status: 'optimal' | 'acceptable' | 'deviated';
  summary: string;
}

export interface FindingEvidence {
  id: string;
  findingTitle: string;
  findingDescription: string;
  rubricCode: string;
  rubricRule: string;
  radiographicSource: string;
  confidence: number;
  impact: 'positive' | 'neutral' | 'negative';
}

export interface CaseFile {
  id: string;
  name: string;
  type: 'CT 3D' | 'CBCT' | 'Cephalometric X-ray' | 'Panoramic' | 'Intraoral Scan' | 'Clinical Photo' | string;
  size: string;
  sizeBytes?: number;
  uploadDate: string;
  url: string;
  viewType: '3d' | 'axial' | 'coronal' | 'sagittal' | 'xray' | string;
  isKeyImaging?: boolean;
  sha256Hash?: string;
  checksumVerificationStatus?: 'unverified' | 'client_declared' | 'verified_server' | string;
  uploaderId?: string;
  storageProvider?: 'local' | 'supabase' | string;
  status?: string;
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
  planTier: string;
}

export interface SignedUrlResponse {
  url: string;
  signedUrl?: string;
  token: string;
  expiresAt: string;
  expiresInSeconds: number;
}

export interface CaseItem {
  id: string;
  caseNumber: string;
  patientName: string;
  patientId: string; // MRN
  age: number;
  gender: 'Female' | 'Male' | 'Other';
  procedure: ProcedureType;
  stage: SurgicalStage;
  status: AnalysisStatus;
  lastUpdated: string;
  surgeryDate: string;
  primarySurgeon: string;
  primarySurgeonId?: string;
  evaluator: string;
  ownerId: string;
  isShared: boolean;
  sharedWithIds?: string[];
  editableByIds?: string[];
  score?: number;
  confidenceInterval?: [number, number];
  needsAttention?: boolean;
  attentionReason?: string;
  notes?: string;
  domainScores: DomainScore[];
  measurements: MeasurementItem[];
  evidence: FindingEvidence[];
  files: CaseFile[];
}

export type UserRole =
  | 'Chief Surgeon'
  | 'Attending Surgeon'
  | 'Fellow'
  | 'Senior Resident'
  | 'Junior Resident'
  | 'Resident'
  | 'Radiologist'
  | 'Oral Radiologist'
  | 'Clinical Research Coordinator'
  | 'Data Administrator'
  | 'Administrator';

export interface UserItem {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  status: 'Active' | 'Invited' | 'Suspended';
  department: string;
  casesCount: number;
  lastActive: string;
  avatarUrl?: string;
}

export interface KnowledgeDocument {
  id: string;
  title: string;
  category: 'Clinical Rubrics' | 'Cephalometrics' | 'Imaging Protocols' | 'Surgical Guides' | 'Quality Standards';
  version: string;
  lastUpdated: string;
  pages: number;
  author: string;
  summary: string;
  downloadUrl?: string;
  contentMarkdown?: string;
}

export interface RubricCriterion {
  id: string;
  code: string;
  title: string;
  domain: string;
  weight: number;
  targetRange: string;
  toleranceMm: number;
  description: string;
  updatedInVersion: string;
}

export interface RubricVersion {
  version: string;
  releaseDate: string;
  status: 'active' | 'archived';
  changelog: string[];
  reviewedBy: string;
}

export interface ThinkingTrace {
  duration?: string;
  searched: { label: string; icon?: string; badgeClass?: string }[];
  steps: string[];
  isFinished: boolean;
}

export interface ClinicalDossier {
  primarySources: {
    badge: string;
    category: string;
    title: string;
    subtitle: string;
  }[];
  title: string;
  scopedCaseName: string;
  scopedCaseId: string;
  findings: {
    text: string;
    badge: string;
  }[];
  contextNote: string;
  recommendation: string;
}

export type CopilotIntent =
  | 'conversational'
  | 'general_question'
  | 'research_query'
  | 'case_review'
  | 'guardrail';

export interface CopilotMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  intent?: CopilotIntent;
  userName?: string;
  userRole?: string;
  caseContextId?: string;
  thinkingTrace?: ThinkingTrace;
  clinicalDossier?: ClinicalDossier;
  sources?: { title: string; ref: string; confidence?: number }[];
  measurements?: { landmark: string; value: string; assessment: string }[];
  nestedCard?: {
    title: string;
    badge: string;
    stat1: string;
    stat2: string;
    stat3: string;
    summary: string;
  };
  suggestions?: string[];
}

export interface CopilotConversation {
  id: string;
  title: string;
  caseId?: string;
  caseName?: string;
  createdAt: string;
  updatedAt: string;
  messages: CopilotMessage[];
}

export interface InsightScoreKpi {
  overallAvg: number;
  totalEvaluated: number;
  passRate: number;
  avgConfidence: number;
}

// =========================================================================
// Raw Clinical & Postoperative Record Types (Phase 3: OP-15 to OP-21)
// =========================================================================

export type EpistemicState =
  | 'observed'
  | 'missing'
  | 'not_assessed'
  | 'not_applicable'
  | 'uncertain'
  | 'conflicting';

export type RadiologySource =
  | 'CBCT'
  | 'CT 3D'
  | 'Cephalogram'
  | 'Panoramic'
  | 'Intraoral Scan'
  | 'MRI'
  | 'Standard X-ray';

export type RadiologyMethod =
  | 'manual_caliper'
  | '3d_multiplanar_reconstruction'
  | 'volumetric_segmentation'
  | 'visual_inspection';

export type VerificationStatus =
  | 'pending_review'
  | 'verified'
  | 'refuted'
  | 'amended';

export interface ClinicalExaminationFinding {
  item: string;
  description: string;
  observedValue?: string | number;
  unit?: string;
  epistemicState?: EpistemicState;
}

export interface ClinicalExaminationRecord {
  id: string;
  caseId: string;
  examinerId: string;
  examinerName?: string;
  examinerRole?: string;
  examDate: string;
  clinicalStage: string;
  domain: string;
  notes?: string;
  epistemicState: EpistemicState;
  stateReason?: string;
  findings: ClinicalExaminationFinding[];
  createdAt: string;
}

export interface QuestionnaireItemResponse {
  itemCode: string;
  question: string;
  rawValue?: string | number | boolean;
  responseLabel?: string;
  epistemicState: EpistemicState;
  notes?: string;
}

export interface PatientQuestionnaireRecord {
  id: string;
  caseId: string;
  instrumentName: string;
  instrumentVersion: string;
  respondentType: 'patient' | 'proxy' | 'parent';
  completionDate: string;
  responses: QuestionnaireItemResponse[];
  epistemicState: EpistemicState;
  recordedBy: string;
  createdAt: string;
}

export interface RadiologicalObservationRecord {
  id: string;
  caseId: string;
  anatomicalRegion: string;
  observationText: string;
  observationSource: RadiologySource;
  observationMethod: RadiologyMethod;
  imagingFileId?: string;
  measurementValue?: number;
  measurementUnit?: string;
  referenceRange?: [number, number];
  epistemicState: EpistemicState;
  epistemicNotes?: string;
  recordedBy: string;
  reviewerId?: string;
  reviewerRole?: string;
  reviewTimestamp?: string;
  verificationStatus: VerificationStatus;
  createdAt: string;
  updatedAt: string;
}

export type ImagingJobType = 'inspect_ct_volume' | 'export_bone_surface' | 'surface_mirror_distance';
export type ImagingJobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
export type ImagingScanEpoch = 'pre_op' | 'post_op' | 'baseline' | 'followup';
export type ImagingHumanReviewStatus =
  | 'AUTOMATED_EXTRACTION_UNCONFIRMED'
  | 'VERIFIED_BY_RADIOLOGY_TECHNOLOGIST'
  | 'VERIFIED_BY_ATTENDING_RADIOLOGIST'
  | 'VERIFIED_BY_OPERATING_SURGEON';

export interface ImagingEvidenceMeasurement {
  measurement_id: string;
  construct: string;
  anatomical_subsite: string;
  measurement_category: string;
  numerical_value: number | null;
  unit: string;
  method: string;
  reference_frame: string;
  quality_flag: string;
  supporting_evidence_id: string;
  uncertainty_margin?: {
    confidence_interval_95?: [number, number];
    std_error?: number;
  };
}

export interface ImagingEvidenceContract {
  contract_version: string;
  pseudonymous_case_id: string;
  imaging_modality?: string;
  anatomical_regions_imaged?: string[];
  study_metadata?: {
    scan_epoch?: string;
    series_instance_hash?: string;
    source_reference_id?: string;
  };
  technical_parameters?: {
    slice_thickness_mm?: number;
    reconstruction_kernel?: string;
    gantry_tilt_degrees?: number;
    voxel_size_xyz_mm?: number[];
  };
  image_quality_audit?: {
    dimensions_xyz?: number[];
    voxel_spacing_xyz_mm?: number[];
    scalar_range_hu?: number[];
    slice_thickness_mm?: number;
    is_fine_slice_compliant?: boolean;
    metal_hardware_artifact_severity?: string;
    patient_motion_artifact_present?: boolean;
    field_of_view_adequacy?: string;
    usable_for_3d_mirroring?: boolean;
    unusable_reason_codes?: string[];
  };
  measurements?: ImagingEvidenceMeasurement[];
  provenance?: {
    software_pipeline_name?: string;
    pipeline_version?: string;
    model_identifier?: string | null;
    execution_timestamp?: string;
  };
  human_review_status?: ImagingHumanReviewStatus | string;
  limitations_and_uncertainty?: string[];
  // Inspect / export-surface subset fields
  execution_status?: string;
  mesh_statistics?: {
    number_of_vertices?: number;
    number_of_triangles?: number;
  };
}

export interface ImagingJob {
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
  resultContract?: ImagingEvidenceContract | null;
  humanReviewStatus: ImagingHumanReviewStatus;
  workerPipelineVersion?: string;
  attemptCount: number;
  maxAttempts: number;
  idempotencyKey?: string;
  resultPersistedAt?: string;
  errorCode?: string;
  errorMessage?: string;
  requestedBy: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
}


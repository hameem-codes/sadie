/**
 * ADRAB / SADIE Backend — Raw Clinical & Postoperative Record Types
 *
 * Defines domain models, epistemic states, radiological observation provenance,
 * and questionnaire responses.
 *
 * Invariant: These are raw observational and patient-reported records only.
 * No scoring, grading, or predictive classifications.
 */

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
  findings: Array<{
    item: string;
    description: string;
    observedValue?: string | number;
    unit?: string;
    epistemicState?: EpistemicState;
  }>;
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


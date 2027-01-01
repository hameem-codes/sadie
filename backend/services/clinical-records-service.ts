/**
 * ADRAB / SADIE Backend — Raw Clinical Records Service
 *
 * Implements attributable, auditable, validated, and access-controlled persistence
 * for clinician examinations, patient questionnaires (PROMs), and raw radiological
 * observations with epistemic state handling.
 *
 * Safety Invariants:
 * - Raw records ONLY.
 * - No rubric scores, healing grades, healing determinations, recommendations,
 *   or prediction models.
 */

import crypto from 'node:crypto';
import {
  EpistemicState,
  RadiologySource,
  RadiologyMethod,
  VerificationStatus,
  ClinicalExaminationRecord,
  PatientQuestionnaireRecord,
  RadiologicalObservationRecord,
  QuestionnaireItemResponse,
} from '../types/clinical-records.js';
import {
  AuthUser,
  BadRequestError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
} from '../types/api.js';
import { IDatabaseAdapter } from '../types/database.js';
import { getDatabaseAdapter } from '../db/index.js';
import { CasesService, getCasesService } from './cases-service.js';

export const VALID_EPISTEMIC_STATES: EpistemicState[] = [
  'observed',
  'missing',
  'not_assessed',
  'not_applicable',
  'uncertain',
  'conflicting',
];

export const VALID_RADIOLOGY_SOURCES: RadiologySource[] = [
  'CBCT',
  'CT 3D',
  'Cephalogram',
  'Panoramic',
  'Intraoral Scan',
  'MRI',
  'Standard X-ray',
];

export const VALID_RADIOLOGY_METHODS: RadiologyMethod[] = [
  'manual_caliper',
  '3d_multiplanar_reconstruction',
  'volumetric_segmentation',
  'visual_inspection',
];

export const VERIFYING_PROFESSIONAL_ROLES = [
  'Radiologist',
  'Chief Surgeon',
  'Attending Surgeon',
];

export class ClinicalRecordsService {
  private db: IDatabaseAdapter;
  private casesService: CasesService;

  constructor(db?: IDatabaseAdapter, casesService?: CasesService) {
    this.db = db || getDatabaseAdapter();
    this.casesService = casesService || getCasesService(this.db);
  }

  /**
   * Asserts that input does NOT contain prohibited scoring, grading, or prediction fields
   */
  private assertRawRecordsOnly(data: Record<string, unknown>): void {
    const prohibitedFields = [
      'score',
      'grade',
      'healingGrade',
      'healingClassification',
      'fullyHealed',
      'prediction',
      'recommendation',
      'treatmentRecommendation',
    ];

    for (const field of prohibitedFields) {
      if (field in data && data[field] !== undefined) {
        throw new BadRequestError(
          `SAFETY INVARIANT VIOLATION: Raw clinical records must not contain scores, healing grades, or model predictions (prohibited field "${field}").`
        );
      }
    }
  }

  /**
   * Validates epistemic state
   */
  private validateEpistemicState(state: string): EpistemicState {
    if (!VALID_EPISTEMIC_STATES.includes(state as EpistemicState)) {
      throw new BadRequestError(
        `Invalid epistemic state "${state}". Allowed states: [${VALID_EPISTEMIC_STATES.join(', ')}].`
      );
    }
    return state as EpistemicState;
  }

  // =========================================================================
  // 1. Clinician-Entered Examination Notes
  // =========================================================================

  public async recordExamination(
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
    user: AuthUser
  ): Promise<ClinicalExaminationRecord> {
    if (!user || !user.id) {
      throw new UnauthorizedError('Authentication required to record examination notes.');
    }

    this.assertRawRecordsOnly(input as Record<string, unknown>);

    const caseItem = await this.casesService.getCaseById(caseId, user);
    if (!this.casesService.canUpdateCase(caseItem, user)) {
      throw new ForbiddenError(
        `Access denied. Role "${user.role}" is not authorized to add examination notes to case "${caseId}".`
      );
    }

    if (!input.domain || typeof input.domain !== 'string' || input.domain.trim().length === 0) {
      throw new BadRequestError('Examination "domain" is mandatory.');
    }

    if (!input.clinicalStage || typeof input.clinicalStage !== 'string') {
      throw new BadRequestError('Examination "clinicalStage" is mandatory.');
    }

    const epistemicState = this.validateEpistemicState(input.epistemicState || 'observed');

    const id = this.db.driver === 'postgres'
      ? crypto.randomUUID()
      : `exam-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;
    const nowIso = new Date().toISOString();

    const record: ClinicalExaminationRecord = {
      id,
      caseId,
      examinerId: user.id,
      examinerName: user.name,
      examinerRole: user.role,
      examDate: input.examDate || nowIso.split('T')[0],
      clinicalStage: input.clinicalStage,
      domain: input.domain.trim(),
      notes: input.notes,
      epistemicState,
      stateReason: input.stateReason,
      findings: input.findings || [],
      createdAt: nowIso,
    };

    await this.db.insertExamination(record);
    return record;
  }

  public async listExaminations(caseId: string, user: AuthUser): Promise<ClinicalExaminationRecord[]> {
    const caseItem = await this.casesService.getCaseById(caseId, user);
    if (!this.casesService.canViewCase(caseItem, user)) {
      throw new ForbiddenError(`Access denied to case "${caseId}".`);
    }
    return await this.db.listExaminationsForCase(caseId);
  }

  // =========================================================================
  // 2. Patient-Reported Questionnaire Responses (PROMs)
  // =========================================================================

  public async recordQuestionnaire(
    caseId: string,
    input: {
      instrumentName: string;
      instrumentVersion?: string;
      respondentType?: 'patient' | 'proxy' | 'parent';
      completionDate?: string;
      responses: QuestionnaireItemResponse[];
      epistemicState?: EpistemicState;
    },
    user: AuthUser
  ): Promise<PatientQuestionnaireRecord> {
    if (!user || !user.id) {
      throw new UnauthorizedError('Authentication required to record questionnaire responses.');
    }

    this.assertRawRecordsOnly(input as Record<string, unknown>);

    const caseItem = await this.casesService.getCaseById(caseId, user);
    if (!this.casesService.canViewCase(caseItem, user)) {
      throw new ForbiddenError(`Access denied to case "${caseId}".`);
    }

    if (!input.instrumentName || typeof input.instrumentName !== 'string' || input.instrumentName.trim().length === 0) {
      throw new BadRequestError('Questionnaire "instrumentName" is mandatory.');
    }

    if (!Array.isArray(input.responses)) {
      throw new BadRequestError('Questionnaire "responses" must be an array.');
    }

    // Validate each response item's epistemic state
    for (const item of input.responses) {
      if (!item.itemCode || typeof item.itemCode !== 'string') {
        throw new BadRequestError('Each questionnaire item must contain an "itemCode".');
      }
      item.epistemicState = this.validateEpistemicState(item.epistemicState || 'observed');
    }

    const epistemicState = this.validateEpistemicState(input.epistemicState || 'observed');
    const id = this.db.driver === 'postgres'
      ? crypto.randomUUID()
      : `prom-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;
    const nowIso = new Date().toISOString();

    const record: PatientQuestionnaireRecord = {
      id,
      caseId,
      instrumentName: input.instrumentName.trim(),
      instrumentVersion: input.instrumentVersion || '1.0',
      respondentType: input.respondentType || 'patient',
      completionDate: input.completionDate || nowIso.split('T')[0],
      responses: input.responses,
      epistemicState,
      recordedBy: user.id,
      createdAt: nowIso,
    };

    await this.db.insertQuestionnaire(record);
    return record;
  }

  public async listQuestionnaires(caseId: string, user: AuthUser): Promise<PatientQuestionnaireRecord[]> {
    const caseItem = await this.casesService.getCaseById(caseId, user);
    if (!this.casesService.canViewCase(caseItem, user)) {
      throw new ForbiddenError(`Access denied to case "${caseId}".`);
    }
    return await this.db.listQuestionnairesForCase(caseId);
  }

  // =========================================================================
  // 3. Raw Radiological Observations
  // =========================================================================

  public async recordRadiologicalObservation(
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
    user: AuthUser
  ): Promise<RadiologicalObservationRecord> {
    if (!user || !user.id) {
      throw new UnauthorizedError('Authentication required to record radiological observations.');
    }

    this.assertRawRecordsOnly(input as Record<string, unknown>);

    const caseItem = await this.casesService.getCaseById(caseId, user);
    if (!this.casesService.canViewCase(caseItem, user)) {
      throw new ForbiddenError(`Access denied to case "${caseId}".`);
    }

    if (!input.anatomicalRegion || typeof input.anatomicalRegion !== 'string') {
      throw new BadRequestError('Field "anatomicalRegion" is mandatory.');
    }

    if (!input.observationText || typeof input.observationText !== 'string') {
      throw new BadRequestError('Field "observationText" is mandatory.');
    }

    if (!VALID_RADIOLOGY_SOURCES.includes(input.observationSource)) {
      throw new BadRequestError(
        `Invalid observationSource "${input.observationSource}". Allowed: [${VALID_RADIOLOGY_SOURCES.join(', ')}].`
      );
    }

    if (!VALID_RADIOLOGY_METHODS.includes(input.observationMethod)) {
      throw new BadRequestError(
        `Invalid observationMethod "${input.observationMethod}". Allowed: [${VALID_RADIOLOGY_METHODS.join(', ')}].`
      );
    }

    if (input.measurementValue !== undefined && typeof input.measurementValue !== 'number') {
      throw new BadRequestError('Field "measurementValue" must be numeric.');
    }

    const epistemicState = this.validateEpistemicState(input.epistemicState || 'observed');
    const id = this.db.driver === 'postgres'
      ? crypto.randomUUID()
      : `rad-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;
    const nowIso = new Date().toISOString();

    const record: RadiologicalObservationRecord = {
      id,
      caseId,
      anatomicalRegion: input.anatomicalRegion.trim(),
      observationText: input.observationText.trim(),
      observationSource: input.observationSource,
      observationMethod: input.observationMethod,
      imagingFileId: input.imagingFileId,
      measurementValue: input.measurementValue,
      measurementUnit: input.measurementUnit,
      referenceRange: input.referenceRange,
      epistemicState,
      epistemicNotes: input.epistemicNotes,
      recordedBy: user.id,
      verificationStatus: 'pending_review',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await this.db.insertRadiologicalObservation(record);
    return record;
  }

  public async listRadiologicalObservations(caseId: string, user: AuthUser): Promise<RadiologicalObservationRecord[]> {
    const caseItem = await this.casesService.getCaseById(caseId, user);
    if (!this.casesService.canViewCase(caseItem, user)) {
      throw new ForbiddenError(`Access denied to case "${caseId}".`);
    }
    return await this.db.listRadiologicalObservationsForCase(caseId);
  }

  /**
   * Verifies, refutes, or amends a radiological observation by an authorized professional
   */
  public async verifyRadiologicalObservation(
    caseId: string,
    observationId: string,
    status: VerificationStatus,
    amendedText: string | undefined,
    user: AuthUser
  ): Promise<RadiologicalObservationRecord> {
    if (!user || !user.id) {
      throw new UnauthorizedError('Authentication required to verify radiological observations.');
    }

    // Enforce case-level access control before verifying observations
    const caseItem = await this.casesService.getCaseById(caseId, user);
    if (!this.casesService.canViewCase(caseItem, user)) {
      throw new ForbiddenError(`Access denied to case "${caseId}".`);
    }

    // Role check: Only authorized professionals may verify radiological observations
    if (!VERIFYING_PROFESSIONAL_ROLES.includes(user.role)) {
      throw new ForbiddenError(
        `Role "${user.role}" is not authorized to verify radiological observations. Required: [${VERIFYING_PROFESSIONAL_ROLES.join(', ')}].`
      );
    }

    const validStatuses: VerificationStatus[] = ['verified', 'refuted', 'amended', 'pending_review'];
    if (!validStatuses.includes(status)) {
      throw new BadRequestError(`Invalid verificationStatus "${status}". Allowed: [${validStatuses.join(', ')}].`);
    }

    const existing = await this.db.getRadiologicalObservation(caseId, observationId);
    if (!existing) {
      throw new NotFoundError(`Radiological observation "${observationId}" not found for case "${caseId}".`);
    }

    return await this.db.updateRadiologicalVerification(
      caseId,
      observationId,
      user.id,
      user.role,
      status,
      amendedText
    );
  }
}

// Singleton instance
let defaultClinicalRecordsService: ClinicalRecordsService | null = null;

export function getClinicalRecordsService(db?: IDatabaseAdapter, casesService?: CasesService): ClinicalRecordsService {
  if (!defaultClinicalRecordsService || db) {
    defaultClinicalRecordsService = new ClinicalRecordsService(db, casesService);
  }
  return defaultClinicalRecordsService;
}


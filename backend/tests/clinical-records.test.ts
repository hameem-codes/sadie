import test from 'node:test';
import assert from 'node:assert';
import { CasesDatabase } from '../db/cases-db.js';
import { CasesService } from '../services/cases-service.js';
import { ClinicalRecordsService } from '../services/clinical-records-service.js';
import {
  AuthUser,
  BadRequestError,
  ForbiddenError,
} from '../types/api.js';

const chiefSurgeon: AuthUser = {
  id: 'usr-1',
  email: 'chief@hospital.org',
  name: 'Dr. Evelyn Vance',
  role: 'Chief Surgeon',
  department: 'Oral & Maxillofacial Surgery',
  isActive: true,
};

const attendingSurgeon: AuthUser = {
  id: 'usr-2',
  email: 'attending@hospital.org',
  name: 'Dr. Marcus Sterling',
  role: 'Attending Surgeon',
  department: 'Craniofacial Reconstruction',
  isActive: true,
};

const oralRadiologist: AuthUser = {
  id: 'usr-3',
  email: 'radiologist@hospital.org',
  name: 'Dr. Soraya Chen',
  role: 'Radiologist',
  department: 'Diagnostic Radiology',
  isActive: true,
};

const residentUser: AuthUser = {
  id: 'usr-5',
  email: 'resident@hospital.org',
  name: 'Dr. Claire Beauchamp',
  role: 'Junior Resident',
  department: 'Maxillofacial Surgery PGY-3',
  isActive: true,
};

test('Clinician Examinations: Persists attributable examination notes and epistemic states', async () => {
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);
  const recordsService = new ClinicalRecordsService(db, casesService);

  const testCase = await casesService.createCase(
    { patientName: 'Exam Test Patient', procedure: 'Bimaxillary Osteotomy' },
    attendingSurgeon
  );

  // 1. Record observed clinical examination
  const exam = await recordsService.recordExamination(
    testCase.id,
    {
      clinicalStage: 'Early Follow-up (6 Weeks)',
      domain: 'occlusion',
      notes: 'Maxillary arch seated firmly; bilateral canine guidance observed.',
      epistemicState: 'observed',
      findings: [
        { item: 'Overjet', description: 'Overjet measured via manual caliper', observedValue: 2.2, unit: 'mm' },
        { item: 'Overbite', description: 'Normal vertical overlap', observedValue: 1.8, unit: 'mm' },
      ],
    },
    attendingSurgeon
  );

  assert.ok(exam.id.startsWith('exam-'));
  assert.strictEqual(exam.examinerId, attendingSurgeon.id);
  assert.strictEqual(exam.examinerName, 'Dr. Marcus Sterling');
  assert.strictEqual(exam.domain, 'occlusion');
  assert.strictEqual(exam.epistemicState, 'observed');
  assert.strictEqual(exam.findings.length, 2);

  // 2. Record examination with missing/not_assessed state
  const unassessedExam = await recordsService.recordExamination(
    testCase.id,
    {
      clinicalStage: 'Early Follow-up (6 Weeks)',
      domain: 'cranial_nerve_v3',
      notes: 'Sensory threshold testing omitted due to severe mucosal edema.',
      epistemicState: 'not_assessed',
      stateReason: 'Acute mucosal swelling; rescheduled for 12-week review',
    },
    attendingSurgeon
  );

  assert.strictEqual(unassessedExam.epistemicState, 'not_assessed');
  assert.ok(unassessedExam.stateReason?.includes('Acute mucosal swelling'));

  // 3. List examinations for case
  const list = await recordsService.listExaminations(testCase.id, attendingSurgeon);
  assert.strictEqual(list.length, 2);

  db.close();
});

test('Patient Questionnaires: Persists PROM responses with item-level epistemic states', async () => {
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);
  const recordsService = new ClinicalRecordsService(db, casesService);

  const testCase = await casesService.createCase(
    { patientName: 'PROM Test Patient', procedure: 'Le Fort I Osteotomy' },
    attendingSurgeon
  );

  const prom = await recordsService.recordQuestionnaire(
    testCase.id,
    {
      instrumentName: 'Mandibular_Function_Impairment_Questionnaire_MFIQ',
      instrumentVersion: '2.1',
      respondentType: 'patient',
      epistemicState: 'observed',
      responses: [
        { itemCode: 'MFIQ-01', question: 'Difficulty chewing hard food', rawValue: 3, responseLabel: 'Moderate difficulty', epistemicState: 'observed' },
        { itemCode: 'MFIQ-02', question: 'Difficulty yawning or wide opening', rawValue: 1, responseLabel: 'Slight difficulty', epistemicState: 'observed' },
        { itemCode: 'MFIQ-03', question: 'Social engagement during meals', epistemicState: 'missing', notes: 'Patient skipped question' },
      ],
    },
    attendingSurgeon
  );

  assert.ok(prom.id.startsWith('prom-'));
  assert.strictEqual(prom.instrumentName, 'Mandibular_Function_Impairment_Questionnaire_MFIQ');
  assert.strictEqual(prom.respondentType, 'patient');
  assert.strictEqual(prom.responses.length, 3);
  assert.strictEqual(prom.responses[2].epistemicState, 'missing');

  const list = await recordsService.listQuestionnaires(testCase.id, attendingSurgeon);
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].responses[0].itemCode, 'MFIQ-01');

  db.close();
});

test('Raw Radiological Observations: Persists provenance, measurements, and verification lifecycle', async () => {
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);
  const recordsService = new ClinicalRecordsService(db, casesService);

  const testCase = await casesService.createCase(
    { patientName: 'Radiology Test Patient', procedure: 'ZMC Fracture Repair', isShared: true },
    attendingSurgeon
  );

  // 1. Clinician enters raw radiological observation
  const observation = await recordsService.recordRadiologicalObservation(
    testCase.id,
    {
      anatomicalRegion: 'left_zygomaticofrontal_suture',
      observationText: 'Post-fixation cortical continuity inspected across suture alignment.',
      observationSource: 'CBCT',
      observationMethod: '3d_multiplanar_reconstruction',
      imagingFileId: 'file-synthetic-cbct-001',
      measurementValue: 0.35,
      measurementUnit: 'mm',
      referenceRange: [0.0, 1.0],
      epistemicState: 'observed',
    },
    attendingSurgeon
  );

  assert.ok(observation.id.startsWith('rad-'));
  assert.strictEqual(observation.anatomicalRegion, 'left_zygomaticofrontal_suture');
  assert.strictEqual(observation.observationSource, 'CBCT');
  assert.strictEqual(observation.observationMethod, '3d_multiplanar_reconstruction');
  assert.strictEqual(observation.measurementValue, 0.35);
  assert.strictEqual(observation.measurementUnit, 'mm');
  assert.strictEqual(observation.verificationStatus, 'pending_review');

  // 2. Junior Resident attempting verification is REJECTED (403 Forbidden)
  await assert.rejects(
    async () => {
      await recordsService.verifyRadiologicalObservation(
        testCase.id,
        observation.id,
        'verified',
        undefined,
        residentUser
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof ForbiddenError);
      assert.ok(err.message.includes('not authorized to verify radiological observations'));
      return true;
    }
  );

  // 3. Authorized Oral Radiologist verifies the observation
  const verified = await recordsService.verifyRadiologicalObservation(
    testCase.id,
    observation.id,
    'verified',
    undefined,
    oralRadiologist
  );

  assert.strictEqual(verified.verificationStatus, 'verified');
  assert.strictEqual(verified.reviewerId, oralRadiologist.id);
  assert.strictEqual(verified.reviewerRole, 'Radiologist');
  assert.ok(verified.reviewTimestamp);

  // 4. Attending Surgeon amends observation
  const amended = await recordsService.verifyRadiologicalObservation(
    testCase.id,
    observation.id,
    'amended',
    'Amended note: Cortical alignment confirmed within 0.35mm tolerance.',
    attendingSurgeon
  );

  assert.strictEqual(amended.verificationStatus, 'amended');
  assert.ok(amended.observationText.includes('tolerance'));

  db.close();
});

test('Epistemic States: Supports uncertain and conflicting radiological states', async () => {
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);
  const recordsService = new ClinicalRecordsService(db, casesService);

  const testCase = await casesService.createCase(
    { patientName: 'Epistemic Test Patient', procedure: 'TMJ Alloplastic Replacement' },
    chiefSurgeon
  );

  // Conflicting observation between imaging slice artifacts and physical opening
  const conflictingObs = await recordsService.recordRadiologicalObservation(
    testCase.id,
    {
      anatomicalRegion: 'right_condylar_fossa',
      observationText: 'Prosthetic condyle seating demonstrates streak artifact near posterior rim.',
      observationSource: 'CT 3D',
      observationMethod: 'visual_inspection',
      epistemicState: 'conflicting',
      epistemicNotes: 'Axial CT slice streak artifact conflicts with coronal projection alignment.',
    },
    chiefSurgeon
  );

  assert.strictEqual(conflictingObs.epistemicState, 'conflicting');
  assert.ok(conflictingObs.epistemicNotes?.includes('streak artifact'));

  // Uncertain observation
  const uncertainObs = await recordsService.recordRadiologicalObservation(
    testCase.id,
    {
      anatomicalRegion: 'fossa_component_screws',
      observationText: 'Superior screw head visibility borderline on panoramic projection.',
      observationSource: 'Panoramic',
      observationMethod: 'visual_inspection',
      epistemicState: 'uncertain',
      epistemicNotes: 'Superimposed petrous temporal bone precludes definitive seating assessment.',
    },
    chiefSurgeon
  );

  assert.strictEqual(uncertainObs.epistemicState, 'uncertain');

  db.close();
});

test('Safety Invariants: Strictly rejects clinical scoring, healing grades, and predictions', async () => {
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);
  const recordsService = new ClinicalRecordsService(db, casesService);

  const testCase = await casesService.createCase(
    { patientName: 'Safety Case', procedure: 'Genioplasty' },
    attendingSurgeon
  );

  // Attempting to inject rubric score throws BadRequestError
  await assert.rejects(
    async () => {
      await recordsService.recordExamination(
        testCase.id,
        {
          clinicalStage: 'Early Follow-up',
          domain: 'cranial_nerve_v3',
          // @ts-expect-error Testing safety guard
          score: 88.5,
        },
        attendingSurgeon
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof BadRequestError);
      assert.ok(err.message.includes('SAFETY INVARIANT VIOLATION'));
      return true;
    }
  );

  // Attempting to inject healing grade throws BadRequestError
  await assert.rejects(
    async () => {
      await recordsService.recordRadiologicalObservation(
        testCase.id,
        {
          anatomicalRegion: 'mandibular_symphysis',
          observationText: 'Osteotomy alignment',
          observationSource: 'CBCT',
          observationMethod: 'manual_caliper',
          // @ts-expect-error Testing safety guard
          healingGrade: 'Grade IV Complete Healing',
        },
        attendingSurgeon
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof BadRequestError);
      assert.ok(err.message.includes('SAFETY INVARIANT VIOLATION'));
      return true;
    }
  );

  // Attempting to inject model prediction throws BadRequestError
  await assert.rejects(
    async () => {
      await recordsService.recordQuestionnaire(
        testCase.id,
        {
          instrumentName: 'Pain_Survey',
          responses: [{ itemCode: 'P1', question: 'Pain', rawValue: 2, epistemicState: 'observed' }],
          // @ts-expect-error Testing safety guard
          prediction: 'Likely chronic relapse',
        },
        attendingSurgeon
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof BadRequestError);
      assert.ok(err.message.includes('SAFETY INVARIANT VIOLATION'));
      return true;
    }
  );

  db.close();
});

test('Clinical Records Authorization: Enforces private case isolation on examinations and observations', async () => {
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);
  const recordsService = new ClinicalRecordsService(db, casesService);

  // Attending Surgeon creates a private case
  const privateCase = await casesService.createCase(
    { patientName: 'Isolated Private Patient', procedure: 'ZMC Fracture Repair', isShared: false },
    attendingSurgeon
  );

  // Resident user (not owner, not shared) attempts to record an examination -> ForbiddenError
  await assert.rejects(
    async () => {
      await recordsService.recordExamination(
        privateCase.id,
        {
          clinicalStage: 'Pre-Operative Planning',
          domain: 'soft_tissue',
          notes: 'Unauthorized resident attempt',
        },
        residentUser
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof ForbiddenError);
      return true;
    }
  );

  // Resident attempts to list radiological observations for the private case -> ForbiddenError
  await assert.rejects(
    async () => {
      await recordsService.listRadiologicalObservations(privateCase.id, residentUser);
    },
    (err: unknown) => {
      assert.ok(err instanceof ForbiddenError);
      return true;
    }
  );

  // Attending Surgeon (owner) records successfully
  const validExam = await recordsService.recordExamination(
    privateCase.id,
    {
      clinicalStage: 'Pre-Operative Planning',
      domain: 'soft_tissue',
      notes: 'Authorized owner documentation',
    },
    attendingSurgeon
  );
  assert.strictEqual(validExam.examinerId, attendingSurgeon.id);

  db.close();
});



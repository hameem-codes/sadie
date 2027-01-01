import test from 'node:test';
import assert from 'node:assert';
import { PostgresDatabaseAdapter } from '../db/postgres-adapter.js';
import { getDatabaseAdapter, resetDatabaseAdapter, resolveDatabaseDriver } from '../db/index.js';
import { resetCachedEnv } from '../config/env.js';
import {
  AppError,
  ConflictError,
  NotFoundError,
} from '../types/api.js';
import type { SupabaseClient } from '@supabase/supabase-js';

// Helper to create a programmable mock Supabase client
function createMockSupabase(tableHandlers: Record<string, (method: string, args: any[]) => any>) {
  const queryBuilder = (tableName: string) => {
    let currentMethod = 'select';
    const methodCalls: { method: string; args: any[] }[] = [];
    const chain: any = {
      select: (...args: any[]) => { currentMethod = 'select'; methodCalls.push({ method: 'select', args }); return chain; },
      insert: (...args: any[]) => { currentMethod = 'insert'; methodCalls.push({ method: 'insert', args }); return chain; },
      update: (...args: any[]) => { currentMethod = 'update'; methodCalls.push({ method: 'update', args }); return chain; },
      delete: (...args: any[]) => { currentMethod = 'delete'; methodCalls.push({ method: 'delete', args }); return chain; },
      eq: (...args: any[]) => { methodCalls.push({ method: 'eq', args }); return chain; },
      or: (...args: any[]) => { methodCalls.push({ method: 'or', args }); return chain; },
      order: (...args: any[]) => { methodCalls.push({ method: 'order', args }); return chain; },
      limit: (...args: any[]) => { methodCalls.push({ method: 'limit', args }); return chain; },
      maybeSingle: async () => {
        methodCalls.push({ method: 'maybeSingle', args: [] });
        const handler = tableHandlers[tableName] || tableHandlers['*'];
        if (handler) {
          const res = handler(currentMethod, methodCalls);
          return res;
        }
        return { data: null, error: null };
      },
      single: async () => {
        methodCalls.push({ method: 'single', args: [] });
        const handler = tableHandlers[tableName] || tableHandlers['*'];
        if (handler) {
          const res = handler(currentMethod, methodCalls);
          return res;
        }
        return { data: null, error: null };
      },
      then: (resolve: any, reject: any) => {
        const handler = tableHandlers[tableName] || tableHandlers['*'];
        let result = { data: [], error: null, count: 0 };
        if (handler) {
          result = handler(currentMethod, methodCalls);
        }
        return Promise.resolve(result).then(resolve, reject);
      },
    };
    return chain;
  };

  return {
    from: (table: string) => queryBuilder(table),
  } as unknown as SupabaseClient;
}

test('Postgres Adapter: Implements IDatabaseAdapter and identifies as postgres driver', () => {
  const mockClient = createMockSupabase({});
  const adapter = new PostgresDatabaseAdapter(mockClient);
  assert.strictEqual(adapter.driver, 'postgres');
  assert.strictEqual(typeof adapter.list, 'function');
  assert.strictEqual(typeof adapter.insert, 'function');
  assert.strictEqual(typeof adapter.getById, 'function');
  assert.strictEqual(typeof adapter.insertExamination, 'function');
  assert.strictEqual(typeof adapter.insertFileRecord, 'function');
});

test('Postgres Adapter: Error Mapping handles PostgreSQL error codes accurately', async () => {
  // Test 23505 -> ConflictError
  const clientUniqueViolation = createMockSupabase({
    cases: () => ({
      data: null,
      error: { code: '23505', message: 'duplicate key value violates unique constraint' },
    }),
  });
  const adapterUnique = new PostgresDatabaseAdapter(clientUniqueViolation);
  await assert.rejects(
    async () => {
      await adapterUnique.insert({ caseNumber: 'MX-2026-DUP' }, 'usr-1');
    },
    (err: any) => {
      assert.ok(err instanceof ConflictError);
      assert.strictEqual(err.statusCode, 409);
      assert.ok(err.message.includes('duplicate record detected'));
      return true;
    }
  );

  // Test 23503 -> NotFoundError (foreign key violation)
  const clientFkViolation = createMockSupabase({
    case_measurements: () => ({
      data: null,
      error: { code: '23503', message: 'foreign key constraint violation' },
    }),
  });
  const adapterFk = new PostgresDatabaseAdapter(clientFkViolation);
  await assert.rejects(
    async () => {
      await adapterFk.insert({
        caseNumber: 'MX-2026-FK',
        measurements: [{ id: 'm-1', name: 'Overjet', landmark: 'Incisor' } as any],
      }, 'usr-1');
    },
    (err: any) => {
      assert.ok(err instanceof NotFoundError);
      assert.strictEqual(err.statusCode, 404);
      return true;
    }
  );

  // Test 42P01 -> AppError with status 503 SCHEMA_ERROR
  const clientMissingTable = createMockSupabase({
    cases: () => ({
      data: null,
      error: { code: '42P01', message: 'relation "cases" does not exist' },
    }),
  });
  const adapterMissing = new PostgresDatabaseAdapter(clientMissingTable);
  await assert.rejects(
    async () => {
      await adapterMissing.init();
    },
    (err: any) => {
      assert.ok(err instanceof AppError);
      assert.strictEqual(err.statusCode, 503);
      assert.strictEqual(err.code, 'SCHEMA_ERROR');
      return true;
    }
  );
});

test('Postgres Adapter: Case CRUD operations and measurement mapping', async () => {
  const casesDb: Record<string, any> = {
    'cs-101': {
      id: 'cs-101',
      case_number: 'MX-2026-001',
      patient_name: 'John Doe',
      patient_id: 'MRN-101',
      patient_age: 28,
      patient_gender: 'Male',
      procedure: 'Bimaxillary Osteotomy',
      stage: 'Pre-Operative Planning',
      status: 'draft',
      last_updated: '2026-11-24T12:00:00Z',
      surgery_date: '2026-12-01',
      primary_surgeon: 'Dr. Jane Smith',
      evaluator: 'Dr. Evaluator',
      owner_id: 'usr-surgeon',
      is_shared: false,
      needs_attention: false,
      is_archived: false,
      is_deleted: false,
      created_at: '2026-11-24T12:00:00Z',
      updated_at: '2026-11-24T12:00:00Z',
      case_measurements: [
        {
          id: 'm-1',
          case_id: 'cs-101',
          name: 'SNA Angle',
          landmark: 'Sella-Nasion-A point',
          pre_op: 82.0,
          post_op: 82.5,
          change: 0.5,
          unit: 'degrees',
          expected_range_min: 80.0,
          expected_range_max: 84.0,
          status: 'within_normal',
          category: 'Maxillary Sagittal',
        },
      ],
      case_files: [],
    },
  };

  const auditEvents: any[] = [];

  const mockClient = createMockSupabase({
    cases: (method, calls) => {
      if (method === 'select') {
        const idCall = calls.find((c) => c.method === 'eq' && c.args[0] === 'id');
        if (idCall) {
          const found = casesDb[idCall.args[1]];
          return { data: found || null, error: null };
        }
        const numCall = calls.find((c) => c.method === 'eq' && c.args[0] === 'case_number');
        if (numCall) {
          const found = Object.values(casesDb).find((c: any) => c.case_number === numCall.args[1]);
          return { data: found || null, error: null };
        }
        return { data: Object.values(casesDb).filter((c: any) => !c.is_deleted), error: null };
      }
      if (method === 'insert') {
        const insertCall = calls.find((c) => c.method === 'insert');
        const row = insertCall.args[0];
        casesDb[row.id] = { ...row, case_measurements: [], case_files: [] };
        return { data: [row], error: null };
      }
      if (method === 'update') {
        const updateCall = calls.find((c) => c.method === 'update');
        const eqCall = calls.find((c) => c.method === 'eq' && c.args[0] === 'id');
        if (eqCall && casesDb[eqCall.args[1]]) {
          Object.assign(casesDb[eqCall.args[1]], updateCall.args[0]);
          return { data: [casesDb[eqCall.args[1]]], error: null };
        }
        return { data: [], error: null };
      }
      return { data: null, error: null };
    },
    case_measurements: (_method, calls) => {
      const insertCall = calls.find((c) => c.method === 'insert');
      if (insertCall) {
        return { data: insertCall.args[0], error: null };
      }
      return { data: [], error: null };
    },
    case_audit_logs: (_method, calls) => {
      const insertCall = calls.find((c) => c.method === 'insert');
      if (insertCall) {
        auditEvents.push(insertCall.args[0]);
        return { data: [insertCall.args[0]], error: null };
      }
      return { data: [], error: null };
    },
  });

  const adapter = new PostgresDatabaseAdapter(mockClient);

  // 1. List cases
  const cases = await adapter.list();
  assert.strictEqual(cases.length, 1);
  assert.strictEqual(cases[0].caseNumber, 'MX-2026-001');
  assert.strictEqual(cases[0].patientName, 'John Doe');
  assert.strictEqual(cases[0].measurements?.length, 1);
  assert.strictEqual(cases[0].measurements?.[0].landmark, 'Sella-Nasion-A point');

  // 2. Get by ID
  const retrieved = await adapter.getById('cs-101');
  assert.ok(retrieved);
  assert.strictEqual(retrieved?.patientId, 'MRN-101');

  // 3. Insert new case
  const created = await adapter.insert(
    {
      caseNumber: 'MX-2026-002',
      patientName: 'Jane Smith',
      patientId: 'MRN-102',
      procedure: 'Le Fort I Osteotomy',
      stage: 'Pre-Operative Planning',
    },
    'usr-chief'
  );
  assert.ok(created);
  assert.strictEqual(created.patientName, 'Jane Smith');
  assert.strictEqual(auditEvents.length, 1);
  assert.strictEqual(auditEvents[0].action, 'CREATE_CASE');

  // 4. Update case
  const updated = await adapter.update('cs-101', { stage: 'Immediate Post-Op (24-48h)' }, 'usr-chief');
  assert.strictEqual(updated.stage, 'Immediate Post-Op (24-48h)');

  // 5. Soft-delete case
  const deleted = await adapter.delete('cs-101', 'usr-chief');
  assert.strictEqual(deleted, true);
  assert.strictEqual(casesDb['cs-101'].is_deleted, true);
});

test('Postgres Adapter: File metadata persistence and retrieval', async () => {
  const filesDb: Record<string, any> = {};

  const mockClient = createMockSupabase({
    case_files: (method, calls) => {
      if (method === 'insert') {
        const row = calls.find((c) => c.method === 'insert').args[0];
        filesDb[row.id] = row;
        return { data: [row], error: null };
      }
      if (method === 'select') {
        const caseIdCall = calls.find((c) => c.method === 'eq' && c.args[0] === 'case_id');
        const fileIdCall = calls.find((c) => c.method === 'eq' && c.args[0] === 'id');
        if (fileIdCall) {
          const found = filesDb[fileIdCall.args[1]];
          return { data: found || null, error: null };
        }
        if (caseIdCall) {
          const matching = Object.values(filesDb).filter((f: any) => f.case_id === caseIdCall.args[1]);
          return { data: matching, error: null };
        }
        return { data: Object.values(filesDb), error: null };
      }
      if (method === 'delete') {
        const fileIdCall = calls.find((c) => c.method === 'eq' && c.args[0] === 'id');
        if (fileIdCall && filesDb[fileIdCall.args[1]]) {
          delete filesDb[fileIdCall.args[1]];
          return { data: [], error: null };
        }
        return { data: [], error: null };
      }
      return { data: null, error: null };
    },
    case_audit_logs: () => ({ data: [], error: null }),
  });

  const adapter = new PostgresDatabaseAdapter(mockClient);

  const fileRecord = {
    id: 'f-101',
    caseId: 'cs-101',
    name: 'preop_cbct_volume.dcm',
    type: 'CT 3D' as const,
    size: '45.2 MB',
    sizeBytes: 47395840,
    mimeType: 'application/dicom',
    storagePath: 'data/private_storage/cases/cs-101/f-101_preop_cbct_volume.dcm',
    sha256Hash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    uploaderId: 'usr-surgeon',
    uploadDate: 'Just now',
    url: '/api/cases/cs-101/files/f-101/download',
    viewType: 'axial' as const,
    isKeyImaging: true,
    createdAt: '2026-11-24T12:00:00Z',
  };

  // Insert file record
  await adapter.insertFileRecord(fileRecord);
  assert.ok(filesDb['f-101']);
  assert.strictEqual(filesDb['f-101'].name, 'preop_cbct_volume.dcm');

  // Get file record
  const fetched = await adapter.getFileRecord('cs-101', 'f-101');
  assert.ok(fetched);
  assert.strictEqual(fetched?.sha256Hash, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.strictEqual(fetched?.isKeyImaging, true);

  // List files for case
  const list = await adapter.listFilesForCase('cs-101');
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].id, 'f-101');

  // Delete file record
  const deleted = await adapter.deleteFileRecord('cs-101', 'f-101');
  assert.strictEqual(deleted, true);
  assert.strictEqual(filesDb['f-101'], undefined);
});

test('Postgres Adapter: Raw clinical records and epistemic state persistence', async () => {
  const examsDb: Record<string, any> = {};
  const promsDb: Record<string, any> = {};
  const radsDb: Record<string, any> = {};

  const mockClient = createMockSupabase({
    raw_clinical_examinations: (method, calls) => {
      if (method === 'insert') {
        const row = calls.find((c) => c.method === 'insert').args[0];
        examsDb[row.id] = row;
        return { data: [row], error: null };
      }
      if (method === 'select') {
        const caseCall = calls.find((c) => c.method === 'eq' && c.args[0] === 'case_id');
        const rows = Object.values(examsDb).filter((e: any) => e.case_id === caseCall?.args[1]);
        return { data: rows, error: null };
      }
      return { data: [], error: null };
    },
    raw_patient_questionnaires: (method, calls) => {
      if (method === 'insert') {
        const row = calls.find((c) => c.method === 'insert').args[0];
        promsDb[row.id] = row;
        return { data: [row], error: null };
      }
      if (method === 'select') {
        const caseCall = calls.find((c) => c.method === 'eq' && c.args[0] === 'case_id');
        const rows = Object.values(promsDb).filter((p: any) => p.case_id === caseCall?.args[1]);
        return { data: rows, error: null };
      }
      return { data: [], error: null };
    },
    raw_radiological_observations: (method, calls) => {
      if (method === 'insert') {
        const row = calls.find((c) => c.method === 'insert').args[0];
        radsDb[row.id] = row;
        return { data: [row], error: null };
      }
      if (method === 'select') {
        const idCall = calls.find((c) => c.method === 'eq' && c.args[0] === 'id');
        if (idCall) {
          return { data: radsDb[idCall.args[1]] || null, error: null };
        }
        const caseCall = calls.find((c) => c.method === 'eq' && c.args[0] === 'case_id');
        const rows = Object.values(radsDb).filter((r: any) => r.case_id === caseCall?.args[1]);
        return { data: rows, error: null };
      }
      if (method === 'update') {
        const updateCall = calls.find((c) => c.method === 'update');
        const idCall = calls.find((c) => c.method === 'eq' && c.args[0] === 'id');
        if (idCall && radsDb[idCall.args[1]]) {
          Object.assign(radsDb[idCall.args[1]], updateCall.args[0]);
          return { data: [radsDb[idCall.args[1]]], error: null };
        }
        return { data: [], error: null };
      }
      return { data: [], error: null };
    },
    case_audit_logs: () => ({ data: [], error: null }),
  });

  const adapter = new PostgresDatabaseAdapter(mockClient);

  // 1. Examination with epistemic state
  await adapter.insertExamination({
    id: 'exam-1',
    caseId: 'cs-101',
    examinerId: 'usr-1',
    examinerName: 'Dr. Examiner',
    examinerRole: 'Attending Surgeon',
    examDate: '2026-11-24',
    clinicalStage: 'Early Follow-up (6 Weeks)',
    domain: 'Sensory Function',
    epistemicState: 'uncertain',
    stateReason: 'Patient reported intermittent paresthesia; objective 2-point discrimination borderline.',
    notes: 'V3 dermatome sensory test performed.',
    findings: [],
    createdAt: '2026-11-24T12:00:00Z',
  });
  assert.ok(examsDb['exam-1']);
  assert.strictEqual(examsDb['exam-1'].epistemic_state, 'uncertain');

  const exams = await adapter.listExaminationsForCase('cs-101');
  assert.strictEqual(exams.length, 1);
  assert.strictEqual(exams[0].epistemicState, 'uncertain');

  // 2. PROM Questionnaire
  await adapter.insertQuestionnaire({
    id: 'prom-1',
    caseId: 'cs-101',
    instrumentName: 'FACE-Q Craniofacial',
    instrumentVersion: '2.0',
    respondentType: 'patient',
    completionDate: '2026-11-24',
    responses: [
      { itemCode: 'FQ-01', itemText: 'Facial appearance satisfaction', responseValue: 4, epistemicState: 'observed' },
      { itemCode: 'FQ-02', itemText: 'Masticatory comfort', responseValue: null, epistemicState: 'missing' },
    ],
    epistemicState: 'observed',
    recordedBy: 'usr-1',
    createdAt: '2026-11-24T12:00:00Z',
  });
  assert.ok(promsDb['prom-1']);
  const proms = await adapter.listQuestionnairesForCase('cs-101');
  assert.strictEqual(proms.length, 1);
  assert.strictEqual(proms[0].responses.length, 2);
  assert.strictEqual(proms[0].responses[1].epistemicState, 'missing');

  // 3. Radiological Observation & Verification
  await adapter.insertRadiologicalObservation({
    id: 'rad-1',
    caseId: 'cs-101',
    anatomicalRegion: 'Left Mandibular Ramus',
    observationText: 'Fixation hardware stable; no displacement noted.',
    observationSource: 'CBCT',
    observationMethod: '3d_multiplanar_reconstruction',
    measurementValue: 2.1,
    measurementUnit: 'mm',
    referenceRange: [1.5, 2.5],
    epistemicState: 'observed',
    recordedBy: 'usr-rad',
    verificationStatus: 'pending_review',
    createdAt: '2026-11-24T12:00:00Z',
    updatedAt: '2026-11-24T12:00:00Z',
  });

  const verified = await adapter.updateRadiologicalVerification(
    'cs-101',
    'rad-1',
    'usr-chief',
    'Chief Surgeon',
    'verified',
    'Ramal alignment verified; plate stability confirmed.'
  );
  assert.strictEqual(verified.verificationStatus, 'verified');
  assert.strictEqual(verified.reviewerRole, 'Chief Surgeon');
});

test('Postgres Adapter: Copilot conversation and message persistence', async () => {
  const convosDb: Record<string, any> = {};
  const msgsDb: Record<string, any> = {};

  const mockClient = createMockSupabase({
    copilot_conversations: (method, calls) => {
      if (method === 'insert') {
        const row = calls.find((c) => c.method === 'insert').args[0];
        convosDb[row.id] = row;
        return { data: [row], error: null };
      }
      if (method === 'select') {
        const idCall = calls.find((c) => c.method === 'eq' && c.args[0] === 'id');
        if (idCall) {
          const found = convosDb[idCall.args[1]];
          if (found) {
            const msgs = Object.values(msgsDb).filter((m: any) => m.conversation_id === found.id);
            return { data: { ...found, copilot_messages: msgs }, error: null };
          }
          return { data: null, error: null };
        }
        return { data: Object.values(convosDb), error: null };
      }
      if (method === 'update') {
        const updateCall = calls.find((c) => c.method === 'update');
        const idCall = calls.find((c) => c.method === 'eq' && c.args[0] === 'id');
        if (idCall && convosDb[idCall.args[1]]) {
          Object.assign(convosDb[idCall.args[1]], updateCall.args[0]);
          return { data: [convosDb[idCall.args[1]]], error: null };
        }
        return { data: [], error: null };
      }
      if (method === 'delete') {
        const idCall = calls.find((c) => c.method === 'eq' && c.args[0] === 'id');
        if (idCall && convosDb[idCall.args[1]]) {
          delete convosDb[idCall.args[1]];
          return { data: [], error: null };
        }
        return { data: [], error: null };
      }
      return { data: [], error: null };
    },
    copilot_messages: (method, calls) => {
      if (method === 'insert') {
        const row = calls.find((c) => c.method === 'insert').args[0];
        msgsDb[row.id] = row;
        return { data: [row], error: null };
      }
      if (method === 'select') {
        const idCall = calls.find((c) => c.method === 'eq' && c.args[0] === 'conversation_id');
        const rows = Object.values(msgsDb).filter((m: any) => m.conversation_id === idCall?.args[1]);
        return { data: rows, error: null };
      }
      return { data: [], error: null };
    },
    cases: () => ({ data: { patient_name: 'John Doe' }, error: null }),
  });

  const adapter = new PostgresDatabaseAdapter(mockClient);

  // 1. Create conversation
  const convo = await adapter.createConversation('Bimaxillary Planning Inquiry', 'cs-101', 'usr-1');
  assert.ok(convo);
  assert.strictEqual(convo.title, 'Bimaxillary Planning Inquiry');
  assert.strictEqual(convo.caseId, 'cs-101');

  // 2. Add message
  const msg = await adapter.addCopilotMessage(convo.id, {
    id: 'msg-1',
    role: 'assistant',
    content: 'Clinical evaluation status: automated scoring disabled.',
    timestamp: '12:00 PM',
  });
  assert.ok(msg);
  assert.strictEqual(msg.content, 'Clinical evaluation status: automated scoring disabled.');

  // 3. Rename conversation
  const renamed = await adapter.renameConversation(convo.id, 'Renamed Inquiry');
  assert.strictEqual(renamed, true);
  assert.strictEqual(convosDb[convo.id].title, 'Renamed Inquiry');

  // 4. Delete conversation
  const deleted = await adapter.deleteConversation(convo.id);
  assert.strictEqual(deleted, true);
  assert.strictEqual(convosDb[convo.id], undefined);
});

test('Production Fail-Safe: Production mode strictly refuses SQLite fallback if PostgreSQL is unconfigured', () => {
  const origEnv = process.env.NODE_ENV;
  const origDriver = process.env.DB_DRIVER;
  const origUrl = process.env.SUPABASE_URL;
  const origKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  try {
    resetDatabaseAdapter();
    resetCachedEnv();
    delete process.env.DB_DRIVER;
    process.env.NODE_ENV = 'production';
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    assert.strictEqual(resolveDatabaseDriver(), 'postgres');

    assert.throws(
      () => {
        getDatabaseAdapter();
      },
      (err: any) => {
        assert.ok(err instanceof AppError);
        assert.strictEqual(err.statusCode, 503);
        assert.strictEqual(err.code, 'DATABASE_UNCONFIGURED');
        assert.ok(err.message.includes('Silent fallback to SQLite is strictly prohibited'));
        return true;
      }
    );
  } finally {
    process.env.NODE_ENV = origEnv;
    if (origDriver) process.env.DB_DRIVER = origDriver; else delete process.env.DB_DRIVER;
    if (origUrl) process.env.SUPABASE_URL = origUrl; else delete process.env.SUPABASE_URL;
    if (origKey) process.env.SUPABASE_SERVICE_ROLE_KEY = origKey; else delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    resetCachedEnv();
    resetDatabaseAdapter();
  }
});

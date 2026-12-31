/**
 * ADRAB / SADIE Backend — Phase 02A Multi-User Security & RLS Isolation Tests
 *
 * Uses strictly synthetic users (Surgeon A, Surgeon B, Name-Collision Surgeon, Administrator)
 * to verify:
 * 1. Surgeon A can access and manage their authorized case, clinical records, and files.
 * 2. Surgeon B (even as Attending Surgeon) cannot read or mutate Surgeon A's private case.
 * 3. Substring/display-name spoofing cannot bypass ID-based case authorization.
 * 4. Surgeon B cannot read or modify Surgeon A's clinical examinations, PROMs, or radiology obs.
 * 5. Surgeon B cannot access Surgeon A's files or upload sessions.
 * 6. Data Administrator retains intended oversight permissions.
 * 7. Direct Supabase/PostgREST RLS tests (gated by LIVE_RLS_TESTS=true with 008 applied).
 */

import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { CasesDatabase } from '../db/cases-db.js';
import { CasesService } from '../services/cases-service.js';
import { ClinicalRecordsService } from '../services/clinical-records-service.js';
import { StorageService } from '../services/storage-service.js';
import { UsersService } from '../services/users-service.js';
import { AuthUser, ForbiddenError } from '../types/api.js';

const surgeonA: AuthUser = {
  id: 'usr-sec-surgeon-a',
  email: 'surgeon.a@sadie-omfs.org',
  name: 'Dr. Evelyn Vance',
  role: 'Attending Surgeon',
  department: 'Oral & Maxillofacial Surgery',
  isActive: true,
};

const surgeonB: AuthUser = {
  id: 'usr-sec-surgeon-b',
  email: 'surgeon.b@sadie-omfs.org',
  name: 'Dr. Marcus Sterling',
  role: 'Attending Surgeon',
  department: 'Craniofacial Reconstruction',
  isActive: true,
};

const nameCollisionSurgeon: AuthUser = {
  id: 'usr-sec-name-spoof',
  email: 'vance.spoof@sadie-omfs.org',
  name: 'Vance', // Substring of Surgeon A's display name
  role: 'Attending Surgeon',
  department: 'External Unit',
  isActive: true,
};

const dataAdmin: AuthUser = {
  id: 'usr-sec-admin',
  email: 'admin@sadie-omfs.org',
  name: 'System Data Administrator',
  role: 'Data Administrator',
  department: 'Clinical Governance',
  isActive: true,
};

test('Multi-User Isolation: Surgeon A private case, clinical records, files & upload sessions isolated from Surgeon B and name spoofing', async () => {
  const storageDir = 'data/test_storage_rls_isolation';
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);
  const clinicalService = new ClinicalRecordsService(db, casesService);
  const storageService = new StorageService(storageDir, db, casesService);

  try {

  // 1. Surgeon A creates a private case
  const caseA = await casesService.createCase(
    {
      patientName: 'Synthetic Security Patient A',
      procedure: 'Bimaxillary Osteotomy',
      primarySurgeon: surgeonA.name,
      isShared: false,
    },
    surgeonA
  );

  // Surgeon A can read and update their case
  const fetchedA = await casesService.getCaseById(caseA.id, surgeonA);
  assert.strictEqual(fetchedA.id, caseA.id);

  const updatedA = await casesService.updateCase(caseA.id, { notes: 'Surgeon A planning note' }, surgeonA);
  assert.strictEqual(updatedA.notes, 'Surgeon A planning note');

  // Surgeon A creates clinical exam, PROM, and radiological observation
  const examA = await clinicalService.recordExamination(
    caseA.id,
    { clinicalStage: 'Pre-Operative Planning', domain: 'Occlusion', notes: 'Synthetic exam A' },
    surgeonA
  );
  assert.strictEqual(examA.examinerId, surgeonA.id);

  const promA = await clinicalService.recordQuestionnaire(
    caseA.id,
    {
      instrumentName: 'FACE-Q Synthetic',
      responses: [{ itemCode: 'q1', question: 'Jaw comfort', rawValue: 3 }],
    },
    surgeonA
  );
  assert.strictEqual(promA.caseId, caseA.id);

  const radA = await clinicalService.recordRadiologicalObservation(
    caseA.id,
    {
      anatomicalRegion: 'Right Orbital Floor',
      observationText: 'Synthetic cortical continuity observation',
      observationSource: 'CBCT',
      observationMethod: '3d_multiplanar_reconstruction',
    },
    surgeonA
  );
  assert.strictEqual(radA.caseId, caseA.id);

  // Surgeon A creates upload session and uploads synthetic file
  const buf = Buffer.from('SYNTHETIC_SEC_TEST_BUFFER_' + crypto.randomBytes(8).toString('hex'));
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  const sessionA = await storageService.createUploadSession(
    caseA.id,
    { filename: 'synthetic_a.dcm', declaredSizeBytes: buf.length, clientDeclaredSha256: sha },
    surgeonA
  );
  const uploadedA = await storageService.uploadFile(
    caseA.id,
    { name: 'synthetic_a_direct.dcm', buffer: buf, mimeType: 'application/dicom' },
    surgeonA
  );

  // 2. Surgeon B (even as Attending Surgeon) CANNOT read, update, or delete Surgeon A's private case
  const listB = await casesService.listCases({}, surgeonB);
  assert.strictEqual(listB.some((c) => c.id === caseA.id), false, 'Surgeon B listing must exclude Surgeon A private case');

  await assert.rejects(
    async () => casesService.getCaseById(caseA.id, surgeonB),
    (err: unknown) => err instanceof ForbiddenError
  );
  await assert.rejects(
    async () => casesService.updateCase(caseA.id, { notes: 'Unauthorized B edit' }, surgeonB),
    (err: unknown) => err instanceof ForbiddenError
  );
  await assert.rejects(
    async () => casesService.deleteCase(caseA.id, surgeonB),
    (err: unknown) => err instanceof ForbiddenError
  );

  // 3. Name-collision / substring-spoof user CANNOT bypass ID-based authorization
  await assert.rejects(
    async () => casesService.getCaseById(caseA.id, nameCollisionSurgeon),
    (err: unknown) => err instanceof ForbiddenError
  );

  // 4. Surgeon B CANNOT read or mutate Surgeon A's clinical records
  await assert.rejects(
    async () => clinicalService.listExaminations(caseA.id, surgeonB),
    (err: unknown) => err instanceof ForbiddenError
  );
  await assert.rejects(
    async () =>
      clinicalService.recordExamination(
        caseA.id,
        { clinicalStage: 'Pre-Operative Planning', domain: 'Occlusion', notes: 'Tamper' },
        surgeonB
      ),
    (err: unknown) => err instanceof ForbiddenError
  );
  await assert.rejects(
    async () => clinicalService.listQuestionnaires(caseA.id, surgeonB),
    (err: unknown) => err instanceof ForbiddenError
  );
  await assert.rejects(
    async () => clinicalService.listRadiologicalObservations(caseA.id, surgeonB),
    (err: unknown) => err instanceof ForbiddenError
  );
  await assert.rejects(
    async () => clinicalService.verifyRadiologicalObservation(caseA.id, radA.id, 'verified', undefined, surgeonB),
    (err: unknown) => err instanceof ForbiddenError
  );

  // 5. Surgeon B CANNOT access Surgeon A's files or upload sessions
  await assert.rejects(
    async () => storageService.getFileMetadata(caseA.id, uploadedA.id, surgeonB),
    (err: unknown) => err instanceof ForbiddenError
  );
  await assert.rejects(
    async () =>
      storageService.createUploadSession(
        caseA.id,
        { filename: 'intrusion.dcm', declaredSizeBytes: 512 },
        surgeonB
      ),
    (err: unknown) => err instanceof ForbiddenError
  );
  await assert.rejects(
    async () =>
      storageService.confirmUploadSession(
        caseA.id,
        { sessionId: sessionA.sessionId, actualSizeBytes: buf.length, clientSha256: sha },
        surgeonB
      ),
    (err: unknown) => err instanceof ForbiddenError
  );
  await assert.rejects(
    async () => storageService.generateSignedDownloadUrl(caseA.id, uploadedA.id, surgeonB),
    (err: unknown) => err instanceof ForbiddenError
  );
  await assert.rejects(
    async () => storageService.deleteFile(caseA.id, uploadedA.id, surgeonB),
    (err: unknown) => err instanceof ForbiddenError
  );

  // 6. Data Administrator retains oversight permissions
  const adminView = await casesService.getCaseById(caseA.id, dataAdmin);
  assert.strictEqual(adminView.id, caseA.id);
  const adminExams = await clinicalService.listExaminations(caseA.id, dataAdmin);
  assert.strictEqual(adminExams.length, 1);
  const adminFileMeta = await storageService.getFileMetadata(caseA.id, uploadedA.id, dataAdmin);
  assert.strictEqual(adminFileMeta.id, uploadedA.id);

  // 7. Shared read-only vs explicit edit membership & legitimate uploader confirmation
  const pathMod = await import('node:path');
  const targetSessionPath = pathMod.default.resolve(storageDir, sessionA.storagePath);
  fs.mkdirSync(pathMod.default.dirname(targetSessionPath), { recursive: true });
  fs.writeFileSync(targetSessionPath, buf);
  const confirmedA = await storageService.confirmUploadSession(
    caseA.id,
    { sessionId: sessionA.sessionId, actualSizeBytes: buf.length, clientSha256: sha },
    surgeonA
  );
  assert.strictEqual(confirmedA.caseId, caseA.id);
  assert.strictEqual(confirmedA.uploaderId, surgeonA.id);

  const sharedReadCase = await casesService.createCase(
    {
      patientName: 'Synthetic Shared Read Case',
      procedure: 'ZMC Fracture Repair',
      isShared: true,
    },
    surgeonA
  );
  // Surgeon B can read isShared case, but still cannot mutate or initiate file uploads without edit membership
  const sharedView = await casesService.getCaseById(sharedReadCase.id, surgeonB);
  assert.strictEqual(sharedView.id, sharedReadCase.id);
  await assert.rejects(
    async () => casesService.updateCase(sharedReadCase.id, { notes: 'Should require edit membership' }, surgeonB),
    (err: unknown) => err instanceof ForbiddenError
  );
  await assert.rejects(
    async () =>
      storageService.createUploadSession(
        sharedReadCase.id,
        { filename: 'readonly_viewer_blocked.dcm', declaredSizeBytes: 512 },
        surgeonB
      ),
    (err: unknown) => err instanceof ForbiddenError
  );

  await storageService.deleteFile(caseA.id, confirmedA.id, surgeonA);
  await storageService.deleteFile(caseA.id, uploadedA.id, surgeonA);
  } finally {
    db.close();
    fs.rmSync(storageDir, { recursive: true, force: true });
  }
});

test('Unauthorized Profile Privilege Escalation: Non-admin cannot change own role/status or update another user', async () => {
  const db = new CasesDatabase(':memory:');
  const usersService = new UsersService(db);

  try {
    const provisionedA = await usersService.inviteUser(
      {
        email: 'synthetic.escalation.a@sadie-omfs.org',
        name: 'Synthetic Escalation A',
        role: 'Attending Surgeon',
      },
      dataAdmin
    );
    await new Promise((resolve) => setTimeout(resolve, 5));
    const provisionedB = await usersService.inviteUser(
      {
        email: 'synthetic.escalation.b@sadie-omfs.org',
        name: 'Synthetic Escalation B',
        role: 'Resident',
      },
      dataAdmin
    );

    const actorA: AuthUser = {
      id: provisionedA.id,
      email: provisionedA.email,
      name: provisionedA.name,
      role: 'Attending Surgeon',
      department: provisionedA.department,
      isActive: true,
    };

    // 1. Non-admin CANNOT escalate own role
    await assert.rejects(
      async () => usersService.updateUser(provisionedA.id, { role: 'Administrator' }, actorA),
      (err: unknown) => err instanceof ForbiddenError
    );

    // 2. Non-admin CANNOT alter own status, id, or institutional email
    await assert.rejects(
      async () => usersService.updateUser(provisionedA.id, { status: 'Suspended' }, actorA),
      (err: unknown) => err instanceof ForbiddenError
    );
    await assert.rejects(
      async () => usersService.updateUser(provisionedA.id, { id: 'usr-spoofed-id' }, actorA),
      (err: unknown) => err instanceof ForbiddenError
    );
    await assert.rejects(
      async () => usersService.updateUser(provisionedA.id, { email: 'spoofed.admin@sadie-omfs.org' }, actorA),
      (err: unknown) => err instanceof ForbiddenError
    );

    // 3. Non-admin CANNOT modify another user's profile
    await assert.rejects(
      async () => usersService.updateUser(provisionedB.id, { department: 'Tampered Dept' }, actorA),
      (err: unknown) => err instanceof ForbiddenError
    );

    // 4. Non-admin CAN update own non-privileged profile metadata
    const selfUpdated = await usersService.updateUser(provisionedA.id, { department: 'Craniofacial Trauma' }, actorA);
    assert.strictEqual(selfUpdated.department, 'Craniofacial Trauma');

    // 5. Data Administrator retains legitimate user role & email management
    const adminPromoted = await usersService.updateUser(
      provisionedB.id,
      { role: 'Fellow', email: 'fellow.updated@sadie-omfs.org' },
      dataAdmin
    );
    assert.strictEqual(adminPromoted.role, 'Fellow');
    assert.strictEqual(adminPromoted.email, 'fellow.updated@sadie-omfs.org');
  } finally {
    db.close();
  }
});

// ============================================================================
// Direct Supabase / PostgREST Live RLS Verification (Requires 008 Applied)
// ============================================================================
const liveRlsUrl = process.env.TEST_LIVE_SUPABASE_URL || process.env.SUPABASE_URL;
const liveRlsAnonKey = process.env.TEST_LIVE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
const liveRlsServiceKey = process.env.TEST_LIVE_SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const emailA = process.env.TEST_LIVE_SURGEON_A_EMAIL;
const passA = process.env.TEST_LIVE_SURGEON_A_PASSWORD;
const emailB = process.env.TEST_LIVE_SURGEON_B_EMAIL;
const passB = process.env.TEST_LIVE_SURGEON_B_PASSWORD;
const emailAdmin = process.env.TEST_LIVE_ADMIN_EMAIL;
const passAdmin = process.env.TEST_LIVE_ADMIN_PASSWORD;

const isLiveRlsEnabled =
  process.env.LIVE_RLS_TESTS === 'true' &&
  Boolean(liveRlsUrl) &&
  Boolean(liveRlsAnonKey) &&
  Boolean(liveRlsServiceKey) &&
  Boolean(emailA && passA && emailB && passB && emailAdmin && passAdmin);

if (!isLiveRlsEnabled) {
  test('Live Supabase PostgREST Multi-User RLS Isolation: [BLOCKED BY CONFIGURATION / MIGRATION 008]', (t) => {
    console.log(
      '[RLS_LIVE_BLOCKED] Direct PostgREST multi-user RLS tests skipped. Requires 008_rls_security_hardening.sql applied on staging, LIVE_RLS_TESTS=true, and synthetic Surgeon A / Surgeon B / Admin credentials.'
    );
    t.skip('Live PostgREST RLS verification requires migration 008 applied and multi-user credentials configured.');
  });
} else {
  test('Live Supabase PostgREST Multi-User RLS Isolation: Surgeon A, Surgeon B, and Admin', async () => {
    const adminServiceClient = createClient(liveRlsUrl!, liveRlsServiceKey!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const signInAs = async (email: string, password: string) => {
      const c = createClient(liveRlsUrl!, liveRlsAnonKey!, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data, error } = await c.auth.signInWithPassword({ email, password });
      assert.ifError(error);
      assert.ok(data.session?.access_token && data.user?.id);
      return {
        userId: data.user.id,
        client: createClient(liveRlsUrl!, liveRlsAnonKey!, {
          auth: { persistSession: false, autoRefreshToken: false },
          global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
        }),
      };
    };

    const sessA = await signInAs(emailA!, passA!);
    const sessB = await signInAs(emailB!, passB!);
    const sessAdmin = await signInAs(emailAdmin!, passAdmin!);

    const privateCaseId = crypto.randomUUID();
    const examId = crypto.randomUUID();
    const radId = crypto.randomUUID();
    const sessionId = `sess-rls-${Date.now()}`;

    try {
      // Surgeon A inserts private case + clinical exam + rad obs + upload session via PostgREST
      const { error: cErr } = await sessA.client.from('cases').insert({
        id: privateCaseId,
        case_number: `RLS-${Date.now()}`,
        patient_name: 'Synthetic RLS Patient A',
        procedure: 'Bimaxillary Osteotomy',
        stage: 'Pre-Operative Planning',
        status: 'draft',
        owner_id: sessA.userId,
        is_shared: false,
      });
      assert.ifError(cErr);

      const { error: eErr } = await sessA.client.from('raw_clinical_examinations').insert({
        id: examId,
        case_id: privateCaseId,
        examiner_id: sessA.userId,
        exam_date: new Date().toISOString().slice(0, 10),
        clinical_stage: 'Pre-Operative Planning',
        domain: 'Occlusion',
        notes: 'RLS private exam',
      });
      assert.ifError(eErr);

      const { error: rErr } = await sessA.client.from('raw_radiological_observations').insert({
        id: radId,
        case_id: privateCaseId,
        anatomical_region: 'Left Mandibular Angle',
        observation_text: 'Synthetic cortical continuity observation',
        observation_source: 'CBCT',
        observation_method: '3d_multiplanar_reconstruction',
        recorded_by: sessA.userId,
      });
      assert.ifError(rErr);

      const { error: sErr } = await sessA.client.from('file_upload_sessions').insert({
        id: sessionId,
        case_id: privateCaseId,
        uploader_id: sessA.userId,
        filename: 'rls_test.dcm',
        file_type: 'CT 3D',
        declared_size_bytes: 1024,
        mime_type: 'application/dicom',
        storage_path: `cases/${privateCaseId}/rls_test.dcm`,
        bucket_name: 'case-files',
        upload_method: 'signed-put',
        status: 'pending',
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
      });
      assert.ifError(sErr);

      // Surgeon B must see 0 rows across private case, exam, rad obs, and upload session via direct PostgREST
      const { data: bCases } = await sessB.client.from('cases').select('id').eq('id', privateCaseId);
      assert.strictEqual((bCases || []).length, 0);

      const { data: bExams } = await sessB.client.from('raw_clinical_examinations').select('id').eq('id', examId);
      assert.strictEqual((bExams || []).length, 0);

      const { data: bRads } = await sessB.client.from('raw_radiological_observations').select('id').eq('id', radId);
      assert.strictEqual((bRads || []).length, 0);

      const { data: bSessions } = await sessB.client.from('file_upload_sessions').select('id').eq('id', sessionId);
      assert.strictEqual((bSessions || []).length, 0);

      // Surgeon B must be blocked from inserting, updating/verifying, or confirming RPC on Surgeon A's case
      const { error: bInsertErr } = await sessB.client.from('raw_clinical_examinations').insert({
        id: crypto.randomUUID(),
        case_id: privateCaseId,
        examiner_id: sessB.userId,
        exam_date: new Date().toISOString().slice(0, 10),
        clinical_stage: 'Pre-Operative Planning',
        domain: 'Occlusion',
        notes: 'Unauthorized B insert',
      });
      assert.ok(bInsertErr, 'Surgeon B direct PostgREST insert into Surgeon A case must be rejected by RLS');

      const { data: bRadVerifyRows } = await sessB.client
        .from('raw_radiological_observations')
        .update({ verification_status: 'verified' })
        .eq('id', radId)
        .select('id');
      assert.strictEqual((bRadVerifyRows || []).length, 0, 'Surgeon B must not verify Surgeon A radiology observation');

      const { error: bRpcErr } = await sessB.client.rpc('confirm_file_upload_atomic', {
        p_session_id: sessionId,
        p_actual_size_bytes: 1024,
        p_sha256_hash: 'deadbeef',
        p_checksum_status: 'client_declared',
        p_actor_id: sessB.userId,
      });
      assert.ok(bRpcErr, 'Surgeon B calling confirm_file_upload_atomic on Surgeon A session must be rejected');

      // Unauthenticated anon client MUST be rejected from protected RPC confirm_file_upload_atomic
      const anonClient = createClient(liveRlsUrl!, liveRlsAnonKey!, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { error: anonRpcErr } = await anonClient.rpc('confirm_file_upload_atomic', {
        p_session_id: sessionId,
        p_actual_size_bytes: 1024,
        p_sha256_hash: 'deadbeef',
        p_checksum_status: 'client_declared',
        p_actor_id: sessA.userId,
      });
      assert.ok(anonRpcErr, 'Unauthenticated anon client must not execute confirm_file_upload_atomic');

      // Surgeon B cannot escalate own profile role or email via PostgREST
      const { error: escErr } = await sessB.client
        .from('profiles')
        .update({ role: 'Data Administrator' })
        .eq('id', sessB.userId);
      assert.ok(escErr, 'Non-admin profile role self-escalation must be rejected by trigger');

      const { error: emailEscErr } = await sessB.client
        .from('profiles')
        .update({ email: 'spoofed@example.com' })
        .eq('id', sessB.userId);
      assert.ok(emailEscErr, 'Non-admin profile email change must be rejected by trigger');

      // Administrator retains visibility
      const { data: adminCases } = await sessAdmin.client.from('cases').select('id').eq('id', privateCaseId);
      assert.strictEqual((adminCases || []).length, 1);
    } finally {
      await adminServiceClient.from('file_upload_sessions').delete().eq('id', sessionId);
      await adminServiceClient.from('raw_radiological_observations').delete().eq('id', radId);
      await adminServiceClient.from('raw_clinical_examinations').delete().eq('id', examId);
      await adminServiceClient.from('cases').delete().eq('id', privateCaseId);
    }
  });
}

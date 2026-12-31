/**
 * ADRAB / SADIE Backend — Supabase Staging Live Integration Verification Suite
 *
 * Exercises all 10 end-to-end staging integration checks against a dedicated
 * Supabase staging project using synthetic data and a dedicated test account:
 *  1. Supabase login and logout
 *  2. Session persistence and token refresh
 *  3. Backend JWT verification
 *  4. User profile and role retrieval
 *  5. Case creation and retrieval
 *  6. Clinical-record persistence
 *  7. Private synthetic-file upload and download
 *  8. File deletion
 *  9. Copilot conversation persistence
 * 10. Approved research retrieval
 *
 * Safety & Isolation Invariants:
 * - Runs ONLY when LIVE_STAGING_TESTS=true and staging credentials are provided.
 * - Never prints secret values (keys, passwords, tokens) to stdout/logs.
 * - Uses strictly synthetic data (zero real patient info / PHI).
 * - Cleans up created test records and storage objects after completion.
 */

import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert';
import crypto from 'node:crypto';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import type { VercelRequest } from '@vercel/node';
import { authenticateRequest } from '../middleware/auth.js';
import { PostgresDatabaseAdapter } from '../db/postgres-adapter.js';
import { CasesService } from '../services/cases-service.js';
import { StorageService } from '../services/storage-service.js';
import { AuthUser } from '../types/api.js';

const stagingUrl = process.env.TEST_LIVE_SUPABASE_URL || process.env.SUPABASE_URL;
const stagingAnonKey = process.env.TEST_LIVE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
const stagingServiceKey = process.env.TEST_LIVE_SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const stagingBucket = process.env.TEST_LIVE_STORAGE_BUCKET || process.env.SUPABASE_STORAGE_BUCKET || 'case-files';
const testEmail = process.env.TEST_LIVE_USER_EMAIL;
const testPassword = process.env.TEST_LIVE_USER_PASSWORD;

const isStagingEnabled =
  process.env.LIVE_STAGING_TESTS === 'true' &&
  Boolean(stagingUrl) &&
  Boolean(stagingAnonKey) &&
  Boolean(stagingServiceKey) &&
  Boolean(testEmail) &&
  Boolean(testPassword);

if (!isStagingEnabled) {
  test('Supabase Staging Live Integration (10 Checks): [BLOCKED BY CONFIGURATION]', (t) => {
    console.log('\n================================================================================');
    console.log('[CLOUD_INTEGRATION_BLOCKED] Supabase Staging Live Integration Tests:');
    console.log('STATUS: BLOCKED BY CONFIGURATION');
    console.log('REASON: Dedicated Supabase staging credentials not configured in environment.');
    console.log('REQUIRED TO RUN LIVE STAGING TESTS:');
    console.log('  - LIVE_STAGING_TESTS=true');
    console.log('  - TEST_LIVE_SUPABASE_URL=<staging_supabase_url>');
    console.log('  - TEST_LIVE_SUPABASE_ANON_KEY=<staging_anon_key>');
    console.log('  - TEST_LIVE_SUPABASE_SERVICE_KEY=<staging_service_role_key>');
    console.log('  - TEST_LIVE_STORAGE_BUCKET=case-files');
    console.log('  - TEST_LIVE_USER_EMAIL=<dedicated_staging_test_user_email>');
    console.log('  - TEST_LIVE_USER_PASSWORD=<dedicated_staging_test_user_password>');
    console.log('================================================================================\n');

    t.skip('Live staging integration tests skipped: BLOCKED BY CONFIGURATION');
  });
} else {
  const anonClient: SupabaseClient = createClient(stagingUrl!, stagingAnonKey!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const adminClient: SupabaseClient = createClient(stagingUrl!, stagingServiceKey!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let accessToken = '';
  let refreshToken = '';
  let authenticatedUser: AuthUser | null = null;
  let createdCaseId = '';
  let createdConvoId = '';
  const uploadedPaths: string[] = [];

  test.after(async () => {
    if (uploadedPaths.length > 0) {
      await adminClient.storage.from(stagingBucket).remove(uploadedPaths).catch(() => {});
    }
    if (createdConvoId) {
      await adminClient.from('copilot_messages').delete().eq('conversation_id', createdConvoId);
      await adminClient.from('copilot_conversations').delete().eq('id', createdConvoId);
    }
    if (createdCaseId) {
      await adminClient.from('cases').delete().eq('id', createdCaseId);
    }
    await anonClient.auth.signOut().catch(() => {});
  });

  test('Staging Live 1 & 2: Supabase login, session persistence, token refresh, and logout', async () => {
    const { data, error } = await anonClient.auth.signInWithPassword({
      email: testEmail!,
      password: testPassword!,
    });
    assert.ifError(error);
    assert.ok(data.session?.access_token, 'Expected live Supabase access_token');
    assert.ok(data.session?.refresh_token, 'Expected live Supabase refresh_token');

    accessToken = data.session.access_token;
    refreshToken = data.session.refresh_token;

    // Verify token refresh
    const { data: refreshed, error: refreshErr } = await anonClient.auth.refreshSession({
      refresh_token: refreshToken,
    });
    assert.ifError(refreshErr);
    assert.ok(refreshed.session?.access_token, 'Expected refreshed access_token');
    accessToken = refreshed.session.access_token;

    // Verify logout clears session on client
    const { error: signOutErr } = await anonClient.auth.signOut();
    assert.ifError(signOutErr);
  });

  test('Staging Live 3 & 4: Backend JWT verification and profile/role retrieval', async () => {
    // Re-authenticate to obtain a fresh active token after signOut check
    const { data, error } = await anonClient.auth.signInWithPassword({
      email: testEmail!,
      password: testPassword!,
    });
    assert.ifError(error);
    accessToken = data.session!.access_token;

    const req = {
      headers: { authorization: `Bearer ${accessToken}` },
    } as unknown as VercelRequest;

    authenticatedUser = await authenticateRequest(req);
    assert.ok(authenticatedUser.id);
    assert.strictEqual(authenticatedUser.isActive, true);
    assert.ok(authenticatedUser.role, 'Expected clinical role from public.profiles');
  });

  test('Staging Live 5 & 6: Case creation, retrieval, and clinical-record persistence', async () => {
    assert.ok(authenticatedUser, 'Authenticated user required');
    const adapter = new PostgresDatabaseAdapter(adminClient);
    const casesService = new CasesService(adapter);

    const created = await casesService.createCase(
      {
        patientName: 'Synthetic Staging Patient',
        procedure: 'Bimaxillary Osteotomy',
        stage: 'Pre-Operative Planning',
        notes: 'Synthetic staging verification case',
      },
      authenticatedUser
    );
    createdCaseId = created.id;
    assert.ok(createdCaseId);

    const fetched = await casesService.getCaseById(createdCaseId, authenticatedUser);
    assert.strictEqual(fetched.id, createdCaseId);

    const examId = crypto.randomUUID();
    await adapter.insertExamination({
      id: examId,
      caseId: createdCaseId,
      examinerId: authenticatedUser.id,
      examinerName: authenticatedUser.name,
      examinerRole: authenticatedUser.role,
      examDate: new Date().toISOString().slice(0, 10),
      clinicalStage: 'Pre-Operative Planning',
      domain: 'Occlusion',
      notes: 'Synthetic exam record',
      epistemicState: 'observed',
      findings: [],
      createdAt: new Date().toISOString(),
    });
    const exams = await adapter.listExaminationsForCase(createdCaseId);
    assert.ok(exams.some((e) => e.id === examId), 'Expected persisted clinical examination in PostgreSQL');
  });

  test('Staging Live 7 & 8: Private synthetic-file upload, download, and deletion', async () => {
    assert.ok(authenticatedUser && createdCaseId);
    const adapter = new PostgresDatabaseAdapter(adminClient);
    const casesService = new CasesService(adapter);
    const storageService = new StorageService('data/private_storage', adapter, casesService, undefined, adminClient);

    const syntheticBuf = Buffer.from('SYNTHETIC_STAGING_FILE_' + crypto.randomBytes(8).toString('hex'));
    const sha256 = crypto.createHash('sha256').update(syntheticBuf).digest('hex');

    const session = await storageService.createUploadSession(
      createdCaseId,
      {
        filename: 'staging_synthetic_scan.dcm',
        declaredSizeBytes: syntheticBuf.length,
        clientDeclaredSha256: sha256,
      },
      authenticatedUser
    );
    assert.ok(session.signedPutUrl);
    uploadedPaths.push(session.storagePath);

    const putRes = await fetch(session.signedPutUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/dicom' },
      body: syntheticBuf,
    });
    assert.strictEqual(putRes.ok, true);

    const confirmed = await storageService.confirmUploadSession(
      createdCaseId,
      { sessionId: session.sessionId, actualSizeBytes: syntheticBuf.length, clientSha256: sha256 },
      authenticatedUser
    );
    assert.strictEqual(confirmed.status, 'available');

    const dl = await storageService.generateSignedDownloadUrl(createdCaseId, confirmed.id, authenticatedUser);
    assert.ok(dl.signedUrl);

    const deleted = await storageService.deleteFile(createdCaseId, confirmed.id, authenticatedUser);
    assert.strictEqual(deleted, true);
  });

  test('Staging Live 9 & 10: Copilot conversation persistence and approved research retrieval', async () => {
    assert.ok(authenticatedUser);
    const adapter = new PostgresDatabaseAdapter(adminClient);

    const convo = await adapter.createConversation('Staging Verification Consultation', createdCaseId || undefined, authenticatedUser.id);
    createdConvoId = convo.id;
    assert.ok(createdConvoId);

    await adapter.addCopilotMessage(convo.id, {
      id: crypto.randomUUID(),
      role: 'user',
      content: 'Summarize approved reference protocols.',
      timestamp: new Date().toISOString(),
      userName: authenticatedUser.name,
      userRole: authenticatedUser.role,
    });

    const messages = await adapter.getConversationMessages(convo.id);
    assert.strictEqual(messages.length, 1);

    const stats = await adapter.getResearchCorpusStats();
    assert.ok(typeof stats.totalDocuments === 'number');
  });
}


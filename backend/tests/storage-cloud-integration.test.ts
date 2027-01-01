/**
 * ADRAB / SADIE Backend — Supabase Storage Live Cloud Integration Tests
 *
 * NOTE: These tests run ONLY when explicit cloud test credentials are provided:
 * - LIVE_CLOUD_STORAGE_TESTS=true
 * - TEST_LIVE_SUPABASE_URL (or SUPABASE_URL)
 * - TEST_LIVE_SUPABASE_SERVICE_KEY (or SUPABASE_SERVICE_ROLE_KEY)
 * - TEST_LIVE_STORAGE_BUCKET (default: 'case-files')
 *
 * If credentials are not provided, this entire suite explicitly logs:
 * "[CLOUD_INTEGRATION_BLOCKED] Cloud integration tests skipped: BLOCKED BY CONFIGURATION."
 * Mocked unit tests must NEVER be substituted or reported as live cloud verification.
 *
 * Safety Invariants:
 * - Strictly zero real patient scans or PHI: synthetic test buffers only.
 * - Test files are isolated under "test-integration/cases/:caseId/...".
 * - Fully cleans up all test objects after test completion.
 */

import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert';
import crypto from 'node:crypto';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { StorageService } from '../services/storage-service.js';
import { CasesDatabase } from '../db/cases-db.js';
import { CasesService } from '../services/cases-service.js';
import { AuthUser, ConflictError, ForbiddenError } from '../types/api.js';

const liveSupabaseUrl = process.env.TEST_LIVE_SUPABASE_URL || process.env.SUPABASE_URL;
const liveSupabaseKey = process.env.TEST_LIVE_SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const liveBucket = process.env.TEST_LIVE_STORAGE_BUCKET || process.env.SUPABASE_STORAGE_BUCKET || 'case-files';
const isLiveEnabled = process.env.LIVE_CLOUD_STORAGE_TESTS === 'true' && Boolean(liveSupabaseUrl) && Boolean(liveSupabaseKey);

const testSurgeon: AuthUser = {
  id: 'usr-test-live-surgeon',
  email: 'surgeon.live@hospital.org',
  name: 'Dr. Evelyn Vance (Live Cloud Test)',
  role: 'Attending Surgeon',
  department: 'Maxillofacial Surgery',
  isActive: true,
};

const unauthorizedResident: AuthUser = {
  id: 'usr-test-live-resident',
  email: 'resident.live@hospital.org',
  name: 'Dr. Resident (Unauthorized Test)',
  role: 'Junior Resident',
  department: 'Surgery PGY-1',
  isActive: true,
};

if (!isLiveEnabled) {
  test('Supabase Storage Cloud Integration: [BLOCKED BY CONFIGURATION] Requires live credentials', (t) => {
    console.log('\n================================================================================');
    console.log('[CLOUD_INTEGRATION_BLOCKED] Supabase Storage Live Cloud Integration Tests:');
    console.log('STATUS: BLOCKED BY CONFIGURATION');
    console.log('REASON: Live test credentials not configured in environment variables.');
    console.log('REQUIRED TO RUN LIVE CLOUD TESTS:');
    console.log('  - LIVE_CLOUD_STORAGE_TESTS=true');
    console.log('  - TEST_LIVE_SUPABASE_URL=<supabase_project_url>');
    console.log('  - TEST_LIVE_SUPABASE_SERVICE_KEY=<supabase_service_role_key>');
    console.log('  - TEST_LIVE_STORAGE_BUCKET=case-files (or dedicated test bucket)');
    console.log('\nNOTE: Local and mocked unit tests verify driver logic offline.');
    console.log('Live cloud verification requires an active, authenticated Supabase project.');
    console.log('Mocked tests are NOT substituted as proof of live cloud integration.');
    console.log('================================================================================\n');

    t.skip('Live cloud integration tests skipped: BLOCKED BY CONFIGURATION');
  });
} else {
  // Live Cloud Integration Tests Suite
  const liveClient: SupabaseClient = createClient(liveSupabaseUrl!, liveSupabaseKey!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const liveTestPaths: string[] = [];

  test.after(async () => {
    // Teardown: purge all synthetic test files created in the live bucket
    if (liveTestPaths.length > 0) {
      try {
        await liveClient.storage.from(liveBucket).remove(liveTestPaths);
      } catch (err) {
        console.warn('[LIVE_CLEANUP_WARNING] Teardown cleanup failed for test paths:', err);
      }
    }
  });

  test('Live Cloud Integration: Verifies bucket connectivity and plan configuration', async () => {
    const { data: buckets, error } = await liveClient.storage.listBuckets();
    assert.ifError(error);
    const targetBucket = buckets?.find((b) => b.name === liveBucket);
    assert.ok(targetBucket, `Target storage bucket "${liveBucket}" must exist in the live Supabase project.`);
  });

  test('Live Cloud Integration: Signed standard upload URL and direct object persistence', async () => {
    const db = new CasesDatabase(':memory:');
    const casesService = new CasesService(db);
    const storageService = new StorageService('data/private_storage', db, casesService, undefined, liveClient);

    const testCase = await casesService.createCase(
      { patientName: 'Live Cloud Patient 01', procedure: 'Bimaxillary Osteotomy' },
      testSurgeon
    );

    const syntheticBuffer = Buffer.from('SYNTHETIC_LIVE_CLOUD_DICOM_BUFFER_' + crypto.randomBytes(16).toString('hex'));
    const declaredSha = crypto.createHash('sha256').update(syntheticBuffer).digest('hex');

    // 1. Create upload session
    const session = await storageService.createUploadSession(
      testCase.id,
      {
        filename: 'live_test_cbct.dcm',
        declaredSizeBytes: syntheticBuffer.length,
        clientDeclaredSha256: declaredSha,
      },
      testSurgeon
    );

    assert.ok(session.sessionId);
    assert.ok(session.signedPutUrl);
    liveTestPaths.push(session.storagePath);

    // 2. Perform direct HTTP PUT upload to signed upload URL
    const uploadRes = await fetch(session.signedPutUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/dicom' },
      body: syntheticBuffer,
    });
    assert.strictEqual(uploadRes.ok, true, `Direct PUT upload to Supabase Storage failed: ${uploadRes.statusText}`);

    // 3. Confirm upload
    const confirmed = await storageService.confirmUploadSession(
      testCase.id,
      {
        sessionId: session.sessionId,
        actualSizeBytes: syntheticBuffer.length,
        clientSha256: declaredSha,
      },
      testSurgeon
    );

    assert.strictEqual(confirmed.status, 'available');
    assert.strictEqual(confirmed.storageProvider, 'supabase');
    assert.strictEqual(confirmed.checksumVerificationStatus, 'client_declared');

    // 4. Verify signed download URL
    const signedDl = await storageService.generateSignedDownloadUrl(testCase.id, confirmed.id, testSurgeon);
    assert.ok(signedDl.url);

    // Download actual bytes from signed URL and verify byte match
    const dlRes = await fetch(signedDl.url);
    assert.strictEqual(dlRes.ok, true);
    const downloadedBuffer = Buffer.from(await dlRes.arrayBuffer());
    assert.deepStrictEqual(downloadedBuffer, syntheticBuffer);

    // 5. Duplicate confirmation rejected
    await assert.rejects(
      async () => {
        await storageService.confirmUploadSession(
          testCase.id,
          { sessionId: session.sessionId },
          testSurgeon
        );
      },
      (err: unknown) => {
        assert.ok(err instanceof ConflictError);
        return true;
      }
    );

    // 6. Delete file
    const deleted = await storageService.deleteFile(testCase.id, confirmed.id, testSurgeon);
    assert.strictEqual(deleted, true);

    db.close();
  });

  test('Live Cloud Integration: Signed TUS resumable authorization parameters', async () => {
    const db = new CasesDatabase(':memory:');
    const casesService = new CasesService(db);
    const storageService = new StorageService('data/private_storage', db, casesService, undefined, liveClient);

    const testCase = await casesService.createCase(
      { patientName: 'Live Cloud TUS Patient', procedure: 'Le Fort I Osteotomy' },
      testSurgeon
    );

    // Create session for resumable TUS file (10 MB on Free plan > 6 MB TUS threshold, or 60 MB on Pro+)
    const declaredTusSize =
      (process.env.STORAGE_PLAN_TIER || 'free').toLowerCase() === 'free'
        ? 10 * 1024 * 1024
        : 60 * 1024 * 1024;
    const session = await storageService.createUploadSession(
      testCase.id,
      {
        filename: 'live_highres_ct.dcm',
        declaredSizeBytes: declaredTusSize,
      },
      testSurgeon
    );

    assert.strictEqual(session.uploadMethod, 'resumable-tus');
    assert.ok(session.tusEndpoint?.includes('/storage/v1/upload/resumable'));
    assert.ok(session.uploadToken);
    assert.strictEqual(session.chunkSizeBytes, 6 * 1024 * 1024); // 6 MB chunk size
    assert.ok(session.headers);
    assert.strictEqual(session.headers['x-signature'], session.uploadToken);
    assert.strictEqual(session.headers['Tus-Resumable'], '1.0.0');
    assert.ok(session.headers['Upload-Metadata'].includes('bucketName'));

    // Reject unauthorized confirmation
    await assert.rejects(
      async () => {
        await storageService.confirmUploadSession(
          testCase.id,
          { sessionId: session.sessionId },
          unauthorizedResident
        );
      },
      (err: unknown) => {
        assert.ok(err instanceof ForbiddenError);
        return true;
      }
    );

    db.close();
  });
}

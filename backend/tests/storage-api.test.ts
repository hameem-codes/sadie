/**
 * ADRAB / SADIE Backend — Large File Storage API Route Tests
 *
 * Tests:
 * 1. POST /api/cases/:id/files/upload-url (authorization request)
 * 2. POST /api/cases/:id/files/confirm (atomic confirmation & metadata persistence)
 * 3. Method restrictions & authentication enforcement
 */

import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import uploadUrlHandler from '../../api/cases/[id]/files/upload-url.js';
import confirmHandler from '../../api/cases/[id]/files/confirm.js';
import { getDatabaseAdapter } from '../db/index.js';
import { CasesService } from '../services/cases-service.js';
import { ApiResponse, AuthUser } from '../types/api.js';

const _TEST_STORAGE_DIR = 'data/test_storage_api_' + Date.now();

const testSurgeon: AuthUser = {
  id: 'usr-test-attending-surgeon',
  email: 'attending-surgeon@hospital.org',
  name: 'Dr. Marcus Sterling',
  role: 'Attending Surgeon',
};

function createMockReqRes(options: {
  method: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: unknown;
}) {
  let statusCode = 200;
  let responseData: ApiResponse<unknown> | null = null;

  const req = {
    method: options.method,
    query: options.query || {},
    headers: {
      authorization: 'Bearer test-token-attending-surgeon',
      ...(options.headers || {}),
    },
    body: options.body || {},
  } as unknown as VercelRequest;

  const res = {
    setHeader() {},
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(data: ApiResponse<unknown>) {
      responseData = data;
      return this;
    },
  } as unknown as VercelResponse;

  return { req, res, getStatus: () => statusCode, getBody: () => responseData };
}

test('Storage API: POST /api/cases/:id/files/upload-url issues direct upload authorization', async () => {
  const db = getDatabaseAdapter();
  const casesService = new CasesService(db);

  const testCase = await casesService.createCase(
    { patientName: 'API Upload Test Case', procedure: 'Bimaxillary Osteotomy' },
    testSurgeon
  );

  // 1. Unauthenticated request rejected with 401
  const unauth = createMockReqRes({
    method: 'POST',
    query: { id: testCase.id },
    headers: { authorization: '' },
    body: { filename: 'scan.dcm', fileSizeBytes: 50000000 },
  });
  await uploadUrlHandler(unauth.req, unauth.res);
  assert.strictEqual(unauth.getStatus(), 401);

  // 2. Missing required fields rejected with 400
  const invalidPayload = createMockReqRes({
    method: 'POST',
    query: { id: testCase.id },
    body: { filename: '' },
  });
  await uploadUrlHandler(invalidPayload.req, invalidPayload.res);
  assert.strictEqual(invalidPayload.getStatus(), 400);

  // 3. Valid authorization request -> 201 Created
  const valid = createMockReqRes({
    method: 'POST',
    query: { id: testCase.id },
    body: {
      filename: 'preop_highres_cbct.dcm',
      fileSizeBytes: 75 * 1024 * 1024, // 75 MB (triggers resumable TUS protocol)
      mimeType: 'application/dicom',
      isKeyImaging: true,
    },
  });
  await uploadUrlHandler(valid.req, valid.res);
  assert.strictEqual(valid.getStatus(), 201);

  const body = valid.getBody();
  assert.ok(body);
  assert.strictEqual(body.success, true);
  const data = body.data as Record<string, unknown>;
  assert.ok(data.sessionId);
  assert.ok(data.uploadUrl);
  assert.strictEqual(data.uploadMethod, 'resumable-tus');
  assert.strictEqual(data.bucketName, 'case-files');
  assert.ok(data.tusEndpoint);
  assert.ok(data.signedPutUrl);
  assert.strictEqual(data.chunkSizeBytes, 6 * 1024 * 1024);
  assert.ok(data.headers);

  // 4. Test plan tier restriction via API (Free tier: max 50 MB)
  const origTier = process.env.STORAGE_PLAN_TIER;
  try {
    process.env.STORAGE_PLAN_TIER = 'free';
    const overLimit = createMockReqRes({
      method: 'POST',
      query: { id: testCase.id },
      body: {
        filename: 'oversized_scan.dcm',
        fileSizeBytes: 60 * 1024 * 1024, // 60 MB > 50 MB
      },
    });
    await uploadUrlHandler(overLimit.req, overLimit.res);
    assert.strictEqual(overLimit.getStatus(), 400);
    const errBody = overLimit.getBody();
    assert.ok(errBody?.error?.message.includes("configured Supabase plan tier 'free'"));
  } finally {
    process.env.STORAGE_PLAN_TIER = origTier;
  }
});

test('Storage API: POST /api/cases/:id/files/confirm verifies object and commits record', async () => {
  const db = getDatabaseAdapter();
  const casesService = new CasesService(db);

  const testCase = await casesService.createCase(
    { patientName: 'API Confirm Test Case', procedure: 'Le Fort I Osteotomy' },
    testSurgeon
  );

  // Step 1: Create upload session via API
  const uploadReq = createMockReqRes({
    method: 'POST',
    query: { id: testCase.id },
    body: {
      filename: 'cephalometric_plan.stl',
      fileSizeBytes: 10 * 1024 * 1024,
    },
  });
  await uploadUrlHandler(uploadReq.req, uploadReq.res);
  assert.strictEqual(uploadReq.getStatus(), 201);
  const sessionData = (uploadReq.getBody()?.data as Record<string, unknown>);
  const sessionId = sessionData.sessionId as string;
  const storagePath = sessionData.storagePath as string;

  // Step 2: Attempt confirm before object is uploaded -> 400 Bad Request
  const preConfirm = createMockReqRes({
    method: 'POST',
    query: { id: testCase.id },
    body: { sessionId },
  });
  await confirmHandler(preConfirm.req, preConfirm.res);
  assert.strictEqual(preConfirm.getStatus(), 400);

  // Step 3: Simulate file written to storage location
  const localTarget = path.isAbsolute(storagePath)
    ? storagePath
    : path.resolve('data/private_storage', storagePath);

  fs.mkdirSync(path.dirname(localTarget), { recursive: true });
  const payload = Buffer.from('STL_SURGICAL_SIMULATION_PAYLOAD_DATA');
  fs.writeFileSync(localTarget, payload);
  const hash = crypto.createHash('sha256').update(payload).digest('hex');

  // Step 4: Confirm upload session -> 200 OK
  const confirmReq = createMockReqRes({
    method: 'POST',
    query: { id: testCase.id },
    body: {
      sessionId,
      actualSizeBytes: payload.length,
      clientSha256: hash,
    },
  });
  await confirmHandler(confirmReq.req, confirmReq.res);
  assert.strictEqual(confirmReq.getStatus(), 200);

  const confirmBody = confirmReq.getBody();
  assert.ok(confirmBody);
  assert.strictEqual(confirmBody.success, true);
  const fileRecord = confirmBody.data as Record<string, unknown>;
  assert.strictEqual(fileRecord.name, 'cephalometric_plan.stl');
  assert.strictEqual(fileRecord.status, 'available');
  assert.strictEqual(fileRecord.checksumVerificationStatus, 'verified_server');

  // Step 5: Duplicate confirmation attempt -> 409 Conflict
  const dupConfirm = createMockReqRes({
    method: 'POST',
    query: { id: testCase.id },
    body: { sessionId },
  });
  await confirmHandler(dupConfirm.req, dupConfirm.res);
  assert.strictEqual(dupConfirm.getStatus(), 409);

  // Clean up test file
  if (fs.existsSync(localTarget)) {
    try {
      fs.unlinkSync(localTarget);
    } catch {
      // ignore
    }
  }
});

test('Storage API: Method restriction enforces POST only', async () => {
  const getReq = createMockReqRes({
    method: 'GET',
    query: { id: 'case-test-1' },
  });
  await uploadUrlHandler(getReq.req, getReq.res);
  assert.strictEqual(getReq.getStatus(), 405);

  const putReq = createMockReqRes({
    method: 'PUT',
    query: { id: 'case-test-1' },
  });
  await confirmHandler(putReq.req, putReq.res);
  assert.strictEqual(putReq.getStatus(), 405);
});

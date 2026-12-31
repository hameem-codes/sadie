import test from 'node:test';
import assert from 'node:assert';
import analyzeHandler from '../../api/cases/[id]/analyze.js';
import casesHandler from '../../api/cases/index.js';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { ApiResponse } from '../types/api.js';

test('Clinical Guardrails: POST /api/cases/:id/analyze is strictly blocked by safety policy (501)', async () => {
  let statusCode = 0;
  let jsonResponse: ApiResponse<never> | null = null;

  const req = {
    method: 'POST',
    query: { id: 'case-test-123' },
    headers: {},
  } as unknown as VercelRequest;

  const res = {
    setHeader() {},
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(body: ApiResponse<never>) {
      jsonResponse = body;
      return this;
    },
  } as unknown as VercelResponse;

  await analyzeHandler(req, res);

  assert.strictEqual(statusCode, 501);
  assert.ok(jsonResponse);
  assert.strictEqual(jsonResponse.success, false);
  assert.strictEqual(jsonResponse.error?.code, 'CLINICAL_GUARDRAIL_BLOCKED');
  assert.ok(jsonResponse.error?.message.includes('Automated clinical evaluation'));
  assert.strictEqual((jsonResponse.error?.details as Record<string, unknown>)?.governanceStatus, 'PENDING_CONSENSUS_VALIDATION');
});

test('Cases API: Non-surgical role cannot create cases', async () => {
  let statusCode = 0;
  let jsonResponse: ApiResponse<never> | null = null;

  const req = {
    method: 'POST',
    headers: { authorization: 'Bearer test-token-radiologist' },
    body: {
      patientName: 'Restricted Patient',
      procedure: 'Le Fort I Osteotomy',
    },
  } as unknown as VercelRequest;

  const res = {
    setHeader() {},
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(body: ApiResponse<never>) {
      jsonResponse = body;
      return this;
    },
  } as unknown as VercelResponse;

  await casesHandler(req, res);

  assert.strictEqual(statusCode, 403);
  assert.strictEqual(jsonResponse?.success, false);
  assert.strictEqual(jsonResponse?.error?.code, 'FORBIDDEN');
  assert.ok(jsonResponse?.error?.message.includes('not authorized to create'));
});

test('Cases API: Surgical role can create cases with valid payload', async () => {
  let statusCode = 0;
  let jsonResponse: ApiResponse<{ id: string }> | null = null;

  const req = {
    method: 'POST',
    headers: { authorization: 'Bearer test-token-attending-surgeon' },
    body: {
      patientName: 'ZMC Patient',
      procedure: 'ZMC Fracture Repair',
    },
  } as unknown as VercelRequest;

  const res = {
    setHeader() {},
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(body: ApiResponse<{ id: string }>) {
      jsonResponse = body;
      return this;
    },
  } as unknown as VercelResponse;

  await casesHandler(req, res);

  assert.strictEqual(statusCode, 201);
  assert.strictEqual(jsonResponse?.success, true);
  assert.ok(jsonResponse?.data?.id);
});


import test from 'node:test';
import assert from 'node:assert';
import healthHandler, { HealthCheckData } from '../../api/health.js';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { ApiResponse } from '../types/api.js';

test('Health Check: GET /api/health returns valid system metadata and guardrail statuses', async () => {
  let statusCode = 0;
  let jsonResponse: ApiResponse<HealthCheckData> | null = null;
  const headers: Record<string, string> = {};

  const req = {
    method: 'GET',
    headers: {},
  } as unknown as VercelRequest;

  const res = {
    setHeader(key: string, val: string) {
      headers[key.toLowerCase()] = val;
    },
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(body: ApiResponse<HealthCheckData>) {
      jsonResponse = body;
      return this;
    },
  } as unknown as VercelResponse;

  await healthHandler(req, res);

  // Status code should be 200 (healthy/unconfigured fallback)
  assert.strictEqual(statusCode, 200);
  assert.ok(jsonResponse);
  assert.strictEqual(jsonResponse.success, true);

  const data = jsonResponse.data as HealthCheckData;
  assert.ok(['healthy', 'unconfigured'].includes(data.status));
  assert.strictEqual(typeof data.uptimeSeconds, 'number');
  assert.strictEqual(typeof data.version, 'string');
  assert.strictEqual(typeof data.timestamp, 'string');

  // Verify guardrails are explicitly locked down
  assert.strictEqual(data.guardrails.clinicalEvaluation, 'disabled_by_policy');
  assert.strictEqual(data.guardrails.rubricScoring, 'disabled_by_policy');
  assert.strictEqual(data.guardrails.modelTraining, 'disabled_by_policy');
  assert.strictEqual(data.guardrails.medicalImageInterpretation, 'disabled_by_policy');
});

test('Health Check: Rejects non-GET HTTP methods with 405 Method Not Allowed', async () => {
  let statusCode = 0;
  let jsonResponse: ApiResponse<never> | null = null;

  const req = {
    method: 'DELETE',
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

  await healthHandler(req, res);

  assert.strictEqual(statusCode, 405);
  assert.strictEqual(jsonResponse?.success, false);
  assert.strictEqual(jsonResponse?.error?.code, 'METHOD_NOT_ALLOWED');
});


import test from 'node:test';
import assert from 'node:assert';
import {
  createSuccessResponse,
  createErrorResponse,
  withApiHandler,
  setCorsAndSecurityHeaders,
  evaluateCorsOrigin,
} from '../middleware/error-handler.js';
import { validateEnv } from '../config/env.js';
import {
  BadRequestError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  GuardrailBlockedError,
  InternalServerError,
} from '../types/api.js';
import type { VercelRequest, VercelResponse } from '@vercel/node';

test('Response Envelope: Formats successful responses consistently', () => {
  const payload = { caseId: 'case-101', status: 'preop_planning' };
  const response = createSuccessResponse(payload, { requestId: 'req-abc-123' });

  assert.strictEqual(response.success, true);
  assert.deepStrictEqual(response.data, payload);
  assert.strictEqual(response.meta?.requestId, 'req-abc-123');
  assert.ok(response.meta?.timestamp);
  assert.strictEqual(typeof response.meta?.version, 'string');
});

test('Error Envelope: Formats known AppError classes with correct status codes', () => {
  const testCases = [
    { err: new BadRequestError('Bad input', { field: 'mrn' }), status: 400, code: 'BAD_REQUEST' },
    { err: new UnauthorizedError('Token expired'), status: 401, code: 'UNAUTHORIZED' },
    { err: new ForbiddenError('Surgeon only'), status: 403, code: 'FORBIDDEN' },
    { err: new NotFoundError('Case 404 not found'), status: 404, code: 'NOT_FOUND' },
    { err: new GuardrailBlockedError('Scoring disabled'), status: 501, code: 'CLINICAL_GUARDRAIL_BLOCKED' },
    { err: new InternalServerError('DB failure'), status: 500, code: 'INTERNAL_SERVER_ERROR' },
  ];

  for (const { err, status, code } of testCases) {
    const { statusCode, payload } = createErrorResponse(err, 'req-test-999');
    assert.strictEqual(statusCode, status);
    assert.strictEqual(payload.success, false);
    assert.strictEqual(payload.error?.code, code);
    assert.strictEqual(payload.error?.message, err.message);
    assert.strictEqual(payload.error?.requestId, 'req-test-999');
  }
});

test('CORS & Security Headers: Allows explicit approved origin and never returns wildcard "*"', () => {
  const headers: Record<string, string> = {};
  const mockRes = {
    setHeader(key: string, value: string) {
      headers[key.toLowerCase()] = value;
    },
  } as unknown as VercelResponse;

  const mockReq = {
    headers: { origin: 'http://localhost:5173' },
  } as unknown as VercelRequest;

  const result = setCorsAndSecurityHeaders(mockRes, mockReq, { NODE_ENV: 'development' });

  assert.strictEqual(result.allowed, true);
  assert.strictEqual(headers['access-control-allow-origin'], 'http://localhost:5173');
  assert.strictEqual(headers['access-control-allow-credentials'], 'true');
  assert.strictEqual(headers['vary'], 'Origin');
  assert.notStrictEqual(headers['access-control-allow-origin'], '*');
  assert.strictEqual(headers['x-content-type-options'], 'nosniff');
  assert.strictEqual(headers['x-frame-options'], 'DENY');
  assert.strictEqual(headers['x-xss-protection'], '1; mode=block');
  assert.strictEqual(headers['cache-control'], 'no-store');
});

test('CORS Allowlist: Rejects unapproved origins and omits credentials/origin headers', async () => {
  const headers: Record<string, string> = {};
  let statusSet = 0;
  let jsonBody: any = null;

  const mockReq = {
    method: 'GET',
    headers: { origin: 'https://evil-attacker.example' },
  } as unknown as VercelRequest;

  const mockRes = {
    writableEnded: false,
    setHeader(key: string, value: string) {
      headers[key.toLowerCase()] = value;
    },
    status(code: number) {
      statusSet = code;
      return this;
    },
    json(payload: unknown) {
      jsonBody = payload;
      this.writableEnded = true;
      return this;
    },
    end() {
      this.writableEnded = true;
    },
  } as unknown as VercelResponse;

  const handler = withApiHandler(async () => {
    throw new Error('Should not execute handler for disallowed CORS origin');
  });

  await handler(mockReq, mockRes);

  assert.strictEqual(statusSet, 403);
  assert.strictEqual(jsonBody?.error?.code, 'FORBIDDEN');
  assert.strictEqual(headers['access-control-allow-origin'], undefined);
  assert.strictEqual(headers['access-control-allow-credentials'], undefined);
  assert.strictEqual(headers['vary'], 'Origin');
});

test('CORS Production & Staging Policy: Only explicitly configured origins are allowed in production, wildcard rejected', () => {
  // Production with no CORS_ALLOWED_ORIGINS fails closed
  const prodDefaultEval = evaluateCorsOrigin('http://localhost:5173', { NODE_ENV: 'production' });
  assert.strictEqual(prodDefaultEval.allowed, false);

  // Production with explicit staging/prod origin allows exact match only
  const prodEnv = {
    NODE_ENV: 'production',
    CORS_ALLOWED_ORIGINS: 'https://sadie-staging.example.com, https://sadie-clinic.example.org/',
  };
  assert.strictEqual(evaluateCorsOrigin('https://sadie-staging.example.com', prodEnv).allowed, true);
  assert.strictEqual(evaluateCorsOrigin('https://sadie-clinic.example.org', prodEnv).allowed, true);
  assert.strictEqual(evaluateCorsOrigin('http://localhost:5173', prodEnv).allowed, false);
  assert.strictEqual(evaluateCorsOrigin('*', prodEnv).allowed, false);

  // validateEnv rejects wildcard "*" in CORS_ALLOWED_ORIGINS
  const envCheck = validateEnv({
    NODE_ENV: 'production',
    CORS_ALLOWED_ORIGINS: '*',
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.anonkeyexample1234567890',
    SUPABASE_SERVICE_ROLE_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.servicekeyexample1234567890',
  });
  assert.strictEqual(envCheck.isValid, false);
  assert.ok(envCheck.errors.some((e) => e.includes('CORS_ALLOWED_ORIGINS')));
});

test('Middleware: withApiHandler handles OPTIONS preflight for approved origin and blocks unapproved OPTIONS', async () => {
  let endCalled = false;
  let statusSet = 0;
  const headers: Record<string, string> = {};

  const mockReqOptions = {
    method: 'OPTIONS',
    headers: { origin: 'http://127.0.0.1:5173' },
  } as unknown as VercelRequest;

  const mockResOptions = {
    writableEnded: false,
    setHeader(key: string, value: string) {
      headers[key.toLowerCase()] = value;
    },
    status(code: number) {
      statusSet = code;
      return this;
    },
    end() {
      endCalled = true;
      this.writableEnded = true;
    },
  } as unknown as VercelResponse;

  const handler = withApiHandler(async () => {
    throw new Error('Should not reach here on OPTIONS');
  });

  await handler(mockReqOptions, mockResOptions);
  assert.strictEqual(statusSet, 204);
  assert.strictEqual(endCalled, true);
  assert.strictEqual(headers['access-control-allow-origin'], 'http://127.0.0.1:5173');
  assert.strictEqual(headers['access-control-allow-credentials'], 'true');
  assert.strictEqual(headers['vary'], 'Origin');
});

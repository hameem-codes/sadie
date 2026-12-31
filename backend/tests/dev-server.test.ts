/**
 * ADRAB / SADIE Backend — Local Development Server Integration Tests
 *
 * Verifies that createDevApiServer() successfully:
 * 1. Enforces explicit CORS allowlist (never returns "*") and handles OPTIONS preflight.
 * 2. Rejects unapproved origins safely (403, no CORS allow headers).
 * 3. Preserves authenticated cross-origin requests from approved origins.
 * 4. Routes GET /api/health, GET /api/cases, and 404 fallback cleanly.
 */

import test from 'node:test';
import assert from 'node:assert';
import type { AddressInfo } from 'node:net';
import { createDevApiServer } from '../dev-server.js';

test('Dev Server: Handles CORS preflight and executes API route handlers', async (t) => {
  const server = createDevApiServer();
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  t.after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  await t.test('CORS OPTIONS preflight from approved origin returns 204 with exact origin and Vary: Origin', async () => {
    const res = await fetch(`${baseUrl}/api/cases`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5173',
      },
    });
    assert.strictEqual(res.status, 204);
    assert.strictEqual(res.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    assert.strictEqual(res.headers.get('access-control-allow-credentials'), 'true');
    assert.strictEqual(res.headers.get('vary'), 'Origin');
    assert.notStrictEqual(res.headers.get('access-control-allow-origin'), '*');
    assert.ok(res.headers.get('access-control-allow-methods')?.includes('GET'));
  });

  await t.test('CORS rejects unapproved origins on preflight and API requests without wildcard', async () => {
    const preflightRes = await fetch(`${baseUrl}/api/cases`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://untrusted.example.com',
      },
    });
    assert.strictEqual(preflightRes.status, 403);
    assert.strictEqual(preflightRes.headers.get('access-control-allow-origin'), null);
    assert.strictEqual(preflightRes.headers.get('access-control-allow-credentials'), null);

    const apiRes = await fetch(`${baseUrl}/api/cases`, {
      headers: {
        Origin: 'https://untrusted.example.com',
        Authorization: 'Bearer test-token-chief-surgeon',
      },
    });
    assert.strictEqual(apiRes.status, 403);
    assert.strictEqual(apiRes.headers.get('access-control-allow-origin'), null);
  });

  await t.test('GET /api/health responds with system status and guardrails', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers.get('access-control-allow-origin'), null);
    assert.strictEqual(res.headers.get('vary'), 'Origin');
    const json = await res.json();
    assert.strictEqual(json.success, true);
    assert.ok(json.data.status);
    assert.strictEqual(json.data.guardrails.clinicalEvaluation, 'disabled_by_policy');
  });

  await t.test('GET /api/cases preserves legitimate authenticated requests from approved origin', async () => {
    const res = await fetch(`${baseUrl}/api/cases`, {
      headers: {
        Origin: 'http://localhost:5173',
        Authorization: 'Bearer test-token-chief-surgeon',
      },
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    assert.strictEqual(res.headers.get('access-control-allow-credentials'), 'true');
    const json = await res.json();
    assert.strictEqual(json.success, true);
    assert.ok(Array.isArray(json.data));
    assert.ok(json.data.length > 0);
  });

  await t.test('GET /api/unknown-endpoint returns structured 404 JSON', async () => {
    const res = await fetch(`${baseUrl}/api/unknown-endpoint`);
    assert.strictEqual(res.status, 404);
    const json = await res.json();
    assert.strictEqual(json.success, false);
    assert.strictEqual(json.error.code, 'NOT_FOUND');
  });
});

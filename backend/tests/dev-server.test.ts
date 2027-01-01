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
import { createDevApiServer, registerGracefulShutdown } from '../dev-server.js';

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

  await t.test('Oversized request body returns HTTP 413 PAYLOAD_TOO_LARGE', async () => {
    const limitedServer = createDevApiServer({ ...process.env, API_MAX_BODY_BYTES: '1024' });
    await new Promise<void>((resolve) => limitedServer.listen(0, '127.0.0.1', () => resolve()));
    const limitedAddr = limitedServer.address() as AddressInfo;
    try {
      const largePayload = JSON.stringify({ padding: 'x'.repeat(2048) });
      const res = await fetch(`http://127.0.0.1:${limitedAddr.port}/api/cases`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token-chief-surgeon',
        },
        body: largePayload,
      });
      assert.strictEqual(res.status, 413);
      const json = await res.json();
      assert.strictEqual(json.success, false);
      assert.strictEqual(json.error.code, 'PAYLOAD_TOO_LARGE');
    } finally {
      await new Promise<void>((resolve, reject) => limitedServer.close((err) => (err ? reject(err) : resolve())));
    }
  });

  await t.test('Direct local-disk upload route is rejected in production and supabase storage modes', async () => {
    const prodServer = createDevApiServer({ ...process.env, NODE_ENV: 'production' });
    const supaServer = createDevApiServer({ ...process.env, NODE_ENV: 'test', STORAGE_PROVIDER: 'supabase' });
    await new Promise<void>((resolve) => prodServer.listen(0, '127.0.0.1', () => resolve()));
    await new Promise<void>((resolve) => supaServer.listen(0, '127.0.0.1', () => resolve()));
    const prodPort = (prodServer.address() as AddressInfo).port;
    const supaPort = (supaServer.address() as AddressInfo).port;
    try {
      const prodRes = await fetch(`http://127.0.0.1:${prodPort}/api/cases/case-101/files/upload-direct?sessionId=s1&token=t1`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: Buffer.from('synthetic-bytes'),
      });
      assert.strictEqual(prodRes.status, 403);
      const prodJson = await prodRes.json();
      assert.strictEqual(prodJson.success, false);
      assert.strictEqual(prodJson.error.code, 'LOCAL_UPLOAD_DISABLED');

      const supaRes = await fetch(`http://127.0.0.1:${supaPort}/api/cases/case-101/files/upload-direct?sessionId=s1&token=t1`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: Buffer.from('synthetic-bytes'),
      });
      assert.strictEqual(supaRes.status, 403);
      const supaJson = await supaRes.json();
      assert.strictEqual(supaJson.error.code, 'LOCAL_UPLOAD_DISABLED');
    } finally {
      await new Promise<void>((resolve, reject) => prodServer.close((err) => (err ? reject(err) : resolve())));
      await new Promise<void>((resolve, reject) => supaServer.close((err) => (err ? reject(err) : resolve())));
    }
  });
});

test('Dev Server: registerGracefulShutdown closes HTTP server cleanly', async () => {
  const server = createDevApiServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));

  let exitCode: number | null = null;
  const shutdown = registerGracefulShutdown(server, {
    timeoutMs: 2000,
    onExit: (code) => {
      exitCode = code;
    },
  });

  await new Promise<void>((resolve) => {
    shutdown('SIGTERM');
    const check = setInterval(() => {
      if (exitCode !== null) {
        clearInterval(check);
        resolve();
      }
    }, 10);
  });

  assert.strictEqual(exitCode, 0);
  assert.strictEqual(server.listening, false);
});

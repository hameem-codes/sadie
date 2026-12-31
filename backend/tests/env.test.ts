import test from 'node:test';
import assert from 'node:assert';
import {
  validateEnv,
  getClientSafeEnv,
  assertServerSide,
  resetCachedEnv,
} from '../config/env.js';

test('Environment Validation: Validates a complete production configuration', () => {
  resetCachedEnv();
  const raw = {
    NODE_ENV: 'production',
    PORT: '8080',
    SUPABASE_URL: 'https://example-craniofacial.supabase.co',
    SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.anonkeyexample1234567890',
    SUPABASE_SERVICE_ROLE_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.servicekeyexample1234567890',
    DATABASE_URL: 'postgresql://postgres:pass@db.example-craniofacial.supabase.co:5432/postgres',
    APP_VERSION: '2.0.0',
  };

  const result = validateEnv(raw);
  assert.strictEqual(result.isValid, true);
  assert.strictEqual(result.isConfigured, true);
  assert.strictEqual(result.errors.length, 0);
  assert.strictEqual(result.values.PORT, 8080);
  assert.strictEqual(result.values.NODE_ENV, 'production');
  assert.strictEqual(result.values.APP_VERSION, '2.0.0');
});

test('Environment Validation: Flags unconfigured credentials in development/test gracefully', () => {
  resetCachedEnv();
  const raw = {
    NODE_ENV: 'test',
    PORT: '3000',
  };

  const result = validateEnv(raw);
  assert.strictEqual(result.isValid, true); // Valid because in test mode unconfigured is a warning, not fatal error
  assert.strictEqual(result.isConfigured, false);
  assert.strictEqual(result.warnings.length > 0, true);
});

test('Environment Validation: Flags invalid URL and key formats in production', () => {
  resetCachedEnv();
  const raw = {
    NODE_ENV: 'production',
    PORT: '999999', // Invalid port
    SUPABASE_URL: 'not-a-valid-url',
    SUPABASE_ANON_KEY: 'short',
    SUPABASE_SERVICE_ROLE_KEY: 'short',
  };

  const result = validateEnv(raw);
  assert.strictEqual(result.isValid, false);
  assert.strictEqual(result.errors.length >= 3, true);
  assert.ok(result.errors.some((e) => e.includes('PORT')));
  assert.ok(result.errors.some((e) => e.includes('URL')));
  assert.ok(result.errors.some((e) => e.includes('too short')));
});

test('Security Invariant: Service role key and database URL must never be leaked to client safe env', () => {
  const serverEnv = {
    NODE_ENV: 'production' as const,
    PORT: 3000,
    SUPABASE_URL: 'https://test.supabase.co',
    SUPABASE_ANON_KEY: 'anon-key-valid-length-12345',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-super-secret-key-98765',
    DATABASE_URL: 'postgresql://admin:supersecret@db.supabase.co:5432/postgres',
    APP_VERSION: '1.0.0',
    IS_CONFIGURED: true,
  };

  const clientSafe = getClientSafeEnv(serverEnv);

  assert.strictEqual(clientSafe.SUPABASE_URL, 'https://test.supabase.co');
  assert.strictEqual(clientSafe.SUPABASE_ANON_KEY, 'anon-key-valid-length-12345');
  assert.strictEqual('SUPABASE_SERVICE_ROLE_KEY' in clientSafe, false);
  assert.strictEqual('DATABASE_URL' in clientSafe, false);
});

test('Security Invariant: assertServerSide passes in Node runtime', () => {
  assert.doesNotThrow(() => {
    assertServerSide();
  });
});


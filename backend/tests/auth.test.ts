import test from 'node:test';
import assert from 'node:assert';
import {
  extractBearerToken,
  hasRequiredRole,
  requireAuth,
  requireRole,
  ALL_ROLES,
  SURGICAL_ROLES,
  ADMIN_ROLES,
} from '../middleware/auth.js';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { UnauthorizedError, ForbiddenError } from '../types/api.js';

test('Auth: extractBearerToken parses headers accurately', () => {
  const validReq = {
    headers: { authorization: 'Bearer my-jwt-token-xyz' },
  } as unknown as VercelRequest;
  assert.strictEqual(extractBearerToken(validReq), 'my-jwt-token-xyz');

  const lowerReq = {
    headers: { authorization: 'bearer lowercase-bearer-123' },
  } as unknown as VercelRequest;
  assert.strictEqual(extractBearerToken(lowerReq), 'lowercase-bearer-123');

  const basicReq = {
    headers: { authorization: 'Basic dXNlcjpwYXNz' },
  } as unknown as VercelRequest;
  assert.strictEqual(extractBearerToken(basicReq), null);

  const emptyReq = { headers: {} } as unknown as VercelRequest;
  assert.strictEqual(extractBearerToken(emptyReq), null);
});

test('Auth: Role authorization matrix respects surgical hierarchy', () => {
  const chief = {
    id: 'u1',
    email: 'chief@hospital.org',
    name: 'Dr. Sarah Lin',
    role: 'Chief Surgeon' as const,
    isActive: true,
  };
  const resident = {
    id: 'u2',
    email: 'resident@hospital.org',
    name: 'Dr. John Doe',
    role: 'Junior Resident' as const,
    isActive: true,
  };
  const radiologist = {
    id: 'u3',
    email: 'rad@hospital.org',
    name: 'Dr. Alice Smith',
    role: 'Radiologist' as const,
    isActive: true,
  };

  // Chief has surgical and admin privileges
  assert.strictEqual(hasRequiredRole(chief, SURGICAL_ROLES), true);
  assert.strictEqual(hasRequiredRole(chief, ADMIN_ROLES), true);
  assert.strictEqual(hasRequiredRole(chief, ALL_ROLES), true);

  // Junior resident has general clinical role, but NOT core surgical or admin
  assert.strictEqual(hasRequiredRole(resident, SURGICAL_ROLES), false);
  assert.strictEqual(hasRequiredRole(resident, ADMIN_ROLES), false);
  assert.strictEqual(hasRequiredRole(resident, ALL_ROLES), true);

  // Radiologist has diagnostic role, but NOT surgical
  assert.strictEqual(hasRequiredRole(radiologist, SURGICAL_ROLES), false);
});

test('Auth Middleware: requireAuth rejects requests missing authorization', async () => {
  const req = { headers: {} } as unknown as VercelRequest;
  const res = {} as unknown as VercelResponse;

  const protectedHandler = requireAuth(async () => 'success');

  await assert.rejects(
    async () => {
      await protectedHandler(req, res);
    },
    (err: unknown) => {
      assert.ok(err instanceof UnauthorizedError);
      assert.ok(err.message.includes('Missing or malformed Authorization header'));
      return true;
    }
  );
});

test('Auth Middleware: requireRole rejects non-authorized clinical roles', async () => {
  // Test token with junior resident role
  const req = {
    headers: { authorization: 'Bearer test-token-junior-resident' },
  } as unknown as VercelRequest;
  const res = {} as unknown as VercelResponse;

  const surgicalHandler = requireRole(SURGICAL_ROLES, async () => 'surgical_success');

  await assert.rejects(
    async () => {
      await surgicalHandler(req, res);
    },
    (err: unknown) => {
      assert.ok(err instanceof ForbiddenError);
      assert.ok(err.message.includes('Access denied'));
      return true;
    }
  );
});

test('Auth Middleware: requireRole permits authorized surgical roles', async () => {
  const req = {
    headers: { authorization: 'Bearer test-token-chief-surgeon' },
  } as unknown as VercelRequest;
  const res = {} as unknown as VercelResponse;

  const surgicalHandler = requireRole(SURGICAL_ROLES, async (_req, _res, user) => {
    return `authorized for ${user.name}`;
  });

  const result = await surgicalHandler(req, res);
  assert.strictEqual(result, 'authorized for Test CHIEF-SURGEON');
});

test('Auth Middleware: Rejects arbitrary non-test tokens when Supabase is unconfigured in test environment', async () => {
  const req = {
    headers: { authorization: 'Bearer untrusted-forged-token-abc-123' },
  } as unknown as VercelRequest;
  const res = {} as unknown as VercelResponse;

  const protectedHandler = requireAuth(async () => 'should_not_reach');

  await assert.rejects(
    async () => {
      await protectedHandler(req, res);
    },
    (err: unknown) => {
      // Must reject unconfigured live token attempt with UnauthorizedError
      assert.ok(err instanceof UnauthorizedError);
      assert.ok((err as UnauthorizedError).message.includes('Authentication verification failed'));
      return true;
    }
  );
});



/**
 * ADRAB / SADIE Backend — Authentication & Authorization Foundations
 *
 * Implements JWT Bearer token validation, Supabase Auth integration,
 * profile retrieval, and Role-Based Access Control (RBAC) across clinical roles.
 */

import crypto from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  AuthUser,
  UserRole,
  UnauthorizedError,
  ForbiddenError,
} from '../types/api.js';
import { getServerEnv } from '../config/env.js';
import { getSupabaseAdminClient } from '../db/client.js';

export const ALL_ROLES: UserRole[] = [
  'Chief Surgeon',
  'Attending Surgeon',
  'Fellow',
  'Senior Resident',
  'Junior Resident',
  'Radiologist',
  'Clinical Research Coordinator',
  'Data Administrator',
];

export const SURGICAL_ROLES: UserRole[] = [
  'Chief Surgeon',
  'Attending Surgeon',
  'Fellow',
  'Senior Resident',
];

export const ADMIN_ROLES: UserRole[] = [
  'Chief Surgeon',
  'Data Administrator',
];

/**
 * Extracts the Bearer token from the HTTP Authorization header
 */
export function extractBearerToken(req: VercelRequest): string | null {
  const authHeader = req.headers.authorization || req.headers.Authorization;
  if (!authHeader || typeof authHeader !== 'string') {
    return null;
  }
  const parts = authHeader.trim().split(/\s+/);
  if (parts.length === 2 && parts[0].toLowerCase() === 'bearer') {
    return parts[1];
  }
  return null;
}

/**
 * Validates a token and returns the authenticated user and clinical profile
 */
export async function authenticateRequest(req: VercelRequest): Promise<AuthUser> {
  const token = extractBearerToken(req);
  if (!token) {
    throw new UnauthorizedError('Missing or malformed Authorization header. Expected "Bearer <token>".');
  }

  const env = getServerEnv();

  // Production security invariant: Test tokens are strictly prohibited in production
  if (env.NODE_ENV === 'production' && token.startsWith('test-token-')) {
    throw new UnauthorizedError('Test tokens are strictly prohibited in production environments.');
  }

  // Handle simulated deactivated/suspended test tokens in non-production
  if (token.startsWith('test-token-')) {
    const roleStr = token.replace('test-token-', '');
    if (roleStr === 'suspended' || roleStr === 'deactivated') {
      throw new ForbiddenError('User account is deactivated. Contact a Data Administrator.');
    }

    // Test / unconfigured development fallback: Allow mock test tokens
    if (!env.IS_CONFIGURED || env.NODE_ENV === 'test' || env.NODE_ENV === 'development') {
      const validRole = ALL_ROLES.find((r) => r.toLowerCase().replace(/\s+/g, '-') === roleStr);
      return {
        id: `usr-test-${roleStr}`,
        email: `${roleStr}@hospital.org`,
        name: `Test ${roleStr.toUpperCase()}`,
        role: validRole || 'Attending Surgeon',
        department: 'Craniofacial Surgery',
        isActive: true,
      };
    }
  }

  // Production / live Supabase Auth validation
  try {
    const admin = getSupabaseAdminClient();
    const { data: authData, error: authError } = await admin.auth.getUser(token);

    if (authError || !authData.user) {
      throw new UnauthorizedError('Invalid or expired authentication token.', authError?.message);
    }

    // Retrieve clinical profile from profiles table
    const { data: profileData, error: profileError } = await admin
      .from('profiles')
      .select('id, email, name, role, department, active')
      .eq('id', authData.user.id)
      .single();

    if (profileError || !profileData) {
      // Fallback to metadata if profile row has not yet synchronized
      const metadata = authData.user.user_metadata || {};
      return {
        id: authData.user.id,
        email: authData.user.email || 'unknown@hospital.org',
        name: metadata.name || 'Clinical User',
        role: (metadata.role as UserRole) || 'Attending Surgeon',
        department: metadata.department,
        isActive: true,
      };
    }

    if (!profileData.active) {
      throw new ForbiddenError('User account is deactivated. Contact a Data Administrator.');
    }

    return {
      id: profileData.id,
      email: profileData.email || authData.user.email || '',
      name: profileData.name || 'Clinical User',
      role: profileData.role as UserRole,
      department: profileData.department,
      isActive: profileData.active,
    };
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      throw error;
    }
    throw new UnauthorizedError('Authentication verification failed.', error instanceof Error ? error.message : String(error));
  }
}

/**
 * Checks whether a user possesses one of the allowed roles
 */
export function hasRequiredRole(user: AuthUser, allowedRoles: UserRole[]): boolean {
  return allowedRoles.includes(user.role);
}

/**
 * Middleware higher-order function: requires an authenticated user
 */
export function requireAuth<T>(
  handler: (req: VercelRequest, res: VercelResponse, user: AuthUser) => Promise<T> | T
) {
  return async (req: VercelRequest, res: VercelResponse): Promise<T> => {
    const user = await authenticateRequest(req);
    if (!user.isActive) {
      throw new ForbiddenError('User account is deactivated. Contact a Data Administrator.');
    }
    return handler(req, res, user);
  };
}

/**
 * Middleware higher-order function: requires an authenticated user with a specific role
 */
export function requireRole<T>(
  allowedRoles: UserRole[],
  handler: (req: VercelRequest, res: VercelResponse, user: AuthUser) => Promise<T> | T
) {
  return async (req: VercelRequest, res: VercelResponse): Promise<T> => {
    const user = await authenticateRequest(req);
    if (!hasRequiredRole(user, allowedRoles)) {
      throw new ForbiddenError(
        `Access denied. Role "${user.role}" does not have required permissions. Required: [${allowedRoles.join(', ')}]`
      );
    }
    return handler(req, res, user);
  };
}

const DEV_IMAGING_WORKER_FALLBACK_SECRET = 'adrab-dev-imaging-worker-secret-not-for-prod';

/**
 * Resolves the shared secret used by the isolated 3D Slicer worker container.
 * In production, IMAGING_WORKER_SECRET must be explicitly configured (>= 24 chars).
 */
export function resolveImagingWorkerSecret(): string {
  const configured = process.env.IMAGING_WORKER_SECRET?.trim() || getServerEnv().IMAGING_WORKER_SECRET;
  const nodeEnv = (process.env.NODE_ENV || getServerEnv().NODE_ENV || 'development').toLowerCase();

  if (configured && configured.length >= 24) {
    return configured;
  }

  if (nodeEnv === 'production') {
    throw new UnauthorizedError('Imaging worker authentication is unconfigured in production.');
  }

  return configured || DEV_IMAGING_WORKER_FALLBACK_SECRET;
}

/**
 * Timing-safe SHA-256 comparison of two credential tokens.
 */
export function timingSafeTokenMatch(presented: string, expected: string): boolean {
  if (!presented || !expected) return false;
  const a = crypto.createHash('sha256').update(presented).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

/**
 * Hashes a single-use per-attempt worker callback token for database storage.
 */
export function hashCallbackToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Verifies a presented callback token against the stored SHA-256 hex digest.
 */
export function verifyCallbackTokenHash(presentedToken: string, expectedSha256Hex?: string): boolean {
  if (!presentedToken || !expectedSha256Hex) return false;
  const actualHex = hashCallbackToken(presentedToken);
  if (actualHex.length !== expectedSha256Hex.length) return false;
  return crypto.timingSafeEqual(Buffer.from(actualHex, 'hex'), Buffer.from(expectedSha256Hex, 'hex'));
}

/**
 * Authenticates worker control requests (such as claiming jobs) via Bearer IMAGING_WORKER_SECRET.
 * Never accepts clinical user tokens or test-token-* bypasses.
 */
export function authenticateWorkerRequest(req: VercelRequest): string {
  const token = extractBearerToken(req);
  if (!token || token.startsWith('test-token-')) {
    throw new UnauthorizedError('Missing or invalid worker Bearer credential.');
  }

  const expected = resolveImagingWorkerSecret();
  if (!timingSafeTokenMatch(token, expected)) {
    throw new UnauthorizedError('Worker authentication failed.');
  }

  return token;
}


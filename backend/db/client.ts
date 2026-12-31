/**
 * ADRAB / SADIE Backend — Supabase Database Client
 *
 * Implements server-side Supabase client initialization.
 * Enforces strict isolation of the SUPABASE_SERVICE_ROLE_KEY.
 * Provides user-scoped clients respecting Row-Level Security (RLS).
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { getServerEnv, assertServerSide } from '../config/env.js';
import { AppError } from '../types/api.js';

let adminClientInstance: SupabaseClient | null = null;

/**
 * Returns an administrative Supabase client using SUPABASE_SERVICE_ROLE_KEY.
 * FOR SERVER-SIDE USE ONLY.
 * Bypasses RLS to perform administrative tasks (e.g. user provisioning, audit logging).
 */
export function getSupabaseAdminClient(): SupabaseClient {
  assertServerSide();
  const env = getServerEnv();

  if (!env.IS_CONFIGURED || !env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new AppError(
      'Supabase server-side client is not configured. SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.',
      503,
      'DATABASE_UNCONFIGURED'
    );
  }

  if (!adminClientInstance) {
    adminClientInstance = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }

  return adminClientInstance;
}

/**
 * Returns a user-scoped Supabase client initialized with SUPABASE_ANON_KEY
 * and optional user JWT for Row-Level Security (RLS) enforcement.
 */
export function getSupabaseUserClient(accessToken?: string): SupabaseClient {
  assertServerSide();
  const env = getServerEnv();

  if (!env.IS_CONFIGURED || !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
    throw new AppError(
      'Supabase user client is not configured. SUPABASE_URL and SUPABASE_ANON_KEY are required.',
      503,
      'DATABASE_UNCONFIGURED'
    );
  }

  const options: Parameters<typeof createClient>[2] = {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  };

  if (accessToken) {
    options.global = {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    };
  }

  return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, options);
}

/**
 * Checks database connectivity status.
 * Returns { configured: boolean, connected: boolean, latencyMs?: number, error?: string }
 */
export async function checkDatabaseHealth(): Promise<{
  configured: boolean;
  connected: boolean;
  latencyMs?: number;
  error?: string;
}> {
  const env = getServerEnv();
  if (!env.IS_CONFIGURED || !env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return {
      configured: false,
      connected: false,
      error: 'Supabase credentials are not configured in environment variables.',
    };
  }

  const startTime = Date.now();
  try {
    const admin = getSupabaseAdminClient();
    // Simple query to verify connectivity (checking pg connection or auth health)
    const { error } = await admin.from('profiles').select('id', { count: 'exact', head: true });
    const latencyMs = Date.now() - startTime;

    if (error && error.code !== 'PGRST116') {
      return {
        configured: true,
        connected: false,
        latencyMs,
        error: error.message,
      };
    }

    return {
      configured: true,
      connected: true,
      latencyMs,
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      latencyMs: Date.now() - startTime,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Reset client singleton (used during tests)
 */
export function resetAdminClient(): void {
  adminClientInstance = null;
}


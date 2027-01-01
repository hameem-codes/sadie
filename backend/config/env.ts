/**
 * ADRAB / SADIE Backend — Environment Variable Configuration & Validation
 *
 * Enforces strict validation of all server-side environment variables,
 * keeps service-role secrets server-side, and prevents accidental leakage
 * to the browser client.
 */

import { loadStrictPostgresTlsConfig } from './postgres-tls.js';

export interface ServerEnv {
  NODE_ENV: 'development' | 'production' | 'test';
  PORT: number;
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  SUPABASE_STORAGE_BUCKET?: string;
  SUPABASE_TUS_ENDPOINT?: string;
  STORAGE_PROVIDER?: 'local' | 'supabase';
  STORAGE_PLAN_TIER?: 'free' | 'pro' | 'team' | 'enterprise';
  STORAGE_MAX_FILE_SIZE_BYTES?: number;
  STORAGE_RESUMABLE_THRESHOLD_BYTES?: number;
  LIVE_CLOUD_STORAGE_TESTS?: boolean;
  TEST_LIVE_SUPABASE_URL?: string;
  TEST_LIVE_SUPABASE_SERVICE_KEY?: string;
  TEST_LIVE_STORAGE_BUCKET?: string;
  DATABASE_URL?: string;
  PGSSLROOTCERT?: string;
  DATABASE_SSL_CA_PATH?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL: string;
  GEMINI_TIMEOUT_MS: number;
  GEMINI_MAX_OUTPUT_TOKENS: number;
  GEMINI_MAX_RETRIES: number;
  LIVE_GEMINI_TESTS?: boolean;
  APP_VERSION: string;
  CORS_ALLOWED_ORIGINS?: string[];
  IMAGING_WORKER_SECRET?: string;
  IS_CONFIGURED: boolean;
}

export const DEFAULT_DEV_CORS_ORIGINS: string[] = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
];

/**
 * Normalizes a single HTTP/HTTPS origin string (e.g. "https://app.example.com/" -> "https://app.example.com").
 * Rejects wildcards ("*"), non-HTTP(S) schemes, and malformed values.
 */
export function normalizeCorsOrigin(rawOrigin: string): string | null {
  const trimmed = rawOrigin.trim();
  if (!trimmed || trimmed === '*' || trimmed === 'null') {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Resolves the explicit CORS origin allowlist from environment variables.
 * - Production: accepts ONLY explicitly configured CORS_ALLOWED_ORIGINS (fail-closed if empty).
 * - Development/Test: uses explicit CORS_ALLOWED_ORIGINS when provided, or defaults to local dev origins.
 * - Wildcard "*" is always rejected.
 */
export function resolveCorsAllowedOrigins(rawEnv: Record<string, string | undefined> = process.env): {
  origins: string[];
  errors: string[];
  warnings: string[];
} {
  const errors: string[] = [];
  const warnings: string[] = [];
  const nodeEnv = (rawEnv.NODE_ENV || 'development').toLowerCase();
  const isProd = nodeEnv === 'production';

  const rawList = rawEnv.CORS_ALLOWED_ORIGINS?.trim();
  const parsedOrigins: string[] = [];

  if (rawList) {
    for (const entry of rawList.split(',')) {
      const trimmed = entry.trim();
      if (!trimmed) continue;
      if (trimmed === '*') {
        errors.push('Wildcard "*" is forbidden in CORS_ALLOWED_ORIGINS.');
        continue;
      }
      const normalized = normalizeCorsOrigin(trimmed);
      if (!normalized) {
        errors.push(`Invalid origin "${trimmed}" in CORS_ALLOWED_ORIGINS.`);
        continue;
      }
      if (!parsedOrigins.includes(normalized)) {
        parsedOrigins.push(normalized);
      }
    }
  }

  if (isProd) {
    if (parsedOrigins.length === 0) {
      warnings.push('CORS_ALLOWED_ORIGINS is empty in production; cross-origin browser requests will be rejected.');
    }
    return { origins: parsedOrigins, errors, warnings };
  }

  // Non-production: respect explicit CORS_ALLOWED_ORIGINS if configured; otherwise allow local dev origins
  if (rawList !== undefined && rawList.length > 0) {
    return { origins: parsedOrigins, errors, warnings };
  }

  return { origins: [...DEFAULT_DEV_CORS_ORIGINS], errors, warnings };
}

export interface ClientSafeEnv {
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  APP_VERSION: string;
  NODE_ENV: 'development' | 'production' | 'test';
}

export interface EnvValidationResult {
  isValid: boolean;
  isConfigured: boolean;
  errors: string[];
  warnings: string[];
  values: ServerEnv;
}

/**
 * Validates a URL string
 */
function isValidUrl(urlString: string): boolean {
  try {
    const url = new URL(urlString);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Validates whether the given string looks like a JWT or non-empty key
 */
function isValidKey(key: string): boolean {
  return typeof key === 'string' && key.trim().length >= 16;
}

/**
 * Validates server environment variables from process.env or a custom dictionary
 */
export function validateEnv(rawEnv: Record<string, string | undefined> = process.env): EnvValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const nodeEnv = (rawEnv.NODE_ENV || 'development').toLowerCase();
  const validNodeEnvs = ['development', 'production', 'test'];
  const sanitizedNodeEnv = validNodeEnvs.includes(nodeEnv)
    ? (nodeEnv as ServerEnv['NODE_ENV'])
    : 'development';

  if (!validNodeEnvs.includes(nodeEnv)) {
    warnings.push(`Unrecognized NODE_ENV "${rawEnv.NODE_ENV}". Defaulting to "development".`);
  }

  const port = parseInt(rawEnv.PORT || '3000', 10);
  if (isNaN(port) || port <= 0 || port > 65535) {
    errors.push(`Invalid PORT "${rawEnv.PORT}". Must be an integer between 1 and 65535.`);
  }

  const appVersion = rawEnv.APP_VERSION || '1.0.0';
  const supabaseUrl = rawEnv.SUPABASE_URL?.trim();
  const supabaseAnonKey = rawEnv.SUPABASE_ANON_KEY?.trim();
  const supabaseServiceRoleKey = rawEnv.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const databaseUrl = rawEnv.DATABASE_URL?.trim();
  const pgSslRootCert = rawEnv.PGSSLROOTCERT?.trim() || undefined;
  const databaseSslCaPath = rawEnv.DATABASE_SSL_CA_PATH?.trim() || undefined;

  if (pgSslRootCert) {
    try {
      loadStrictPostgresTlsConfig({ sslCaPath: pgSslRootCert }, rawEnv);
    } catch (err: any) {
      errors.push(`PGSSLROOTCERT validation failed: ${err?.message || 'invalid CA certificate'}`);
    }
  }
  if (databaseSslCaPath) {
    try {
      loadStrictPostgresTlsConfig({ sslCaPath: databaseSslCaPath }, rawEnv);
    } catch (err: any) {
      errors.push(`DATABASE_SSL_CA_PATH validation failed: ${err?.message || 'invalid CA certificate'}`);
    }
  }

  // Check Supabase configuration
  const hasUrl = !!supabaseUrl;
  const hasAnon = !!supabaseAnonKey;
  const hasService = !!supabaseServiceRoleKey;

  const isConfigured = hasUrl && hasAnon && hasService;

  if (isConfigured) {
    if (!isValidUrl(supabaseUrl)) {
      errors.push(`SUPABASE_URL "${supabaseUrl}" is not a valid HTTP/HTTPS URL.`);
    }
    if (!isValidKey(supabaseAnonKey)) {
      errors.push('SUPABASE_ANON_KEY is too short or malformed.');
    }
    if (!isValidKey(supabaseServiceRoleKey)) {
      errors.push('SUPABASE_SERVICE_ROLE_KEY is too short or malformed.');
    }
  } else {
    // Only an error in production; in test/dev, it is tracked as a warning and flagged as unconfigured
    if (sanitizedNodeEnv === 'production') {
      if (!hasUrl) errors.push('SUPABASE_URL is required in production.');
      if (!hasAnon) errors.push('SUPABASE_ANON_KEY is required in production.');
      if (!hasService) errors.push('SUPABASE_SERVICE_ROLE_KEY is required in production.');
    } else {
      warnings.push(
        'Supabase credentials not fully configured. Backend will operate in unconfigured/mock fallback mode.'
      );
    }
  }

  // Safety check: ensure service role key is not identical to anon key
  if (hasAnon && hasService && supabaseAnonKey === supabaseServiceRoleKey) {
    errors.push('SUPABASE_SERVICE_ROLE_KEY must not be identical to SUPABASE_ANON_KEY.');
  }

  const geminiApiKey = rawEnv.GEMINI_API_KEY?.trim() || undefined;
  const geminiModel = rawEnv.GEMINI_MODEL?.trim() || 'gemini-3.8-flash';
  const rawGeminiTimeout = parseInt(rawEnv.GEMINI_TIMEOUT_MS || '90000', 10);
  const geminiTimeoutMs = !isNaN(rawGeminiTimeout) && rawGeminiTimeout > 0 ? rawGeminiTimeout : 90000;
  const rawGeminiMaxTokens = parseInt(rawEnv.GEMINI_MAX_OUTPUT_TOKENS || '1024', 10);
  const geminiMaxOutputTokens = !isNaN(rawGeminiMaxTokens) && rawGeminiMaxTokens > 0 ? rawGeminiMaxTokens : 1024;
  const rawGeminiMaxRetries = parseInt(rawEnv.GEMINI_MAX_RETRIES || '2', 10);
  const geminiMaxRetries = !isNaN(rawGeminiMaxRetries) && rawGeminiMaxRetries >= 0 && rawGeminiMaxRetries <= 5 ? rawGeminiMaxRetries : 2;
  const liveGeminiTests = rawEnv.LIVE_GEMINI_TESTS?.trim().toLowerCase() === 'true';
  const supabaseStorageBucket = rawEnv.SUPABASE_STORAGE_BUCKET?.trim() || 'case-files';
  const supabaseTusEndpoint = rawEnv.SUPABASE_TUS_ENDPOINT?.trim() || undefined;
  if (supabaseTusEndpoint && !isValidUrl(supabaseTusEndpoint)) {
    errors.push(`SUPABASE_TUS_ENDPOINT "${supabaseTusEndpoint}" is not a valid HTTP/HTTPS URL.`);
  }

  const storageProvider = (rawEnv.STORAGE_PROVIDER?.trim() === 'supabase' || rawEnv.STORAGE_PROVIDER?.trim() === 'local')
    ? (rawEnv.STORAGE_PROVIDER.trim() as 'local' | 'supabase')
    : undefined;

  const rawPlanTier = rawEnv.STORAGE_PLAN_TIER?.trim().toLowerCase();
  const storagePlanTier = (rawPlanTier === 'pro' || rawPlanTier === 'team' || rawPlanTier === 'enterprise')
    ? (rawPlanTier as 'pro' | 'team' | 'enterprise')
    : 'free';

  const rawMaxBytes = parseInt(rawEnv.STORAGE_MAX_FILE_SIZE_BYTES || '', 10);
  const storageMaxFileSizeBytes = (!isNaN(rawMaxBytes) && rawMaxBytes > 0) ? rawMaxBytes : undefined;

  const rawResumableThreshold = parseInt(rawEnv.STORAGE_RESUMABLE_THRESHOLD_BYTES || '', 10);
  const storageResumableThresholdBytes = (!isNaN(rawResumableThreshold) && rawResumableThreshold > 0) ? rawResumableThreshold : undefined;

  const liveCloudStorageTests = rawEnv.LIVE_CLOUD_STORAGE_TESTS?.trim().toLowerCase() === 'true';
  const testLiveSupabaseUrl = rawEnv.TEST_LIVE_SUPABASE_URL?.trim() || undefined;
  const testLiveSupabaseServiceKey = rawEnv.TEST_LIVE_SUPABASE_SERVICE_KEY?.trim() || undefined;
  const testLiveStorageBucket = rawEnv.TEST_LIVE_STORAGE_BUCKET?.trim() || undefined;

  const corsResolution = resolveCorsAllowedOrigins(rawEnv);
  errors.push(...corsResolution.errors);
  warnings.push(...corsResolution.warnings);

  const imagingWorkerSecret = rawEnv.IMAGING_WORKER_SECRET?.trim() || undefined;

  const values: ServerEnv = {
    NODE_ENV: sanitizedNodeEnv,
    PORT: isNaN(port) ? 3000 : port,
    SUPABASE_URL: supabaseUrl,
    SUPABASE_ANON_KEY: supabaseAnonKey,
    SUPABASE_SERVICE_ROLE_KEY: supabaseServiceRoleKey,
    SUPABASE_STORAGE_BUCKET: supabaseStorageBucket,
    SUPABASE_TUS_ENDPOINT: supabaseTusEndpoint,
    STORAGE_PROVIDER: storageProvider,
    STORAGE_PLAN_TIER: storagePlanTier,
    STORAGE_MAX_FILE_SIZE_BYTES: storageMaxFileSizeBytes,
    STORAGE_RESUMABLE_THRESHOLD_BYTES: storageResumableThresholdBytes,
    LIVE_CLOUD_STORAGE_TESTS: liveCloudStorageTests,
    TEST_LIVE_SUPABASE_URL: testLiveSupabaseUrl,
    TEST_LIVE_SUPABASE_SERVICE_KEY: testLiveSupabaseServiceKey,
    TEST_LIVE_STORAGE_BUCKET: testLiveStorageBucket,
    DATABASE_URL: databaseUrl,
    PGSSLROOTCERT: pgSslRootCert,
    DATABASE_SSL_CA_PATH: databaseSslCaPath,
    GEMINI_API_KEY: geminiApiKey,
    GEMINI_MODEL: geminiModel,
    GEMINI_TIMEOUT_MS: geminiTimeoutMs,
    GEMINI_MAX_OUTPUT_TOKENS: geminiMaxOutputTokens,
    GEMINI_MAX_RETRIES: geminiMaxRetries,
    LIVE_GEMINI_TESTS: liveGeminiTests,
    APP_VERSION: appVersion,
    CORS_ALLOWED_ORIGINS: corsResolution.origins,
    IMAGING_WORKER_SECRET: imagingWorkerSecret,
    IS_CONFIGURED: isConfigured && errors.length === 0,
  };

  return {
    isValid: errors.length === 0,
    isConfigured: values.IS_CONFIGURED,
    errors,
    warnings,
    values,
  };
}

/**
 * Returns the validated server environment.
 * Throws in production if configuration is invalid.
 */
let cachedEnv: ServerEnv | null = null;

export function getServerEnv(rawEnv: Record<string, string | undefined> = process.env): ServerEnv {
  if (cachedEnv && rawEnv === process.env) {
    return cachedEnv;
  }
  const result = validateEnv(rawEnv);
  if (!result.isValid && result.values.NODE_ENV === 'production') {
    throw new Error(`Invalid environment configuration: ${result.errors.join('; ')}`);
  }
  if (rawEnv === process.env) {
    cachedEnv = result.values;
  }
  return result.values;
}

/**
 * Resets the cached environment (used during tests)
 */
export function resetCachedEnv(): void {
  cachedEnv = null;
}

/**
 * Returns only client-safe environment variables.
 * Explicitly guards against leaking service-role keys or database credentials.
 */
export function getClientSafeEnv(serverEnv: ServerEnv = getServerEnv()): ClientSafeEnv {
  // Defensive assertion: ensure secret keys are strictly omitted
  const safe: ClientSafeEnv = {
    SUPABASE_URL: serverEnv.SUPABASE_URL,
    SUPABASE_ANON_KEY: serverEnv.SUPABASE_ANON_KEY,
    APP_VERSION: serverEnv.APP_VERSION,
    NODE_ENV: serverEnv.NODE_ENV,
  };

  if ('SUPABASE_SERVICE_ROLE_KEY' in (safe as Record<string, unknown>)) {
    throw new Error('SECURITY VIOLATION: SUPABASE_SERVICE_ROLE_KEY must never be exposed to the client!');
  }
  if ('DATABASE_URL' in (safe as Record<string, unknown>)) {
    throw new Error('SECURITY VIOLATION: DATABASE_URL must never be exposed to the client!');
  }
  if ('PGSSLROOTCERT' in (safe as Record<string, unknown>) || 'DATABASE_SSL_CA_PATH' in (safe as Record<string, unknown>)) {
    throw new Error('SECURITY VIOLATION: Server SSL CA paths must never be exposed to the client!');
  }
  if ('GEMINI_API_KEY' in (safe as Record<string, unknown>)) {
    throw new Error('SECURITY VIOLATION: GEMINI_API_KEY must never be exposed to the client!');
  }
  if ('IMAGING_WORKER_SECRET' in (safe as Record<string, unknown>)) {
    throw new Error('SECURITY VIOLATION: IMAGING_WORKER_SECRET must never be exposed to the client!');
  }

  return safe;
}

/**
 * Security assertion to ensure execution is server-side only
 */
export function assertServerSide(): void {
  if (typeof window !== 'undefined' || typeof document !== 'undefined') {
    throw new Error('SECURITY VIOLATION: Server-side module accessed from browser context!');
  }
}


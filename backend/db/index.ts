/**
 * ADRAB / SADIE Backend — Database Persistence Factory & Selection Engine
 *
 * Implements strict, fail-safe database driver selection between:
 * 1. Local development/test: Persistent SQLite (offline, zero-network).
 * 2. Production: Persistent PostgreSQL via Supabase client.
 *
 * MANDATORY FAIL-SAFE INVARIANT:
 * When running in production (or when DB_DRIVER=postgres is specified), the system
 * MUST use PostgreSQL. If PostgreSQL credentials are unconfigured or fail initialization,
 * the system MUST FAIL IMMEDIATELY with a 503 service-unavailable error.
 * SILENT FALLBACK TO SQLITE OR IN-MEMORY DATA IN PRODUCTION IS STRICTLY PROHIBITED.
 */

import { IDatabaseAdapter } from '../types/database.js';
import { CasesDatabase } from './cases-db.js';
import { PostgresDatabaseAdapter } from './postgres-adapter.js';
import { getServerEnv } from '../config/env.js';
import { AppError } from '../types/api.js';

export type DatabaseDriver = 'sqlite' | 'postgres';

export interface DatabaseFactoryOptions {
  forceDriver?: DatabaseDriver;
  dbPath?: string;
  allowTestFallback?: boolean;
}

let activeAdapterInstance: IDatabaseAdapter | null = null;

/**
 * Determines the intended database driver based on environment configuration
 */
export function resolveDatabaseDriver(forceDriver?: DatabaseDriver): DatabaseDriver {
  if (forceDriver) {
    return forceDriver;
  }

  const explicitDriver = process.env.DB_DRIVER?.toLowerCase();
  if (explicitDriver === 'postgres') return 'postgres';
  if (explicitDriver === 'sqlite') return 'sqlite';

  if (process.env.NODE_ENV === 'production') {
    return 'postgres';
  }

  return 'sqlite';
}

/**
 * Returns the appropriate database persistence adapter according to execution mode.
 * Enforces production fail-safe invariants.
 */
export function getDatabaseAdapter(options?: DatabaseFactoryOptions): IDatabaseAdapter {
  const driver = resolveDatabaseDriver(options?.forceDriver);

  // If a specific sqlite path is requested (e.g. for isolated test sqlite files)
  if (options?.dbPath && driver === 'sqlite') {
    return new CasesDatabase(options.dbPath);
  }

  if (driver === 'postgres') {
    let env;
    try {
      env = getServerEnv();
    } catch {
      throw new AppError(
        'Production persistence failure: PostgreSQL/Supabase is required in production mode, but credentials are unconfigured (SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY missing). Silent fallback to SQLite is strictly prohibited.',
        503,
        'DATABASE_UNCONFIGURED'
      );
    }

    // Production Invariant Check: Verify credentials before initializing
    if (!env.IS_CONFIGURED || !env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
      throw new AppError(
        'Production persistence failure: PostgreSQL/Supabase is required in production mode, but credentials are unconfigured (SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY missing). Silent fallback to SQLite is strictly prohibited.',
        503,
        'DATABASE_UNCONFIGURED'
      );
    }

    try {
      if (!activeAdapterInstance || activeAdapterInstance.driver !== 'postgres') {
        activeAdapterInstance = new PostgresDatabaseAdapter();
      }
      return activeAdapterInstance;
    } catch (err) {
      // Re-throw with clear message
      if (err instanceof AppError) throw err;
      throw new AppError(
        `Production persistence failure: Unable to initialize PostgreSQL adapter (${err instanceof Error ? err.message : String(err)}). Silent fallback to SQLite is strictly prohibited.`,
        503,
        'DATABASE_UNAVAILABLE'
      );
    }
  }

  // Local development / test mode -> SQLite
  if (!activeAdapterInstance || activeAdapterInstance.driver !== 'sqlite') {
    activeAdapterInstance = new CasesDatabase(options?.dbPath);
  }
  return activeAdapterInstance;
}

/**
 * Resets the singleton database adapter instance (used during test teardowns)
 */
export function resetDatabaseAdapter(): void {
  if (activeAdapterInstance) {
    activeAdapterInstance.close();
    activeAdapterInstance = null;
  }
}

// Re-export adapters and types for consumer modules
export { CasesDatabase } from './cases-db.js';
export { PostgresDatabaseAdapter } from './postgres-adapter.js';
export type {
  IDatabaseAdapter,
  CaseFilter,
  StoredFileRecord,
  UploadSessionRecord,
  ChecksumVerificationStatus,
  StorageProvider,
  FileAvailabilityStatus,
} from '../types/database.js';

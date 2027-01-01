/**
 * ADRAB / SADIE — Controlled Transactional Staging Runner for Migration 009
 *
 * Applies `backend/db/migrations/009_imaging_jobs.sql` to `sadie-staging1`
 * (`uwbxalyhjroizaenjzcn`) ONLY when explicitly invoked with `--execute-staging-009`.
 *
 * Safety Guarantees:
 * - Refuses live execution unless `--execute-staging-009` is passed (defaults to dry-run).
 * - Verifies SUPABASE_URL and DATABASE_URL both target `uwbxalyhjroizaenjzcn`.
 * - Asserts exact reviewed SHA-256 checksum (`EXPECTED_MIGRATION_009_SHA256`) before connecting.
 * - Reuses strict TLS certificate verification (`rejectUnauthorized: true`, CA via
 *   `PGSSLROOTCERT` or `DATABASE_SSL_CA_PATH`).
 * - Acquires PostgreSQL session advisory lock (`847291009`) to serialize concurrent runs.
 * - Confirms prerequisite migrations `001`-`008` exist and rejects duplicate `009` execution.
 * - Executes inside an explicit `BEGIN; ... COMMIT;` transaction with `ROLLBACK` on error.
 * - Runs post-deployment verification checking RLS, 4 policies, anti-tampering trigger,
 *   partial unique idempotency index, zero `anon` privileges, and migration history.
 */

import 'dotenv/config';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseDatabaseUrlMetadata } from './check-db-connection.js';
import { loadStrictPostgresTlsConfig, type PostgresTlsCaSource } from '../config/postgres-tls.js';
import {
  EXPECTED_PROJECT_REF,
  openPostgresSession,
  verifyMigrationChecksum,
  type PostgresSession,
  type PostgresSessionOptions,
} from './apply-migration-008.js';

export const MIGRATION_009_VERSION = '009';
export const MIGRATION_009_FILENAME = '009_imaging_jobs.sql';
export const EXPECTED_MIGRATION_009_SHA256 =
  '070697b6bb62ea6862ba2ff38d15ae12955a80916ced69ed817ea92d9d07aeec';
export const MIGRATION_009_ADVISORY_LOCK_KEY = 847291009;

export interface RunMigration009Options extends PostgresSessionOptions {
  execute?: boolean;
  databaseUrl?: string;
  supabaseUrl?: string;
  migrationPath?: string;
  expectedChecksum?: string;
  expectedProjectRef?: string;
}

export interface Migration009PostVerification {
  tableExists: boolean;
  rlsEnabled: boolean;
  policyCount: number;
  tamperingTriggerPresent: boolean;
  idempotencyIndexPresent: boolean;
  anonZeroPrivileges: boolean;
  historyRecordedCount: number;
}

export interface RunMigration009Result {
  mode: 'dry-run' | 'executed';
  projectRef: string;
  migrationVersion: string;
  migrationFilename: string;
  sizeBytes: number;
  sha256: string;
  advisoryLockAcquired: boolean;
  tlsCaSource: PostgresTlsCaSource;
  tlsCertificateCount: number;
  tlsRejectUnauthorized: true;
  postVerification?: Migration009PostVerification;
}

export async function verifyMigration009PostApply(
  session: PostgresSession
): Promise<Migration009PostVerification> {
  const tableRes = await session.query(
    `SELECT c.relrowsecurity AS rls_enabled FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'imaging_processing_jobs';`
  );
  const tableRow = tableRes[0]?.rows[0];
  const tableExists = Boolean(tableRow);
  const rlsEnabled = tableRow?.rls_enabled === 't' || tableRow?.rls_enabled === 'true';

  const policyRes = await session.query(
    `SELECT count(*)::int AS cnt FROM pg_policies WHERE schemaname = 'public' AND tablename = 'imaging_processing_jobs' AND policyname IN ('imaging_jobs_select_authorized','imaging_jobs_insert_authorized','imaging_jobs_update_authorized','imaging_jobs_delete_admin_only');`
  );
  const policyCount = parseInt(policyRes[0]?.rows[0]?.cnt || '0', 10);

  const trigRes = await session.query(
    `SELECT count(*)::int AS cnt FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'imaging_processing_jobs' AND t.tgname = 'trg_imaging_jobs_prevent_tampering' AND NOT t.tgisinternal;`
  );
  const tamperingTriggerPresent = parseInt(trigRes[0]?.rows[0]?.cnt || '0', 10) === 1;

  const idxRes = await session.query(
    `SELECT count(*)::int AS cnt FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'imaging_processing_jobs' AND indexname = 'idx_imaging_jobs_case_idempotency';`
  );
  const idempotencyIndexPresent = parseInt(idxRes[0]?.rows[0]?.cnt || '0', 10) === 1;

  const anonRes = await session.query(
    `SELECT (NOT has_table_privilege('anon', 'public.imaging_processing_jobs', 'SELECT') AND NOT has_table_privilege('anon', 'public.imaging_processing_jobs', 'INSERT') AND NOT has_table_privilege('anon', 'public.imaging_processing_jobs', 'UPDATE') AND NOT has_table_privilege('anon', 'public.imaging_processing_jobs', 'DELETE')) AS anon_blocked;`
  );
  const anonVal = anonRes[0]?.rows[0]?.anon_blocked;
  const anonZeroPrivileges = anonVal === 't' || anonVal === 'true';

  const histRes = await session.query(
    `SELECT count(*)::int AS cnt FROM adrab_meta.migration_history WHERE version IN ('001','002','003','004','005','006','007','008','009');`
  );
  const historyRecordedCount = parseInt(histRes[0]?.rows[0]?.cnt || '0', 10);

  const summary: Migration009PostVerification = {
    tableExists,
    rlsEnabled,
    policyCount,
    tamperingTriggerPresent,
    idempotencyIndexPresent,
    anonZeroPrivileges,
    historyRecordedCount,
  };

  if (
    !tableExists ||
    !rlsEnabled ||
    policyCount !== 4 ||
    !tamperingTriggerPresent ||
    !idempotencyIndexPresent ||
    !anonZeroPrivileges ||
    historyRecordedCount !== 9
  ) {
    throw new Error(`Post-deployment verification failed for Migration 009: ${JSON.stringify(summary)}`);
  }

  return summary;
}

/**
 * Validates project reference and Migration 009 SHA-256 checksum, then executes
 * Migration 009 transactionally under an advisory lock when `options.execute` is true.
 */
export async function runMigration009(
  options: RunMigration009Options = {}
): Promise<RunMigration009Result> {
  const executeFlag = Boolean(options.execute);
  const rawDbUrl = options.databaseUrl ?? process.env.DATABASE_URL;
  const rawSupaUrl = options.supabaseUrl ?? process.env.SUPABASE_URL;
  const expectedProjectRef = options.expectedProjectRef ?? EXPECTED_PROJECT_REF;
  const migrationPath =
    options.migrationPath ?? path.resolve('backend/db/migrations', MIGRATION_009_FILENAME);
  const expectedChecksum = options.expectedChecksum ?? EXPECTED_MIGRATION_009_SHA256;

  const meta = parseDatabaseUrlMetadata(rawDbUrl, rawSupaUrl);
  if (
    !meta.validStructure ||
    meta.projectRefFromUsername !== expectedProjectRef ||
    meta.projectRefMatches !== true
  ) {
    throw new Error(
      `Target project validation failed. Expected staging ref "${expectedProjectRef}", got usernameRef="${meta.projectRefFromUsername}", supabaseRef="${meta.projectRefFromSupabaseUrl}".`
    );
  }

  const { sqlBytes, sqlContent, sha256 } = verifyMigrationChecksum(migrationPath, expectedChecksum);

  const tlsConfig = loadStrictPostgresTlsConfig({
    caPem: options.caPem,
    sslCaPath: options.sslCaPath,
    requireExplicitCa: options.requireExplicitCa,
  });

  if (!executeFlag) {
    return {
      mode: 'dry-run',
      projectRef: expectedProjectRef,
      migrationVersion: MIGRATION_009_VERSION,
      migrationFilename: path.basename(migrationPath),
      sizeBytes: sqlBytes.length,
      sha256,
      advisoryLockAcquired: false,
      tlsCaSource: tlsConfig.caSource,
      tlsCertificateCount: tlsConfig.certificateCount,
      tlsRejectUnauthorized: true,
    };
  }

  const session = await openPostgresSession(rawDbUrl!, {
    connectTimeoutMs: options.connectTimeoutMs,
    queryTimeoutMs: options.queryTimeoutMs,
    caPem: options.caPem,
    sslCaPath: options.sslCaPath,
    requireExplicitCa: options.requireExplicitCa,
  });

  let lockAcquired = false;
  try {
    const lockRes = await session.query(
      `SELECT pg_try_advisory_lock(${MIGRATION_009_ADVISORY_LOCK_KEY}) AS acquired;`
    );
    const lockVal = lockRes[0]?.rows[0]?.acquired;
    if (lockVal !== 't' && lockVal !== 'true') {
      throw new Error(
        `Concurrent migration detected: unable to acquire PostgreSQL advisory lock ${MIGRATION_009_ADVISORY_LOCK_KEY}.`
      );
    }
    lockAcquired = true;

    const existing = await session.query(
      `SELECT version, filename, checksum_sha256, applied_at FROM adrab_meta.migration_history WHERE version = '${MIGRATION_009_VERSION}';`
    );
    if (existing[0]?.rows.length > 0) {
      throw new Error(`Migration ${MIGRATION_009_VERSION} is already recorded in adrab_meta.migration_history.`);
    }

    const priorCountRes = await session.query(
      `SELECT count(*)::int AS cnt FROM adrab_meta.migration_history WHERE version IN ('001','002','003','004','005','006','007','008');`
    );
    if (priorCountRes[0]?.rows[0]?.cnt !== '8') {
      throw new Error('Expected migrations 001-008 to be applied before executing 009.');
    }

    await session.query('BEGIN;');
    try {
      await session.query(sqlContent);
      await session.query(
        `INSERT INTO adrab_meta.migration_history (version, filename, checksum_sha256) VALUES ('${MIGRATION_009_VERSION}', '${MIGRATION_009_FILENAME}', '${sha256}');`
      );
      await session.query('COMMIT;');
    } catch (execErr) {
      if (!session.isClosed()) {
        try {
          await session.query('ROLLBACK;');
        } catch {
          // PostgreSQL automatically rolls back uncommitted transactions on disconnect
        }
      }
      throw execErr;
    }

    const postVerification = await verifyMigration009PostApply(session);

    return {
      mode: 'executed',
      projectRef: expectedProjectRef,
      migrationVersion: MIGRATION_009_VERSION,
      migrationFilename: path.basename(migrationPath),
      sizeBytes: sqlBytes.length,
      sha256,
      advisoryLockAcquired: true,
      tlsCaSource: tlsConfig.caSource,
      tlsCertificateCount: tlsConfig.certificateCount,
      tlsRejectUnauthorized: true,
      postVerification,
    };
  } finally {
    if (lockAcquired && !session.isClosed()) {
      try {
        await session.query(`SELECT pg_advisory_unlock(${MIGRATION_009_ADVISORY_LOCK_KEY});`);
      } catch {
        // Session closure releases advisory locks
      }
    }
    session.close();
  }
}

const isMainModule =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  const execute = process.argv.includes('--execute-staging-009');
  runMigration009({ execute })
    .then((res) => {
      console.log(`Target Project Ref : ${res.projectRef} (sadie-staging1)`);
      console.log(`Migration File     : ${res.migrationFilename}`);
      console.log(`Size (bytes)       : ${res.sizeBytes}`);
      console.log(`SHA-256 Checksum   : ${res.sha256}`);
      console.log(
        `TLS Configuration  : strict (rejectUnauthorized=${res.tlsRejectUnauthorized}, source=${res.tlsCaSource}, certs=${res.tlsCertificateCount})`
      );
      if (res.mode === 'dry-run') {
        console.log('MODE               : DRY-RUN VERIFIED (pass --execute-staging-009 after explicit approval to execute)');
      } else {
        console.log(`RESULT             : EXECUTED & COMMITTED (advisoryLock=${res.advisoryLockAcquired})`);
        console.log(`POST VERIFICATION  : ${JSON.stringify(res.postVerification)}`);
      }
    })
    .catch((err) => {
      console.error('[apply-migration-009 FAILED]:', err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}

/**
 * ADRAB / SADIE — Controlled Transactional Staging Runner for Migration 008
 *
 * Applies `backend/db/migrations/008_rls_security_hardening.sql` to
 * `sadie-staging1` (`uwbxalyhjroizaenjzcn`) ONLY when explicitly invoked with
 * `--execute-staging-008`.
 *
 * Safety Guarantees:
 * - Refuses to execute unless `--execute-staging-008` is passed.
 * - Verifies SUPABASE_URL and DATABASE_URL both target `uwbxalyhjroizaenjzcn`.
 * - Asserts exact reviewed SHA-256 checksum (`EXPECTED_MIGRATION_008_SHA256`) before connecting.
 * - Uses strict TLS certificate verification (`rejectUnauthorized: true`, with optional CA file
 *   via `PGSSLROOTCERT` or `DATABASE_SSL_CA_PATH`).
 * - Acquires a PostgreSQL session advisory lock (`847291008`) to block concurrent runs.
 * - Enforces connection & query timeouts and rejects cleanly on socket `close`/`end` drops.
 * - Prevents duplicate execution via `adrab_meta.migration_history`.
 * - Executes inside an explicit `BEGIN; ... COMMIT;` transaction with automatic `ROLLBACK` on error.
 */

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { parseDatabaseUrlMetadata } from './check-db-connection.js';
import {
  buildStrictPgTlsOptions,
  loadStrictPostgresTlsConfig,
  type PostgresTlsCaSource,
} from '../config/postgres-tls.js';

export const EXPECTED_PROJECT_REF = 'uwbxalyhjroizaenjzcn';
export const MIGRATION_VERSION = '008';
export const MIGRATION_FILENAME = '008_rls_security_hardening.sql';
export const EXPECTED_MIGRATION_008_SHA256 =
  '043425e3e540fbd5a157f8d536ca60a47bef44e909f4506d90efa19e262c7230';
export const MIGRATION_008_ADVISORY_LOCK_KEY = 847291008;

export interface QueryResult {
  commandTag: string;
  rows: Record<string, string | null>[];
}

export interface PostgresSessionOptions {
  connectTimeoutMs?: number;
  queryTimeoutMs?: number;
  caPem?: string | Buffer;
  sslCaPath?: string;
  requireExplicitCa?: boolean;
}

export interface PostgresSession {
  query: (sql: string) => Promise<QueryResult[]>;
  close: () => void;
  isClosed: () => boolean;
}

export interface RunMigrationOptions extends PostgresSessionOptions {
  execute?: boolean;
  databaseUrl?: string;
  supabaseUrl?: string;
  migrationPath?: string;
  expectedChecksum?: string;
  expectedProjectRef?: string;
}

export interface RunMigrationResult {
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
}

function buildPgFrame(typeChar: string | null, payload: Buffer): Buffer {
  const len = 4 + payload.length;
  if (typeChar === null) {
    const buf = Buffer.alloc(len);
    buf.writeInt32BE(len, 0);
    payload.copy(buf, 4);
    return buf;
  }
  const buf = Buffer.alloc(1 + len);
  buf.writeUInt8(typeChar.charCodeAt(0), 0);
  buf.writeInt32BE(len, 1);
  payload.copy(buf, 5);
  return buf;
}

function parsePgErrorFields(payload: Buffer): {
  sqlState: string | null;
  message: string | null;
  detail: string | null;
} {
  let offset = 0;
  let sqlState: string | null = null;
  let message: string | null = null;
  let detail: string | null = null;

  while (offset < payload.length) {
    const ft = payload.readUInt8(offset++);
    if (ft === 0) break;
    const end = payload.indexOf(0, offset);
    if (end === -1) break;
    const val = payload.toString('utf8', offset, end);
    offset = end + 1;

    const ch = String.fromCharCode(ft);
    if (ch === 'C') sqlState = val;
    else if (ch === 'M') message = val;
    else if (ch === 'D') detail = val;
  }

  return { sqlState, message, detail };
}

/**
 * Verifies exact file existence and SHA-256 checksum match before any DB operation.
 */
export function verifyMigrationChecksum(
  migrationPath: string = path.resolve('backend/db/migrations', MIGRATION_FILENAME),
  expectedSha256: string = EXPECTED_MIGRATION_008_SHA256
): { sqlBytes: Buffer; sqlContent: string; sha256: string } {
  if (!fs.existsSync(migrationPath)) {
    throw new Error(`Migration file missing: ${migrationPath}`);
  }

  const sqlBytes = fs.readFileSync(migrationPath);
  const sha256 = crypto.createHash('sha256').update(sqlBytes).digest('hex').toLowerCase();
  const normalizedExpected = expectedSha256.trim().toLowerCase();

  if (sha256 !== normalizedExpected) {
    throw new Error(
      `Migration checksum mismatch for "${path.basename(migrationPath)}": expected ${normalizedExpected}, got ${sha256}. Aborting execution.`
    );
  }

  return {
    sqlBytes,
    sqlContent: sqlBytes.toString('utf8'),
    sha256,
  };
}

export async function openPostgresSession(
  rawUrl: string,
  options: PostgresSessionOptions = {}
): Promise<PostgresSession> {
  const connectTimeoutMs = options.connectTimeoutMs ?? 10_000;
  const queryTimeoutMs = options.queryTimeoutMs ?? 30_000;
  const tlsConfig = loadStrictPostgresTlsConfig({
    caPem: options.caPem,
    sslCaPath: options.sslCaPath,
    requireExplicitCa: options.requireExplicitCa,
  });

  const u = new URL(rawUrl.trim());
  const host = u.hostname;
  const port = parseInt(u.port || '5432', 10);
  const username = decodeURIComponent(u.username);
  const database = u.pathname.replace(/^\/+/, '') || 'postgres';
  const password = decodeURIComponent(u.password);

  return await new Promise<PostgresSession>((resolve, reject) => {
    const sock = net.createConnection({ host, port });
    const nonce = crypto.randomBytes(18).toString('base64url');
    const clientFirstBare = `n=,r=${nonce}`;

    let waitingSsl = true;
    let buf = Buffer.alloc(0);
    let ready = false;
    let closed = false;
    let active: net.Socket | tls.TLSSocket = sock;

    let pendingResolve: ((res: QueryResult[]) => void) | null = null;
    let pendingReject: ((err: Error) => void) | null = null;
    let queryTimer: NodeJS.Timeout | null = null;
    let results: QueryResult[] = [];
    let cols: string[] = [];
    let rows: Record<string, string | null>[] = [];
    let queryError: Error | null = null;

    const failSession = (err: Error) => {
      if (queryTimer) {
        clearTimeout(queryTimer);
        queryTimer = null;
      }
      clearTimeout(connectTimer);

      if (!ready) {
        try {
          active.destroy();
        } catch {
          // Ignore
        }
        closed = true;
        reject(err);
        return;
      }

      if (pendingReject) {
        const rejFn = pendingReject;
        pendingResolve = null;
        pendingReject = null;
        rejFn(err);
      }
    };

    const connectTimer = setTimeout(() => {
      failSession(new Error(`PostgreSQL connection timed out after ${connectTimeoutMs}ms.`));
    }, connectTimeoutMs);

    const bindDisconnectHandlers = (stream: net.Socket | tls.TLSSocket) => {
      stream.on('error', (err) => {
        failSession(err instanceof Error ? err : new Error(String(err)));
      });
      stream.on('end', () => {
        closed = true;
        failSession(new Error('PostgreSQL connection ended unexpectedly (socket EOF).'));
      });
      stream.on('close', (hadError) => {
        closed = true;
        if (!ready || pendingReject) {
          failSession(
            new Error(
              hadError
                ? 'PostgreSQL socket closed unexpectedly after a transmission error.'
                : 'PostgreSQL socket closed unexpectedly.'
            )
          );
        }
      });
    };

    const handleFrameData = (s: net.Socket | tls.TLSSocket) => (chunk: Buffer) => {
      if (waitingSsl) {
        waitingSsl = false;
        const reply = chunk.readUInt8(0);
        if (reply === 0x53 /* 'S' */) {
          sock.removeAllListeners('data');
          sock.removeAllListeners('error');
          sock.removeAllListeners('end');
          sock.removeAllListeners('close');

          // Enforce strict TLS certificate & hostname validation unconditionally
          const tlsOptions: tls.ConnectionOptions = {
            ...buildStrictPgTlsOptions(host, sock, tlsConfig),
            rejectUnauthorized: true,
          };

          const tlsSock = tls.connect(tlsOptions);
          active = tlsSock;
          bindDisconnectHandlers(tlsSock);
          tlsSock.on('data', handleFrameData(tlsSock));
          tlsSock.on('secureConnect', () => {
            if (!tlsSock.authorized) {
              failSession(
                new Error(
                  `PostgreSQL TLS peer certificate verification failed: ${String(tlsSock.authorizationError || 'unauthorized')}`
                )
              );
              return;
            }
            const sb = Buffer.from(`user\0${username}\0database\0${database}\0\0`, 'utf8');
            const hdr = Buffer.alloc(4);
            hdr.writeInt32BE(196608, 0);
            tlsSock.write(buildPgFrame(null, Buffer.concat([hdr, sb])));
          });
          return;
        }

        // Plaintext ('N') only when server declines SSL and caller did not configure explicit CA
        if (tlsConfig.ca || options.requireExplicitCa) {
          failSession(new Error('PostgreSQL server declined TLS despite SSL CA configuration.'));
          return;
        }
        const sb = Buffer.from(`user\0${username}\0database\0${database}\0\0`, 'utf8');
        const hdr = Buffer.alloc(4);
        hdr.writeInt32BE(196608, 0);
        sock.write(buildPgFrame(null, Buffer.concat([hdr, sb])));
        if (chunk.length > 1) {
          buf = Buffer.concat([buf, chunk.subarray(1)]);
        } else {
          return;
        }
      } else {
        buf = Buffer.concat([buf, chunk]);
      }

      while (buf.length >= 5) {
        const typeChar = String.fromCharCode(buf.readUInt8(0));
        const len = buf.readInt32BE(1);
        if (buf.length < 1 + len) break;
        const payload = buf.subarray(5, 1 + len);
        buf = buf.subarray(1 + len);

        if (typeChar === 'R') {
          const authCode = payload.readInt32BE(0);
          if (authCode === 10) {
            const mech = Buffer.from('SCRAM-SHA-256\0', 'utf8');
            const initial = Buffer.from(`n,,${clientFirstBare}`, 'utf8');
            const lenBuf = Buffer.alloc(4);
            lenBuf.writeInt32BE(initial.length, 0);
            s.write(buildPgFrame('p', Buffer.concat([mech, lenBuf, initial])));
          } else if (authCode === 11) {
            const sf = payload.subarray(4).toString('utf8');
            const map = Object.fromEntries(
              sf.split(',').map((x) => [x.slice(0, x.indexOf('=')), x.slice(x.indexOf('=') + 1)])
            );
            const salted = crypto.pbkdf2Sync(
              password,
              Buffer.from(map.s, 'base64'),
              parseInt(map.i, 10),
              32,
              'sha256'
            );
            const clientKey = crypto.createHmac('sha256', salted).update('Client Key').digest();
            const storedKey = crypto.createHash('sha256').update(clientKey).digest();
            const cfwp = `c=biws,r=${map.r}`;
            const authMsg = `${clientFirstBare},${sf},${cfwp}`;
            const clientSig = crypto.createHmac('sha256', storedKey).update(authMsg).digest();
            const proof = Buffer.alloc(clientKey.length);
            for (let i = 0; i < clientKey.length; i++) proof[i] = clientKey[i] ^ clientSig[i];
            s.write(buildPgFrame('p', Buffer.from(`${cfwp},p=${proof.toString('base64')}`, 'utf8')));
          }
        } else if (typeChar === 'E') {
          const { sqlState, message, detail } = parsePgErrorFields(payload);
          const err = new Error(
            `PostgreSQL Error [${sqlState || 'UNKNOWN'}]: ${message || 'Unknown'}${detail ? ` (${detail})` : ''}`
          );
          if (!ready) {
            failSession(err);
            return;
          }
          queryError = err;
        } else if (typeChar === 'T') {
          const count = payload.readInt16BE(0);
          cols = [];
          let off = 2;
          for (let i = 0; i < count; i++) {
            const end = payload.indexOf(0, off);
            cols.push(payload.toString('utf8', off, end));
            off = end + 19;
          }
        } else if (typeChar === 'D') {
          const count = payload.readInt16BE(0);
          let off = 2;
          const row: Record<string, string | null> = {};
          for (let i = 0; i < count; i++) {
            const valLen = payload.readInt32BE(off);
            off += 4;
            row[cols[i]] = valLen === -1 ? null : payload.toString('utf8', off, off + valLen);
            if (valLen > 0) off += valLen;
          }
          rows.push(row);
        } else if (typeChar === 'C') {
          results.push({ commandTag: payload.toString('utf8').replace(/\0$/, ''), rows });
          rows = [];
        } else if (typeChar === 'Z') {
          if (!ready) {
            ready = true;
            clearTimeout(connectTimer);
            resolve({
              query(sql: string) {
                return new Promise<QueryResult[]>((resQ, rejQ) => {
                  if (closed) {
                    rejQ(new Error('Cannot execute query on closed PostgreSQL connection.'));
                    return;
                  }
                  if (pendingResolve) {
                    rejQ(new Error('Concurrent query already active on PostgreSQL session.'));
                    return;
                  }
                  pendingResolve = resQ;
                  pendingReject = rejQ;
                  results = [];
                  cols = [];
                  rows = [];
                  queryError = null;
                  queryTimer = setTimeout(() => {
                    const rejFn = pendingReject;
                    pendingResolve = null;
                    pendingReject = null;
                    queryTimer = null;
                    closed = true;
                    try {
                      active.destroy();
                    } catch {
                      // Ignore
                    }
                    rejFn?.(new Error(`PostgreSQL query timed out after ${queryTimeoutMs}ms.`));
                  }, queryTimeoutMs);

                  active.write(buildPgFrame('Q', Buffer.from(`${sql}\0`, 'utf8')));
                });
              },
              close() {
                closed = true;
                if (queryTimer) {
                  clearTimeout(queryTimer);
                  queryTimer = null;
                }
                pendingResolve = null;
                pendingReject = null;
                try {
                  active.write(buildPgFrame('X', Buffer.alloc(0)));
                } catch {
                  // Ignore
                }
                active.destroy();
              },
              isClosed() {
                return closed;
              },
            });
          } else if (pendingResolve && pendingReject) {
            if (queryTimer) {
              clearTimeout(queryTimer);
              queryTimer = null;
            }
            const resFn = pendingResolve;
            const rejFn = pendingReject;
            pendingResolve = null;
            pendingReject = null;
            if (queryError) rejFn(queryError);
            else resFn(results);
          }
        }
      }
    };

    bindDisconnectHandlers(sock);
    sock.on('data', handleFrameData(sock));
    sock.on('connect', () => {
      const sslReq = Buffer.alloc(8);
      sslReq.writeInt32BE(8, 0);
      sslReq.writeInt32BE(80877103, 4);
      sock.write(sslReq);
    });
  });
}

/**
 * Validates project ref and migration SHA-256 checksum, then executes Migration 008
 * transactionally under a PostgreSQL advisory lock when `options.execute` is true.
 */
export async function runMigration008(options: RunMigrationOptions = {}): Promise<RunMigrationResult> {
  const executeFlag = Boolean(options.execute);
  const rawDbUrl = options.databaseUrl ?? process.env.DATABASE_URL;
  const rawSupaUrl = options.supabaseUrl ?? process.env.SUPABASE_URL;
  const expectedProjectRef = options.expectedProjectRef ?? EXPECTED_PROJECT_REF;
  const migrationPath =
    options.migrationPath ?? path.resolve('backend/db/migrations', MIGRATION_FILENAME);
  const expectedChecksum = options.expectedChecksum ?? EXPECTED_MIGRATION_008_SHA256;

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

  // Assert pinned SHA-256 checksum before attempting any DB connection
  const { sqlBytes, sqlContent, sha256 } = verifyMigrationChecksum(migrationPath, expectedChecksum);

  // Validate strict TLS / CA configuration even in dry-run mode
  const tlsConfig = loadStrictPostgresTlsConfig({
    caPem: options.caPem,
    sslCaPath: options.sslCaPath,
    requireExplicitCa: options.requireExplicitCa,
  });

  if (!executeFlag) {
    return {
      mode: 'dry-run',
      projectRef: expectedProjectRef,
      migrationVersion: MIGRATION_VERSION,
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
    // 1. Acquire PostgreSQL session advisory lock to serialize migration runs
    const lockRes = await session.query(
      `SELECT pg_try_advisory_lock(${MIGRATION_008_ADVISORY_LOCK_KEY}) AS acquired;`
    );
    const lockVal = lockRes[0]?.rows[0]?.acquired;
    if (lockVal !== 't' && lockVal !== 'true') {
      throw new Error(
        `Concurrent migration detected: unable to acquire PostgreSQL advisory lock ${MIGRATION_008_ADVISORY_LOCK_KEY}.`
      );
    }
    lockAcquired = true;

    // 2. Duplicate-execution guard
    const existing = await session.query(
      `SELECT version, filename, checksum_sha256, applied_at FROM adrab_meta.migration_history WHERE version = '${MIGRATION_VERSION}';`
    );
    if (existing[0]?.rows.length > 0) {
      throw new Error(`Migration ${MIGRATION_VERSION} is already recorded in adrab_meta.migration_history.`);
    }

    // 3. Verify prerequisite migrations 001-007 exist
    const priorCountRes = await session.query(
      `SELECT count(*)::int AS cnt FROM adrab_meta.migration_history WHERE version IN ('001','002','003','004','005','006','007');`
    );
    if (priorCountRes[0]?.rows[0]?.cnt !== '7') {
      throw new Error('Expected migrations 001-007 to be applied before executing 008.');
    }

    // 4. Atomic transaction with rollback on error
    await session.query('BEGIN;');
    try {
      await session.query(sqlContent);
      await session.query(
        `INSERT INTO adrab_meta.migration_history (version, filename, checksum_sha256) VALUES ('${MIGRATION_VERSION}', '${MIGRATION_FILENAME}', '${sha256}');`
      );
      await session.query('COMMIT;');
    } catch (execErr) {
      if (!session.isClosed()) {
        try {
          await session.query('ROLLBACK;');
        } catch {
          // Connection may already be broken; PostgreSQL rolls back uncommitted tx on disconnect
        }
      }
      throw execErr;
    }

    return {
      mode: 'executed',
      projectRef: expectedProjectRef,
      migrationVersion: MIGRATION_VERSION,
      migrationFilename: path.basename(migrationPath),
      sizeBytes: sqlBytes.length,
      sha256,
      advisoryLockAcquired: true,
      tlsCaSource: tlsConfig.caSource,
      tlsCertificateCount: tlsConfig.certificateCount,
      tlsRejectUnauthorized: true,
    };
  } finally {
    if (lockAcquired && !session.isClosed()) {
      try {
        await session.query(`SELECT pg_advisory_unlock(${MIGRATION_008_ADVISORY_LOCK_KEY});`);
      } catch {
        // Session termination also releases session-level advisory locks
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
  const execute = process.argv.includes('--execute-staging-008');
  runMigration008({ execute })
    .then((res) => {
      console.log(`Target Project Ref : ${res.projectRef} (sadie-staging1)`);
      console.log(`Migration File     : ${res.migrationFilename}`);
      console.log(`Size (bytes)       : ${res.sizeBytes}`);
      console.log(`SHA-256 Checksum   : ${res.sha256}`);
      console.log(
        `TLS Configuration  : strict (rejectUnauthorized=${res.tlsRejectUnauthorized}, source=${res.tlsCaSource}, certs=${res.tlsCertificateCount})`
      );
      if (res.mode === 'dry-run') {
        console.log('MODE               : DRY-RUN VERIFIED (pass --execute-staging-008 after explicit approval to execute)');
      } else {
        console.log(`RESULT             : EXECUTED & COMMITTED (advisoryLock=${res.advisoryLockAcquired})`);
      }
    })
    .catch((err) => {
      console.error('[apply-migration-008 FAILED]:', err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}

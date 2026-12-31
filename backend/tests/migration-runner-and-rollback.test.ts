/**
 * ADRAB / SADIE — Phase 02A Migration 008 Runner & Rollback Tests
 *
 * Uses strictly synthetic local fixtures and in-process mock PostgreSQL wire
 * protocol servers (zero staging/production execution):
 * 1. Pinned SHA-256 checksum mismatch rejection before DB connection.
 * 2. Duplicate migration rejection via `adrab_meta.migration_history`.
 * 3. Concurrent execution protection via PostgreSQL advisory lock.
 * 4. Connection timeout, mid-query socket `end`/`close` drops, and `ROLLBACK` on SQL error.
 * 5. Complete rollback verification of all 37 Migration 008 policies removed,
 *    33 pre-008 policies restored, functions & original ACLs restored,
 *    `case_members` data preservation, and migration_history restoration.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import {
  EXPECTED_MIGRATION_008_SHA256,
  EXPECTED_PROJECT_REF,
  verifyMigrationChecksum,
  runMigration008,
} from '../scripts/apply-migration-008.js';

function pgFrame(typeChar: string, payload: Buffer): Buffer {
  const len = 4 + payload.length;
  const buf = Buffer.alloc(1 + len);
  buf.writeUInt8(typeChar.charCodeAt(0), 0);
  buf.writeInt32BE(len, 1);
  payload.copy(buf, 5);
  return buf;
}

function sendRowResult(
  sock: net.Socket,
  columns: string[],
  rows: (string | null)[][],
  commandTag = 'SELECT 1'
) {
  // RowDescription ('T')
  const colBuffers: Buffer[] = [];
  for (const name of columns) {
    const nb = Buffer.from(`${name}\0`, 'utf8');
    const tail = Buffer.alloc(18);
    tail.writeInt32BE(25, 6); // text OID
    tail.writeInt16BE(-1, 10);
    colBuffers.push(Buffer.concat([nb, tail]));
  }
  const tHead = Buffer.alloc(2);
  tHead.writeInt16BE(columns.length, 0);
  sock.write(pgFrame('T', Buffer.concat([tHead, ...colBuffers])));

  // DataRow ('D')
  for (const row of rows) {
    const parts: Buffer[] = [];
    const rHead = Buffer.alloc(2);
    rHead.writeInt16BE(row.length, 0);
    parts.push(rHead);
    for (const val of row) {
      const lenB = Buffer.alloc(4);
      if (val === null) {
        lenB.writeInt32BE(-1, 0);
        parts.push(lenB);
      } else {
        const vb = Buffer.from(val, 'utf8');
        lenB.writeInt32BE(vb.length, 0);
        parts.push(lenB, vb);
      }
    }
    sock.write(pgFrame('D', Buffer.concat(parts)));
  }

  sock.write(pgFrame('C', Buffer.from(`${commandTag}\0`, 'utf8')));
  sock.write(pgFrame('Z', Buffer.from('I', 'utf8')));
}

function sendCommandDone(sock: net.Socket, tag = 'OK') {
  sock.write(pgFrame('C', Buffer.from(`${tag}\0`, 'utf8')));
  sock.write(pgFrame('Z', Buffer.from('I', 'utf8')));
}

function sendPgError(sock: net.Socket, sqlState: string, message: string) {
  const payload = Buffer.concat([
    Buffer.from('S'),
    Buffer.from('ERROR\0', 'utf8'),
    Buffer.from('C'),
    Buffer.from(`${sqlState}\0`, 'utf8'),
    Buffer.from('M'),
    Buffer.from(`${message}\0`, 'utf8'),
    Buffer.from([0]),
  ]);
  sock.write(pgFrame('E', payload));
  sock.write(pgFrame('Z', Buffer.from('E', 'utf8')));
}

async function createMockPgServer(
  onQuery: (sql: string, sock: net.Socket, recordedSql: string[]) => void
): Promise<{ port: number; recordedSql: string[]; close: () => Promise<void> }> {
  const recordedSql: string[] = [];
  const server = net.createServer((sock) => {
    let stage = 0;
    let buf = Buffer.alloc(0);

    sock.on('data', (chunk) => {
      if (stage === 0) {
        stage = 1;
        sock.write(Buffer.from('N')); // Decline SSL for local mock
        return;
      }
      if (stage === 1) {
        stage = 2;
        sock.write(pgFrame('R', Buffer.from([0, 0, 0, 0]))); // AuthenticationOk
        sock.write(pgFrame('Z', Buffer.from('I', 'utf8'))); // ReadyForQuery
        return;
      }

      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 5) {
        const type = String.fromCharCode(buf[0]);
        const len = buf.readInt32BE(1);
        if (buf.length < 1 + len) break;
        const payload = buf.subarray(5, 1 + len);
        buf = buf.subarray(1 + len);

        if (type === 'Q') {
          const sql = payload.toString('utf8').replace(/\0$/, '');
          recordedSql.push(sql);
          onQuery(sql, sock, recordedSql);
        } else if (type === 'X') {
          sock.end();
        }
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    recordedSql,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

test('Migration Runner: Asserts pinned SHA-256 checksum on actual 008 and rejects tampered file', () => {
  const verified = verifyMigrationChecksum();
  assert.strictEqual(verified.sha256, EXPECTED_MIGRATION_008_SHA256);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sadie-mig-chk-'));
  const tamperedPath = path.join(tmpDir, '008_tampered.sql');
  try {
    fs.writeFileSync(tamperedPath, 'SELECT 1; -- tampered migration\n', 'utf8');
    assert.throws(
      () => verifyMigrationChecksum(tamperedPath, EXPECTED_MIGRATION_008_SHA256),
      (err: unknown) => err instanceof Error && err.message.includes('checksum mismatch')
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Migration Runner: Rejects checksum mismatch, wrong project ref, duplicate 008, and concurrent advisory lock', async () => {
  const prevPgRoot = process.env.PGSSLROOTCERT;
  const prevDbCa = process.env.DATABASE_SSL_CA_PATH;
  delete process.env.PGSSLROOTCERT;
  delete process.env.DATABASE_SSL_CA_PATH;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sadie-mig-run-'));
  const fakeSqlPath = path.join(tmpDir, '008_fake.sql');
  const fakeSql = 'SELECT 1;\n';
  fs.writeFileSync(fakeSqlPath, fakeSql, 'utf8');
  const fakeSha = crypto.createHash('sha256').update(Buffer.from(fakeSql, 'utf8')).digest('hex');

  try {
    // 1. Project reference mismatch rejected before network I/O
    await assert.rejects(
      () =>
        runMigration008({
          execute: true,
          databaseUrl: 'postgresql://postgres.wrongproject:pass@127.0.0.1:5432/postgres',
          supabaseUrl: `https://${EXPECTED_PROJECT_REF}.supabase.co`,
        }),
      (err: unknown) => err instanceof Error && err.message.includes('Target project validation failed')
    );

    // 2. Concurrent execution protection: advisory lock returns 'f'
    const concurrentSrv = await createMockPgServer((sql, sock) => {
      if (sql.includes('pg_try_advisory_lock')) {
        sendRowResult(sock, ['acquired'], [['f']]);
      }
    });
    try {
      await assert.rejects(
        () =>
          runMigration008({
            execute: true,
            databaseUrl: `postgresql://postgres.${EXPECTED_PROJECT_REF}:pass@127.0.0.1:${concurrentSrv.port}/postgres`,
            supabaseUrl: `https://${EXPECTED_PROJECT_REF}.supabase.co`,
            migrationPath: fakeSqlPath,
            expectedChecksum: fakeSha,
          }),
        (err: unknown) => err instanceof Error && err.message.includes('advisory lock')
      );
      assert.strictEqual(concurrentSrv.recordedSql.some((s) => s.includes('BEGIN')), false);
    } finally {
      await concurrentSrv.close();
    }

    // 3. Duplicate migration protection: migration_history already contains '008'
    const dupSrv = await createMockPgServer((sql, sock) => {
      if (sql.includes('pg_try_advisory_lock')) {
        sendRowResult(sock, ['acquired'], [['t']]);
      } else if (sql.includes('pg_advisory_unlock')) {
        sendRowResult(sock, ['pg_advisory_unlock'], [['t']]);
      } else if (sql.includes('FROM adrab_meta.migration_history WHERE version')) {
        sendRowResult(sock, ['version', 'filename', 'checksum_sha256', 'applied_at'], [
          ['008', '008_rls_security_hardening.sql', fakeSha, '2026-12-20T00:00:00Z'],
        ]);
      }
    });
    try {
      await assert.rejects(
        () =>
          runMigration008({
            execute: true,
            databaseUrl: `postgresql://postgres.${EXPECTED_PROJECT_REF}:pass@127.0.0.1:${dupSrv.port}/postgres`,
            supabaseUrl: `https://${EXPECTED_PROJECT_REF}.supabase.co`,
            migrationPath: fakeSqlPath,
            expectedChecksum: fakeSha,
          }),
        (err: unknown) => err instanceof Error && err.message.includes('already recorded')
      );
      assert.strictEqual(dupSrv.recordedSql.some((s) => s.includes('BEGIN')), false);
    } finally {
      await dupSrv.close();
    }
  } finally {
    if (prevPgRoot !== undefined) process.env.PGSSLROOTCERT = prevPgRoot;
    else delete process.env.PGSSLROOTCERT;
    if (prevDbCa !== undefined) process.env.DATABASE_SSL_CA_PATH = prevDbCa;
    else delete process.env.DATABASE_SSL_CA_PATH;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Migration Runner: Enforces timeouts, socket drop failure handling, and automatic ROLLBACK on SQL error', async () => {
  const prevPgRoot = process.env.PGSSLROOTCERT;
  const prevDbCa = process.env.DATABASE_SSL_CA_PATH;
  delete process.env.PGSSLROOTCERT;
  delete process.env.DATABASE_SSL_CA_PATH;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sadie-mig-tx-'));
  const fakeSqlPath = path.join(tmpDir, '008_fake_tx.sql');
  const fakeSql = 'CREATE TABLE IF NOT EXISTS public.test_dummy (id INT);\n';
  fs.writeFileSync(fakeSqlPath, fakeSql, 'utf8');
  const fakeSha = crypto.createHash('sha256').update(Buffer.from(fakeSql, 'utf8')).digest('hex');

  try {
    // 1. Hung TCP server triggers connect timeout cleanly
    const hungServer = net.createServer((sock) => {
      // Drain incoming bytes and ignore errors without responding to SSLRequest
      sock.resume();
      sock.on('error', () => {});
    });
    await new Promise<void>((resolve) => hungServer.listen(0, '127.0.0.1', resolve));
    const hungPort = (hungServer.address() as AddressInfo).port;
    try {
      await assert.rejects(
        () =>
          runMigration008({
            execute: true,
            databaseUrl: `postgresql://postgres.${EXPECTED_PROJECT_REF}:pass@127.0.0.1:${hungPort}/postgres`,
            supabaseUrl: `https://${EXPECTED_PROJECT_REF}.supabase.co`,
            migrationPath: fakeSqlPath,
            expectedChecksum: fakeSha,
            connectTimeoutMs: 120,
          }),
        (err: unknown) => err instanceof Error && err.message.includes('timed out')
      );
    } finally {
      await new Promise<void>((resolve) => {
        hungServer.closeAllConnections?.();
        hungServer.close(() => resolve());
      });
    }

    // 2. Socket abrupt close mid-DDL rejects immediately instead of hanging
    const dropSrv = await createMockPgServer((sql, sock) => {
      if (sql.includes('pg_try_advisory_lock')) {
        sendRowResult(sock, ['acquired'], [['t']]);
      } else if (sql.includes('count(*)::int AS cnt')) {
        sendRowResult(sock, ['cnt'], [['7']]);
      } else if (sql.includes("WHERE version = '008'")) {
        sendRowResult(sock, ['version'], [], 'SELECT 0');
      } else if (sql === 'BEGIN;') {
        sendCommandDone(sock, 'BEGIN');
      } else {
        // Drop socket unexpectedly during DDL execution
        sock.destroy();
      }
    });
    try {
      await assert.rejects(
        () =>
          runMigration008({
            execute: true,
            databaseUrl: `postgresql://postgres.${EXPECTED_PROJECT_REF}:pass@127.0.0.1:${dropSrv.port}/postgres`,
            supabaseUrl: `https://${EXPECTED_PROJECT_REF}.supabase.co`,
            migrationPath: fakeSqlPath,
            expectedChecksum: fakeSha,
            queryTimeoutMs: 1000,
          }),
        (err: unknown) => err instanceof Error && /closed|ended/i.test(err.message)
      );
    } finally {
      await dropSrv.close();
    }

    // 3. SQL error during DDL triggers ROLLBACK and never inserts migration_history or COMMIT
    const errSrv = await createMockPgServer((sql, sock) => {
      if (sql.includes('pg_try_advisory_lock')) {
        sendRowResult(sock, ['acquired'], [['t']]);
      } else if (sql.includes('pg_advisory_unlock')) {
        sendRowResult(sock, ['pg_advisory_unlock'], [['t']]);
      } else if (sql.includes('count(*)::int AS cnt')) {
        sendRowResult(sock, ['cnt'], [['7']]);
      } else if (sql.includes("WHERE version = '008'")) {
        sendRowResult(sock, ['version'], [], 'SELECT 0');
      } else if (sql === 'BEGIN;') {
        sendCommandDone(sock, 'BEGIN');
      } else if (sql === 'ROLLBACK;') {
        sendCommandDone(sock, 'ROLLBACK');
      } else {
        sendPgError(sock, '42601', 'synthetic syntax error in migration');
      }
    });
    try {
      await assert.rejects(
        () =>
          runMigration008({
            execute: true,
            databaseUrl: `postgresql://postgres.${EXPECTED_PROJECT_REF}:pass@127.0.0.1:${errSrv.port}/postgres`,
            supabaseUrl: `https://${EXPECTED_PROJECT_REF}.supabase.co`,
            migrationPath: fakeSqlPath,
            expectedChecksum: fakeSha,
          }),
        (err: unknown) => err instanceof Error && err.message.includes('42601')
      );
      assert.ok(errSrv.recordedSql.includes('ROLLBACK;'), 'Runner must execute ROLLBACK on migration error');
      assert.strictEqual(errSrv.recordedSql.includes('COMMIT;'), false, 'Runner must NEVER COMMIT after error');
    } finally {
      await errSrv.close();
    }

    // 4. Missing explicit CA file rejected cleanly & strict TLS verification enforced in runner
    await assert.rejects(
      () =>
        runMigration008({
          execute: true,
          databaseUrl: `postgresql://postgres.${EXPECTED_PROJECT_REF}:pass@127.0.0.1:5432/postgres`,
          supabaseUrl: `https://${EXPECTED_PROJECT_REF}.supabase.co`,
          migrationPath: fakeSqlPath,
          expectedChecksum: fakeSha,
          sslCaPath: path.join(tmpDir, 'nonexistent-ca.crt'),
        }),
      (err: unknown) => err instanceof Error && err.message.includes('does not exist')
    );
    const runnerSrc = fs.readFileSync(path.resolve('backend/scripts/apply-migration-008.ts'), 'utf8');
    assert.ok(runnerSrc.includes('rejectUnauthorized: true'), 'Runner must strictly enforce TLS certificate validation');
    assert.strictEqual(runnerSrc.includes('rejectUnauthorized: false'), false, 'Runner must never disable TLS verification');
  } finally {
    if (prevPgRoot !== undefined) process.env.PGSSLROOTCERT = prevPgRoot;
    else delete process.env.PGSSLROOTCERT;
    if (prevDbCa !== undefined) process.env.DATABASE_SSL_CA_PATH = prevDbCa;
    else delete process.env.DATABASE_SSL_CA_PATH;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Rollback Script: Drops all 37 Migration 008 policies, restores all 33 original policies & ACLs with exact definition parity, and preserves case_members data', () => {
  const migrationPath = path.resolve('backend/db/migrations/008_rls_security_hardening.sql');
  const rollbackPath = path.resolve('backend/db/rollback/008_rls_security_hardening_rollback.sql');
  const snapshotPath = path.resolve('reports/backups/staging_pre_008_snapshot.json');

  assert.strictEqual(fs.existsSync(rollbackPath), true, '008_rls_security_hardening_rollback.sql must exist');

  const extractCreateMap = (filePath: string) => {
    const raw = fs
      .readFileSync(filePath, 'utf8')
      .replace(/--.*$/gm, '')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    const map = new Map<string, { table: string; policy: string; cmd: string | null; roles: string | null; full: string }>();
    for (const m of raw.matchAll(/CREATE POLICY\s+"([^"]+)"\s+ON\s+public\.([a-z0-9_]+)\s+([\s\S]*?);/gi)) {
      const key = `${m[2]}.${m[1]}`;
      const body = m[3].replace(/\s+/g, ' ').trim();
      const cmdM = body.match(/\bFOR\s+(SELECT|INSERT|UPDATE|DELETE|ALL)\b/i);
      const toM = body.match(/\bTO\s+([a-z0-9_, ]+?)(?=\s+(?:USING|WITH\s+CHECK|$))/i);
      map.set(key, {
        table: m[2],
        policy: m[1],
        cmd: cmdM ? cmdM[1].toUpperCase() : null,
        roles: toM ? `{${toM[1].trim().toLowerCase()}}` : null,
        full: `${key} => ${body}`,
      });
    }
    return map;
  };

  const extractDropKeys = (rawSqlWithoutComments: string) =>
    [...rawSqlWithoutComments.matchAll(/DROP POLICY IF EXISTS\s+"([^"]+)"\s+ON\s+public\.([a-z0-9_]+)\s*;/gi)].map(
      (m) => `${m[2]}.${m[1]}`
    );

  const sql008 = fs.readFileSync(migrationPath, 'utf8').replace(/--.*$/gm, '');
  const rollbackSql = fs.readFileSync(rollbackPath, 'utf8');
  const rollbackWithoutComments = rollbackSql
    .replace(/--.*$/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8')) as {
    policies: Array<{ tablename: string; policyname: string; cmd: string; roles: string }>;
  };

  // 1. Transactional boundary
  assert.ok(/^\s*BEGIN\s*;/im.test(rollbackWithoutComments), 'Rollback must start transaction with BEGIN;');
  assert.ok(/\bCOMMIT\s*;\s*$/im.test(rollbackWithoutComments), 'Rollback must end with COMMIT;');

  // 2. Canonical pre-008 inventory (002+003+004+005+007 == 47 == snapshot)
  const origMaps = [
    extractCreateMap(path.resolve('backend/db/migrations/002_rls_security_policies.sql')),
    extractCreateMap(path.resolve('backend/db/migrations/003_raw_clinical_records.sql')),
    extractCreateMap(path.resolve('backend/db/migrations/004_users_knowledge_copilot.sql')),
    extractCreateMap(path.resolve('backend/db/migrations/005_research_ai_corpus.sql')),
    extractCreateMap(path.resolve('backend/db/migrations/007_storage_and_atomic_transactions.sql')),
  ];
  const allPre008Map = new Map<string, ReturnType<typeof extractCreateMap> extends Map<string, infer V> ? V : never>();
  for (const m of origMaps) {
    for (const [k, v] of m.entries()) allPre008Map.set(k, v);
  }
  const snapKeys = snapshot.policies.map((p) => `${p.tablename}.${p.policyname}`).sort();
  const pre008Keys = Array.from(allPre008Map.keys()).sort();
  assert.strictEqual(pre008Keys.length, 47);
  assert.deepStrictEqual(snapKeys, pre008Keys, 'Pre-008 SQL inventory must equal staging snapshot (47 policies)');

  // 3. Exact equality: Migration 008 creates (37) == Rollback drops (37)
  const created008Map = extractCreateMap(migrationPath);
  const created008Keys = Array.from(created008Map.keys()).sort();
  const rollbackDropKeys = extractDropKeys(rollbackWithoutComments).sort();
  assert.strictEqual(created008Keys.length, 37);
  assert.deepStrictEqual(
    rollbackDropKeys,
    created008Keys,
    'Rollback DROP POLICY set must equal Migration 008 CREATE POLICY set (37)'
  );

  // 4. Exact equality: Existing policies dropped by 008 (33) == Rollback CREATE POLICY set (33) + exact text/cmd/role parity
  const drops008Set = new Set(extractDropKeys(sql008));
  const expectedRestoredKeys = pre008Keys.filter((k) => drops008Set.has(k)).sort();
  const untouchedKeys = pre008Keys.filter((k) => !drops008Set.has(k)).sort();
  const rollbackCreateMap = extractCreateMap(rollbackPath);
  const rollbackCreateKeys = Array.from(rollbackCreateMap.keys()).sort();

  assert.strictEqual(expectedRestoredKeys.length, 33);
  assert.strictEqual(untouchedKeys.length, 14);
  assert.strictEqual(expectedRestoredKeys.length + untouchedKeys.length, 47);
  assert.deepStrictEqual(
    rollbackCreateKeys,
    expectedRestoredKeys,
    'Rollback CREATE POLICY set must equal replaced pre-008 policies (33)'
  );

  const snapByKey = new Map(snapshot.policies.map((p) => [`${p.tablename}.${p.policyname}`, p]));
  for (const key of expectedRestoredKeys) {
    const rbPol = rollbackCreateMap.get(key)!;
    const origPol = allPre008Map.get(key)!;
    const snapPol = snapByKey.get(key)!;
    assert.strictEqual(rbPol.full, origPol.full, `Definition mismatch on rollback policy ${key}`);
    assert.strictEqual(rbPol.cmd, snapPol.cmd, `Command mismatch on rollback policy ${key}`);
    assert.strictEqual(rbPol.roles, snapPol.roles, `Role mismatch on rollback policy ${key}`);
  }

  // 4. Removes trigger & new 008 functions
  assert.ok(rollbackWithoutComments.includes('DROP TRIGGER IF EXISTS trg_profiles_prevent_escalation ON public.profiles;'));
  for (const fnSig of [
    'public.prevent_profile_privilege_escalation()',
    'public.can_edit_case(UUID)',
    'public.can_access_case(UUID)',
    'public.is_chief_surgeon()',
    'public.is_active_user()',
  ]) {
    assert.ok(
      rollbackWithoutComments.includes(`DROP FUNCTION IF EXISTS ${fnSig};`),
      `Rollback must drop 008 function ${fnSig}`
    );
  }

  // 5. Restores original function definitions & pre-008 ACL grants (PUBLIC, anon, authenticated, service_role)
  for (const fnSig of [
    'public.current_user_role()',
    'public.is_data_admin()',
    'public.is_surgical_staff()',
    'public.confirm_file_upload_atomic(TEXT, BIGINT, TEXT, TEXT, UUID)',
  ]) {
    assert.ok(
      rollbackWithoutComments.includes(`GRANT EXECUTE ON FUNCTION ${fnSig} TO PUBLIC, anon, authenticated, service_role;`),
      `Rollback must restore pre-008 ACLs on ${fnSig}`
    );
  }

  // 6. Preserves case_members and primary_surgeon_id data (NEVER unconditionally drops table/column/truncate)
  assert.strictEqual(/\bDROP\s+TABLE\b/i.test(rollbackWithoutComments), false, 'Rollback must NEVER drop tables unconditionally');
  assert.strictEqual(/\bDROP\s+COLUMN\b/i.test(rollbackWithoutComments), false, 'Rollback must NEVER drop columns unconditionally');
  assert.strictEqual(/\bTRUNCATE\b/i.test(rollbackWithoutComments), false, 'Rollback must NEVER truncate tables');

  // 7. Removes 008 from adrab_meta.migration_history without deleting 001-007
  assert.ok(
    rollbackWithoutComments.includes("DELETE FROM adrab_meta.migration_history WHERE version = '008';"),
    'Rollback must delete version 008 from adrab_meta.migration_history'
  );
});

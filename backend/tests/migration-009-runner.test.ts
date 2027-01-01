/**
 * ADRAB / SADIE — Migration 009 Runner Verification Tests
 *
 * Uses strictly synthetic local fixtures and in-process mock PostgreSQL wire
 * protocol servers (never executes against staging or production).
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
  EXPECTED_MIGRATION_009_SHA256,
  runMigration009,
} from '../scripts/apply-migration-009.js';
import { EXPECTED_PROJECT_REF } from '../scripts/apply-migration-008.js';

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
  const colBuffers: Buffer[] = [];
  for (const name of columns) {
    const nb = Buffer.from(`${name}\0`, 'utf8');
    const tail = Buffer.alloc(18);
    tail.writeInt32BE(25, 6);
    tail.writeInt16BE(-1, 10);
    colBuffers.push(Buffer.concat([nb, tail]));
  }
  const tHead = Buffer.alloc(2);
  tHead.writeInt16BE(columns.length, 0);
  sock.write(pgFrame('T', Buffer.concat([tHead, ...colBuffers])));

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
        sock.write(Buffer.from('N'));
        return;
      }
      if (stage === 1) {
        stage = 2;
        sock.write(pgFrame('R', Buffer.from([0, 0, 0, 0])));
        sock.write(pgFrame('Z', Buffer.from('I', 'utf8')));
        return;
      }
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 5) {
        const typeChar = String.fromCharCode(buf.readUInt8(0));
        const len = buf.readInt32BE(1);
        if (buf.length < 1 + len) break;
        const payload = buf.subarray(5, 1 + len);
        buf = buf.subarray(1 + len);
        if (typeChar === 'X') {
          sock.end();
          return;
        }
        if (typeChar === 'Q') {
          const sql = payload.toString('utf8').replace(/\0$/, '');
          recordedSql.push(sql);
          onQuery(sql, sock, recordedSql);
        }
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    port,
    recordedSql,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

test('Migration 009 Runner: Pinned SHA-256 matches file and dry-run succeeds without DB connection', async () => {
  const migPath = path.resolve('backend/db/migrations/009_imaging_jobs.sql');
  const actualHash = crypto.createHash('sha256').update(fs.readFileSync(migPath)).digest('hex').toLowerCase();
  assert.strictEqual(actualHash, EXPECTED_MIGRATION_009_SHA256);

  const res = await runMigration009({
    execute: false,
    databaseUrl: `postgresql://postgres.${EXPECTED_PROJECT_REF}:testpass123456@127.0.0.1:1/postgres`,
    supabaseUrl: `https://${EXPECTED_PROJECT_REF}.supabase.co`,
  });

  assert.strictEqual(res.mode, 'dry-run');
  assert.strictEqual(res.sha256, EXPECTED_MIGRATION_009_SHA256);
  assert.strictEqual(res.advisoryLockAcquired, false);
  assert.strictEqual(res.tlsRejectUnauthorized, true);
});

test('Migration 009 Runner: Rejects checksum mismatch and wrong project ref before connecting', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adrab_mig009_'));
  const alteredPath = path.join(tmpDir, '009_imaging_jobs.sql');
  fs.writeFileSync(alteredPath, '-- altered sql\nSELECT 1;\n', 'utf8');

  try {
    await assert.rejects(
      () =>
        runMigration009({
          execute: false,
          migrationPath: alteredPath,
          databaseUrl: `postgresql://postgres.${EXPECTED_PROJECT_REF}:testpass123456@127.0.0.1:1/postgres`,
          supabaseUrl: `https://${EXPECTED_PROJECT_REF}.supabase.co`,
        }),
      (err: unknown) => err instanceof Error && err.message.includes('checksum mismatch')
    );

    await assert.rejects(
      () =>
        runMigration009({
          execute: false,
          databaseUrl: 'postgresql://postgres.wrongref1234567890:testpass123456@127.0.0.1:1/postgres',
          supabaseUrl: `https://${EXPECTED_PROJECT_REF}.supabase.co`,
        }),
      (err: unknown) => err instanceof Error && err.message.includes('Target project validation failed')
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Migration 009 Runner: Enforces duplicate guard, prerequisite 008 check, advisory lock, transaction & post-verification', async () => {
  const prevPgRoot = process.env.PGSSLROOTCERT;
  const prevDbCa = process.env.DATABASE_SSL_CA_PATH;
  delete process.env.PGSSLROOTCERT;
  delete process.env.DATABASE_SSL_CA_PATH;

  try {
    // 1. Duplicate rejection
  const dupSrv = await createMockPgServer((sql, sock) => {
    if (sql.includes('pg_try_advisory_lock')) return sendRowResult(sock, ['acquired'], [['t']]);
    if (sql.includes("version = '009'")) return sendRowResult(sock, ['version', 'filename', 'checksum_sha256', 'applied_at'], [['009', '009_imaging_jobs.sql', EXPECTED_MIGRATION_009_SHA256, '2026-12-28']]);
    if (sql.includes('pg_advisory_unlock')) return sendRowResult(sock, ['pg_advisory_unlock'], [['t']]);
    sendCommandDone(sock);
  });
  try {
    await assert.rejects(
      () =>
        runMigration009({
          execute: true,
          databaseUrl: `postgresql://postgres.${EXPECTED_PROJECT_REF}:testpass123456@127.0.0.1:${dupSrv.port}/postgres`,
          supabaseUrl: `https://${EXPECTED_PROJECT_REF}.supabase.co`,
        }),
      (err: unknown) => err instanceof Error && err.message.includes('already recorded')
    );
  } finally {
    await dupSrv.close();
  }

  // 2. Missing prerequisite 008 rejection
  const missingPrereqSrv = await createMockPgServer((sql, sock) => {
    if (sql.includes('pg_try_advisory_lock')) return sendRowResult(sock, ['acquired'], [['t']]);
    if (sql.includes("version = '009'")) return sendRowResult(sock, ['version', 'filename', 'checksum_sha256', 'applied_at'], []);
    if (sql.includes("('001','002','003','004','005','006','007','008')")) return sendRowResult(sock, ['cnt'], [['7']]);
    if (sql.includes('pg_advisory_unlock')) return sendRowResult(sock, ['pg_advisory_unlock'], [['t']]);
    sendCommandDone(sock);
  });
  try {
    await assert.rejects(
      () =>
        runMigration009({
          execute: true,
          databaseUrl: `postgresql://postgres.${EXPECTED_PROJECT_REF}:testpass123456@127.0.0.1:${missingPrereqSrv.port}/postgres`,
          supabaseUrl: `https://${EXPECTED_PROJECT_REF}.supabase.co`,
        }),
      (err: unknown) => err instanceof Error && err.message.includes('001-008')
    );
  } finally {
    await missingPrereqSrv.close();
  }

  // 3. Full transaction + post-apply verification success
  const okSrv = await createMockPgServer((sql, sock) => {
    if (sql.includes('pg_try_advisory_lock')) return sendRowResult(sock, ['acquired'], [['t']]);
    if (sql.includes("version = '009'")) return sendRowResult(sock, ['version', 'filename', 'checksum_sha256', 'applied_at'], []);
    if (sql.includes("('001','002','003','004','005','006','007','008')")) return sendRowResult(sock, ['cnt'], [['8']]);
    if (sql.includes('FROM pg_class c')) return sendRowResult(sock, ['rls_enabled'], [['t']]);
    if (sql.includes('FROM pg_policies')) return sendRowResult(sock, ['cnt'], [['4']]);
    if (sql.includes('FROM pg_trigger')) return sendRowResult(sock, ['cnt'], [['1']]);
    if (sql.includes('FROM pg_indexes')) return sendRowResult(sock, ['cnt'], [['1']]);
    if (sql.includes('has_table_privilege')) return sendRowResult(sock, ['anon_blocked'], [['t']]);
    if (sql.includes("('001','002','003','004','005','006','007','008','009')")) return sendRowResult(sock, ['cnt'], [['9']]);
    if (sql.includes('pg_advisory_unlock')) return sendRowResult(sock, ['pg_advisory_unlock'], [['t']]);
    sendCommandDone(sock);
  });
  try {
    const execRes = await runMigration009({
      execute: true,
      databaseUrl: `postgresql://postgres.${EXPECTED_PROJECT_REF}:testpass123456@127.0.0.1:${okSrv.port}/postgres`,
      supabaseUrl: `https://${EXPECTED_PROJECT_REF}.supabase.co`,
    });
    assert.strictEqual(execRes.mode, 'executed');
    assert.strictEqual(execRes.advisoryLockAcquired, true);
    assert.strictEqual(execRes.postVerification?.tableExists, true);
    assert.strictEqual(execRes.postVerification?.rlsEnabled, true);
    assert.strictEqual(execRes.postVerification?.policyCount, 4);
    assert.strictEqual(execRes.postVerification?.tamperingTriggerPresent, true);
    assert.strictEqual(execRes.postVerification?.idempotencyIndexPresent, true);
    assert.strictEqual(execRes.postVerification?.anonZeroPrivileges, true);
    assert.strictEqual(execRes.postVerification?.historyRecordedCount, 9);
    assert.ok(okSrv.recordedSql.includes('BEGIN;'));
    assert.ok(okSrv.recordedSql.includes('COMMIT;'));
  } finally {
    await okSrv.close();
  }

  // 4. SQL error triggers automatic ROLLBACK
  const failSrv = await createMockPgServer((sql, sock) => {
    if (sql.includes('pg_try_advisory_lock')) return sendRowResult(sock, ['acquired'], [['t']]);
    if (sql.includes("version = '009'")) return sendRowResult(sock, ['version', 'filename', 'checksum_sha256', 'applied_at'], []);
    if (sql.includes("('001','002','003','004','005','006','007','008')")) return sendRowResult(sock, ['cnt'], [['8']]);
    if (sql.includes('CREATE TABLE IF NOT EXISTS public.imaging_processing_jobs')) {
      return sendPgError(sock, '42601', 'Simulated SQL failure during 009');
    }
    if (sql.includes('pg_advisory_unlock')) return sendRowResult(sock, ['pg_advisory_unlock'], [['t']]);
    sendCommandDone(sock);
  });
  try {
    await assert.rejects(
      () =>
        runMigration009({
          execute: true,
          databaseUrl: `postgresql://postgres.${EXPECTED_PROJECT_REF}:testpass123456@127.0.0.1:${failSrv.port}/postgres`,
          supabaseUrl: `https://${EXPECTED_PROJECT_REF}.supabase.co`,
        }),
      (err: unknown) => err instanceof Error && err.message.includes('Simulated SQL failure')
    );
    assert.ok(failSrv.recordedSql.includes('ROLLBACK;'));
    assert.strictEqual(failSrv.recordedSql.includes('COMMIT;'), false);
  } finally {
    await failSrv.close();
  }
  } finally {
    if (prevPgRoot !== undefined) process.env.PGSSLROOTCERT = prevPgRoot;
    else delete process.env.PGSSLROOTCERT;
    if (prevDbCa !== undefined) process.env.DATABASE_SSL_CA_PATH = prevDbCa;
    else delete process.env.DATABASE_SSL_CA_PATH;
  }
});

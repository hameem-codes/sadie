/**
 * ADRAB / SADIE — Safe PostgreSQL Connection Diagnostic Tests
 *
 * Tests `parseDatabaseUrlMetadata` and `probePostgresConnection` using
 * synthetic test strings and local mock PostgreSQL protocol sockets:
 * 1. Never leaks passwords or full connection strings in reports.
 * 2. Distinguishes missing URL, invalid encoding/username, network failure, and SQLSTATE 28P01 auth failure.
 * 3. Verifies SCRAM-SHA-256 success handshake on mock PostgreSQL server.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import {
  parseDatabaseUrlMetadata,
  probePostgresConnection,
} from '../scripts/check-db-connection.js';

function pgFrame(typeChar: string, payload: Buffer): Buffer {
  const len = 4 + payload.length;
  const buf = Buffer.alloc(1 + len);
  buf.writeUInt8(typeChar.charCodeAt(0), 0);
  buf.writeInt32BE(len, 1);
  payload.copy(buf, 5);
  return buf;
}

test('DB Diagnostic: Parses valid Supabase pooler DATABASE_URL without leaking password', () => {
  const fakePassword = 'VerySecretPassword123!';
  const rawUrl = `postgresql://postgres.abcdef123456:${fakePassword}@aws-0-ap-south-1.pooler.supabase.com:5432/postgres`;
  const meta = parseDatabaseUrlMetadata(rawUrl, 'https://abcdef123456.supabase.co');

  assert.strictEqual(meta.present, true);
  assert.strictEqual(meta.validStructure, true);
  assert.strictEqual(meta.hostname, 'aws-0-ap-south-1.pooler.supabase.com');
  assert.strictEqual(meta.port, 5432);
  assert.strictEqual(meta.username, 'postgres.abcdef123456');
  assert.strictEqual(meta.usernameFormat, 'supavisor_project_scoped');
  assert.strictEqual(meta.projectRefMatches, true);
  assert.strictEqual(meta.poolerMode, 'supavisor_session_5432');
  assert.strictEqual(meta.passwordLength, fakePassword.length);

  // Secret invariant: serialized metadata must NEVER contain the password or full URI
  const serialized = JSON.stringify(meta);
  assert.strictEqual(serialized.includes(fakePassword), false);
  assert.strictEqual(serialized.includes(rawUrl), false);
});

test('DB Diagnostic: Flags unencoded "@" in password, bare pooler username, and ref mismatch', () => {
  const unencodedAt = parseDatabaseUrlMetadata(
    'postgresql://postgres.abc:p@ssword@aws-0-ap-south-1.pooler.supabase.com:5432/postgres'
  );
  assert.strictEqual(unencodedAt.validStructure, false);
  assert.ok(unencodedAt.structuralErrors.some((e) => e.includes('@')));

  const bareUser = parseDatabaseUrlMetadata(
    'postgresql://postgres:secret@aws-0-ap-south-1.pooler.supabase.com:5432/postgres'
  );
  assert.strictEqual(bareUser.validStructure, false);
  assert.ok(bareUser.structuralErrors.some((e) => e.includes('postgres.<project_ref>')));

  const refMismatch = parseDatabaseUrlMetadata(
    'postgresql://postgres.wrongref:secret@aws-0-ap-south-1.pooler.supabase.com:5432/postgres',
    'https://rightref.supabase.co'
  );
  assert.strictEqual(refMismatch.validStructure, false);
  assert.strictEqual(refMismatch.projectRefMatches, false);
});

test('DB Diagnostic: Distinguishes SQLSTATE 28P01 auth failure from network failure and successful SCRAM-SHA-256', async () => {
  const prevPgRoot = process.env.PGSSLROOTCERT;
  const prevDbCa = process.env.DATABASE_SSL_CA_PATH;
  delete process.env.PGSSLROOTCERT;
  delete process.env.DATABASE_SSL_CA_PATH;

  const secretPw = 'MockSyntheticPass99';

  // 1. Mock PostgreSQL server rejecting SCRAM proof with SQLSTATE 28P01
  const rejectServer = net.createServer((sock) => {
    let stage = 0;
    sock.on('data', () => {
      if (stage === 0) {
        stage = 1;
        sock.write(Buffer.from('N')); // Decline TLS on local mock
      } else if (stage === 1) {
        stage = 2;
        const authSASL = Buffer.concat([
          Buffer.from([0, 0, 0, 10]),
          Buffer.from('SCRAM-SHA-256\0\0', 'utf8'),
        ]);
        sock.write(pgFrame('R', authSASL));
      } else if (stage === 2) {
        stage = 3;
        const errPayload = Buffer.concat([
          Buffer.from('S'),
          Buffer.from('FATAL\0', 'utf8'),
          Buffer.from('C'),
          Buffer.from('28P01\0', 'utf8'),
          Buffer.from('M'),
          Buffer.from('password authentication failed for user "postgres"\0', 'utf8'),
          Buffer.from([0]),
        ]);
        sock.write(pgFrame('E', errPayload));
      }
    });
  });

  await new Promise<void>((resolve) => rejectServer.listen(0, '127.0.0.1', resolve));
  const rejectPort = (rejectServer.address() as AddressInfo).port;

  try {
    const authReport = await probePostgresConnection(
      `postgresql://postgres.mockproj:${secretPw}@127.0.0.1:${rejectPort}/postgres`,
      { timeoutMs: 2000 }
    );
    assert.strictEqual(authReport.status, 'AUTH_FAILED');
    assert.strictEqual(authReport.sqlState, '28P01');
    assert.strictEqual(authReport.directMigrationReady, false);
    assert.strictEqual(JSON.stringify(authReport).includes(secretPw), false);
  } finally {
    await new Promise<void>((resolve) => rejectServer.close(() => resolve()));
  }

  // 2. Network error on closed port
  const netReport = await probePostgresConnection(
    `postgresql://postgres.mockproj:${secretPw}@127.0.0.1:${rejectPort}/postgres`,
    { timeoutMs: 1000 }
  );
  assert.strictEqual(netReport.status, 'NETWORK_ERROR');
  assert.strictEqual(netReport.sqlState, null);

  // 3. Successful SCRAM-SHA-256 flow on mock PostgreSQL server
  const salt = crypto.randomBytes(16);
  const iter = 4096;
  const serverNonce = crypto.randomBytes(12).toString('base64url');

  const okServer = net.createServer((sock) => {
    let stage = 0;
    let clientFirstBare = '';
    let serverFirstMsg = '';
    sock.on('data', (buf) => {
      if (stage === 0) {
        stage = 1;
        sock.write(Buffer.from('N'));
      } else if (stage === 1) {
        stage = 2;
        const authSASL = Buffer.concat([
          Buffer.from([0, 0, 0, 10]),
          Buffer.from('SCRAM-SHA-256\0\0', 'utf8'),
        ]);
        sock.write(pgFrame('R', authSASL));
      } else if (stage === 2) {
        stage = 3;
        const mechEnd = buf.indexOf(0, 5);
        const initialLen = buf.readInt32BE(mechEnd + 1);
        const clientFirst = buf.subarray(mechEnd + 5, mechEnd + 5 + initialLen).toString('utf8');
        clientFirstBare = clientFirst.replace(/^n,,/, '');
        const cNonce = clientFirstBare.split('r=')[1];
        serverFirstMsg = `r=${cNonce}${serverNonce},s=${salt.toString('base64')},i=${iter}`;
        const authCont = Buffer.concat([
          Buffer.from([0, 0, 0, 11]),
          Buffer.from(serverFirstMsg, 'utf8'),
        ]);
        sock.write(pgFrame('R', authCont));
      } else if (stage === 3) {
        stage = 4;
        const clientFinal = buf.subarray(5).toString('utf8');
        const cWithoutProof = clientFinal.split(',p=')[0];
        const authMessage = `${clientFirstBare},${serverFirstMsg},${cWithoutProof}`;
        const salted = crypto.pbkdf2Sync(secretPw, salt, iter, 32, 'sha256');
        const serverKey = crypto.createHmac('sha256', salted).update('Server Key').digest();
        const serverSig = crypto.createHmac('sha256', serverKey).update(authMessage).digest('base64');

        const authFinal = Buffer.concat([
          Buffer.from([0, 0, 0, 12]),
          Buffer.from(`v=${serverSig}`, 'utf8'),
        ]);
        const authOk = Buffer.from([0, 0, 0, 0]);
        sock.write(Buffer.concat([pgFrame('R', authFinal), pgFrame('R', authOk)]));
      }
    });
  });

  await new Promise<void>((resolve) => okServer.listen(0, '127.0.0.1', resolve));
  const okPort = (okServer.address() as AddressInfo).port;

  try {
    const okReport = await probePostgresConnection(
      `postgresql://postgres.mockproj:${secretPw}@127.0.0.1:${okPort}/postgres`,
      { timeoutMs: 2000 }
    );
    assert.strictEqual(okReport.status, 'CONNECTED');
    assert.strictEqual(okReport.directMigrationReady, true);
    assert.strictEqual(okReport.authMechanismOffered, 'SCRAM-SHA-256');
  } finally {
    if (prevPgRoot !== undefined) process.env.PGSSLROOTCERT = prevPgRoot;
    else delete process.env.PGSSLROOTCERT;
    if (prevDbCa !== undefined) process.env.DATABASE_SSL_CA_PATH = prevDbCa;
    else delete process.env.DATABASE_SSL_CA_PATH;
    await new Promise<void>((resolve) => okServer.close(() => resolve()));
  }
});

/**
 * ADRAB / SADIE — Strict PostgreSQL TLS & CA Verification Tests
 *
 * Tests `postgres-tls.ts`, `env.ts` CA validation, `check-db-connection.ts`
 * strict TLS diagnostics, and `apply-migration-008.ts` strict TLS transport
 * using synthetic in-memory X.509 v3 certificates and mock PostgreSQL TLS sockets:
 * 1. Valid CA loading via PGSSLROOTCERT & DATABASE_SSL_CA_PATH (no cert content leaked).
 * 2. Missing, directory, empty, non-PEM, and corrupt X.509 CA rejections.
 * 3. `validateEnv` CA validation and `getClientSafeEnv` isolation.
 * 4. Strict certificate & hostname verification with zero `rejectUnauthorized: false` fallback.
 * 5. Rejection of server plaintext ('N') downgrade when CA is configured.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import {
  parseAndValidateCaPem,
  loadStrictPostgresTlsConfig,
  buildStrictPgTlsOptions,
} from '../config/postgres-tls.js';
import { validateEnv, getClientSafeEnv } from '../config/env.js';
import {
  probePostgresConnection,
  runPostgresDiagnostics,
} from '../scripts/check-db-connection.js';
import {
  openPostgresSession,
  runMigration008,
  EXPECTED_MIGRATION_008_SHA256,
  EXPECTED_PROJECT_REF,
} from '../scripts/apply-migration-008.js';

// ---------------------------------------------------------------------------
// Minimal Pure-Node ASN.1/DER X.509 v3 Synthetic Test Certificate Builder
// ---------------------------------------------------------------------------

function derLen(n: number): Buffer {
  if (n < 128) return Buffer.from([n]);
  const bytes: number[] = [];
  let v = n;
  while (v > 0) {
    bytes.unshift(v & 0xff);
    v >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTlv(tag: number, val: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLen(val.length), val]);
}

function derInt(hex: string): Buffer {
  const b = Buffer.from(hex, 'hex');
  return derTlv(0x02, b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);
}

function derOid(bytes: number[]): Buffer {
  return derTlv(0x06, Buffer.from(bytes));
}

function derSeq(...items: Buffer[]): Buffer {
  return derTlv(0x30, Buffer.concat(items));
}

function derSet(item: Buffer): Buffer {
  return derTlv(0x31, item);
}

function derBitStr(buf: Buffer): Buffer {
  return derTlv(0x03, Buffer.concat([Buffer.from([0]), buf]));
}

function derUtcTime(d: Date): Buffer {
  const pad = (n: number) => String(n).padStart(2, '0');
  const s =
    String(d.getUTCFullYear()).slice(2) +
    pad(d.getUTCMonth() + 1) +
    pad(d.getUTCDate()) +
    pad(d.getUTCHours()) +
    pad(d.getUTCMinutes()) +
    pad(d.getUTCSeconds()) +
    'Z';
  return derTlv(0x17, Buffer.from(s, 'ascii'));
}

function derNameCn(cn: string): Buffer {
  return derSeq(derSet(derSeq(derOid([0x55, 0x04, 0x03]), derTlv(0x0c, Buffer.from(cn, 'utf8')))));
}

function wrapPem(der: Buffer): string {
  const b64 = der.toString('base64').match(/.{1,64}/g)?.join('\n') ?? '';
  return `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;
}

function createSignedTestCert(opts: {
  serial: string;
  issuerCn: string;
  subjectCn: string;
  publicKeySpki: Buffer;
  signingKey: crypto.KeyObject;
  isCa: boolean;
  dnsNames?: string[];
  ipv4Addrs?: number[][];
}): string {
  const sha256WithRsa = derSeq(
    derOid([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]),
    Buffer.from([0x05, 0x00])
  );
  const bcVal = derSeq(...(opts.isCa ? [Buffer.from([0x01, 0x01, 0xff])] : []));
  const exts = [derSeq(derOid([0x55, 0x1d, 0x13]), Buffer.from([0x01, 0x01, 0xff]), derTlv(0x04, bcVal))];

  const sanEntries: Buffer[] = [];
  for (const dnsName of opts.dnsNames ?? []) {
    sanEntries.push(derTlv(0x82, Buffer.from(dnsName, 'ascii')));
  }
  for (const ip of opts.ipv4Addrs ?? []) {
    sanEntries.push(derTlv(0x87, Buffer.from(ip)));
  }
  if (sanEntries.length > 0) {
    exts.push(derSeq(derOid([0x55, 0x1d, 0x11]), derTlv(0x04, derSeq(...sanEntries))));
  }

  const now = Date.now();
  const tbs = derSeq(
    derTlv(0xa0, derInt('02')),
    derInt(opts.serial),
    sha256WithRsa,
    derNameCn(opts.issuerCn),
    derSeq(derUtcTime(new Date(now - 60_000)), derUtcTime(new Date(now + 86_400_000))),
    derNameCn(opts.subjectCn),
    opts.publicKeySpki,
    derTlv(0xa3, derSeq(...exts))
  );
  const sig = crypto.sign('sha256', tbs, opts.signingKey);
  return wrapPem(derSeq(tbs, sha256WithRsa, derBitStr(sig)));
}

function generateTestPki() {
  const caKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const caPem = createSignedTestCert({
    serial: '01',
    issuerCn: 'SADIE Synthetic Test Root CA',
    subjectCn: 'SADIE Synthetic Test Root CA',
    publicKeySpki: caKeys.publicKey.export({ type: 'spki', format: 'der' }) as Buffer,
    signingKey: caKeys.privateKey,
    isCa: true,
  });

  const otherCaKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const otherCaPem = createSignedTestCert({
    serial: '09',
    issuerCn: 'Untrusted Other CA',
    subjectCn: 'Untrusted Other CA',
    publicKeySpki: otherCaKeys.publicKey.export({ type: 'spki', format: 'der' }) as Buffer,
    signingKey: otherCaKeys.privateKey,
    isCa: true,
  });

  const matchingKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const matchingLeafPem = createSignedTestCert({
    serial: '02',
    issuerCn: 'SADIE Synthetic Test Root CA',
    subjectCn: '127.0.0.1',
    publicKeySpki: matchingKeys.publicKey.export({ type: 'spki', format: 'der' }) as Buffer,
    signingKey: caKeys.privateKey,
    isCa: false,
    dnsNames: ['db.sadie.test', 'localhost'],
    ipv4Addrs: [[127, 0, 0, 1]],
  });

  const wrongHostKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const wrongHostLeafPem = createSignedTestCert({
    serial: '03',
    issuerCn: 'SADIE Synthetic Test Root CA',
    subjectCn: 'other-db.sadie.test',
    publicKeySpki: wrongHostKeys.publicKey.export({ type: 'spki', format: 'der' }) as Buffer,
    signingKey: caKeys.privateKey,
    isCa: false,
    dnsNames: ['other-db.sadie.test'],
  });

  return {
    caPem,
    otherCaPem,
    matchingLeafPem,
    matchingLeafKeyPem: matchingKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    wrongHostLeafPem,
    wrongHostLeafKeyPem: wrongHostKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
  };
}

function pgFrame(typeChar: string, payload: Buffer): Buffer {
  const len = 4 + payload.length;
  const buf = Buffer.alloc(1 + len);
  buf.writeUInt8(typeChar.charCodeAt(0), 0);
  buf.writeInt32BE(len, 1);
  payload.copy(buf, 5);
  return buf;
}

async function createTlsMockPgServer(certPem: string, keyPem: string) {
  const server = net.createServer((rawSock) => {
    let upgraded = false;
    rawSock.once('data', (chunk) => {
      if (chunk.length === 8 && chunk.readInt32BE(4) === 80877103 && !upgraded) {
        upgraded = true;
        rawSock.write(Buffer.from('S'));
        const tlsSock = new tls.TLSSocket(rawSock, {
          isServer: true,
          key: keyPem,
          cert: certPem,
        });
        let stage = 0;
        let buf = Buffer.alloc(0);
        tlsSock.on('error', () => {
          // Expected when client rejects peer certificate or hostname
        });
        tlsSock.on('data', (tlsChunk: Buffer) => {
          if (stage === 0) {
            stage = 1;
            tlsSock.write(pgFrame('R', Buffer.from([0, 0, 0, 0])));
            tlsSock.write(pgFrame('Z', Buffer.from('I', 'utf8')));
            return;
          }
          buf = Buffer.concat([buf, tlsChunk]);
          while (buf.length >= 5) {
            const type = String.fromCharCode(buf[0]);
            const len = buf.readInt32BE(1);
            if (buf.length < 1 + len) break;
            buf = buf.subarray(1 + len);
            if (type === 'Q') {
              tlsSock.write(pgFrame('C', Buffer.from('SELECT 1\0', 'utf8')));
              tlsSock.write(pgFrame('Z', Buffer.from('I', 'utf8')));
            } else if (type === 'X') {
              tlsSock.end();
            }
          }
        });
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('PostgreSQL TLS Config: Loads valid CA via PGSSLROOTCERT and DATABASE_SSL_CA_PATH without exposing cert contents', () => {
  const pki = generateTestPki();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sadie-tls-valid-'));
  const caPath = path.join(tmpDir, 'test-root-ca.crt');
  fs.writeFileSync(caPath, pki.caPem, 'utf8');

  try {
    const fromPgEnv = loadStrictPostgresTlsConfig({}, { PGSSLROOTCERT: caPath });
    assert.strictEqual(fromPgEnv.caSource, 'PGSSLROOTCERT');
    assert.strictEqual(fromPgEnv.caPath, path.resolve(caPath));
    assert.strictEqual(fromPgEnv.certificateCount, 1);
    assert.strictEqual(fromPgEnv.rejectUnauthorized, true);
    assert.ok(Buffer.isBuffer(fromPgEnv.ca));

    const fromDbEnv = loadStrictPostgresTlsConfig({}, { DATABASE_SSL_CA_PATH: caPath });
    assert.strictEqual(fromDbEnv.caSource, 'DATABASE_SSL_CA_PATH');
    assert.strictEqual(fromDbEnv.certificateCount, 1);
    assert.strictEqual(fromDbEnv.rejectUnauthorized, true);

    const parsed = parseAndValidateCaPem(`${pki.caPem}\n${pki.otherCaPem}`, 'test bundle');
    assert.strictEqual(parsed.certificateCount, 2);

    const tlsOpts = buildStrictPgTlsOptions('aws-0-ap-south-1.pooler.supabase.com', new net.Socket(), fromPgEnv);
    assert.strictEqual(tlsOpts.rejectUnauthorized, true);
    assert.strictEqual(tlsOpts.servername, 'aws-0-ap-south-1.pooler.supabase.com');
    assert.strictEqual(typeof tlsOpts.checkServerIdentity, 'function');
    assert.ok(tlsOpts.ca);
    (tlsOpts.socket as net.Socket).destroy();

    const ipTlsOpts = buildStrictPgTlsOptions('127.0.0.1', new net.Socket(), fromPgEnv);
    assert.strictEqual(ipTlsOpts.rejectUnauthorized, true);
    assert.strictEqual(ipTlsOpts.servername, undefined);
    assert.strictEqual(ipTlsOpts.host, '127.0.0.1');
    assert.strictEqual(typeof ipTlsOpts.checkServerIdentity, 'function');
    (ipTlsOpts.socket as net.Socket).destroy();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('PostgreSQL TLS Config: Fails clearly on missing, directory, empty, non-PEM, and corrupt CA certificates without leaking cert contents', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sadie-tls-invalid-'));
  const emptyPath = path.join(tmpDir, 'empty.crt');
  const nonPemPath = path.join(tmpDir, 'garbage.crt');
  const corruptCertPath = path.join(tmpDir, 'corrupt.crt');
  const secretMarker = 'CORRUPT_CERT_BODY_MUST_NOT_LEAK_XYZ';

  fs.writeFileSync(emptyPath, '   \n', 'utf8');
  fs.writeFileSync(nonPemPath, `not a pem certificate ${secretMarker}`, 'utf8');
  fs.writeFileSync(
    corruptCertPath,
    `-----BEGIN CERTIFICATE-----\n${Buffer.from(secretMarker).toString('base64')}\n-----END CERTIFICATE-----\n`,
    'utf8'
  );

  try {
    // 1. Missing file path
    assert.throws(
      () => loadStrictPostgresTlsConfig({}, { PGSSLROOTCERT: path.join(tmpDir, 'missing.crt') }),
      (err: unknown) => err instanceof Error && err.message.includes('does not exist')
    );

    // 2. Directory path instead of regular file
    assert.throws(
      () => loadStrictPostgresTlsConfig({}, { DATABASE_SSL_CA_PATH: tmpDir }),
      (err: unknown) => err instanceof Error && err.message.includes('not a regular file')
    );

    // 3. Empty file
    assert.throws(
      () => loadStrictPostgresTlsConfig({}, { PGSSLROOTCERT: emptyPath }),
      (err: unknown) => err instanceof Error && err.message.includes('empty')
    );

    // 4. Non-PEM garbage (never leaks file body)
    assert.throws(
      () => loadStrictPostgresTlsConfig({}, { PGSSLROOTCERT: nonPemPath }),
      (err: unknown) =>
        err instanceof Error &&
        err.message.includes('no valid PEM CERTIFICATE block') &&
        !err.message.includes(secretMarker)
    );

    // 5. Corrupt X.509 ASN.1 body (never leaks certificate body)
    assert.throws(
      () => loadStrictPostgresTlsConfig({}, { DATABASE_SSL_CA_PATH: corruptCertPath }),
      (err: unknown) =>
        err instanceof Error &&
        err.message.includes('Invalid SSL root CA certificate') &&
        !err.message.includes('BEGIN CERTIFICATE') &&
        !err.message.includes(Buffer.from(secretMarker).toString('base64'))
    );

    // 6. Unset CA rejected when requireExplicitCa is true
    assert.throws(
      () => loadStrictPostgresTlsConfig({ requireExplicitCa: true }, {}),
      (err: unknown) => err instanceof Error && err.message.includes('PGSSLROOTCERT or DATABASE_SSL_CA_PATH')
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Environment Validation: Validates PGSSLROOTCERT / DATABASE_SSL_CA_PATH and omits CA paths from client-safe env', () => {
  const pki = generateTestPki();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sadie-env-tls-'));
  const validCaPath = path.join(tmpDir, 'valid-ca.crt');
  fs.writeFileSync(validCaPath, pki.caPem, 'utf8');

  try {
    const valid = validateEnv({
      NODE_ENV: 'production',
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.anonkeyexample1234567890',
      SUPABASE_SERVICE_ROLE_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.servicekeyexample1234567890',
      PGSSLROOTCERT: validCaPath,
      DATABASE_SSL_CA_PATH: validCaPath,
    });
    assert.strictEqual(valid.isValid, true);
    assert.strictEqual(valid.values.PGSSLROOTCERT, validCaPath);
    assert.strictEqual(valid.values.DATABASE_SSL_CA_PATH, validCaPath);

    const clientSafe = getClientSafeEnv(valid.values);
    assert.strictEqual('PGSSLROOTCERT' in clientSafe, false);
    assert.strictEqual('DATABASE_SSL_CA_PATH' in clientSafe, false);

    const invalid = validateEnv({
      NODE_ENV: 'production',
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.anonkeyexample1234567890',
      SUPABASE_SERVICE_ROLE_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.servicekeyexample1234567890',
      PGSSLROOTCERT: path.join(tmpDir, 'missing.crt'),
    });
    assert.strictEqual(invalid.isValid, false);
    assert.ok(invalid.errors.some((e) => e.includes('PGSSLROOTCERT')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Diagnostic & Runner TLS: Verifies strict CA handshake, rejects untrusted/mismatched hostnames, and forbids insecure fallback', async () => {
  const pki = generateTestPki();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sadie-pg-tls-srv-'));
  const validCaFile = path.join(tmpDir, 'ca.crt');
  const otherCaFile = path.join(tmpDir, 'other-ca.crt');
  const badCaFile = path.join(tmpDir, 'bad-ca.crt');
  fs.writeFileSync(validCaFile, pki.caPem, 'utf8');
  fs.writeFileSync(otherCaFile, pki.otherCaPem, 'utf8');
  fs.writeFileSync(badCaFile, 'not-a-valid-cert', 'utf8');

  const validServer = await createTlsMockPgServer(pki.matchingLeafPem, pki.matchingLeafKeyPem);
  const wrongHostServer = await createTlsMockPgServer(pki.wrongHostLeafPem, pki.wrongHostLeafKeyPem);

  // Plaintext server ('N') to confirm CA-configured clients refuse plaintext downgrade
  const plaintextServer = net.createServer((sock) => {
    sock.once('data', () => sock.write(Buffer.from('N')));
  });
  await new Promise<void>((resolve) => plaintextServer.listen(0, '127.0.0.1', resolve));
  const plaintextPort = (plaintextServer.address() as AddressInfo).port;

  const secretPw = 'TlsTestPassword987!';
  const prevPgRoot = process.env.PGSSLROOTCERT;
  const prevDbCa = process.env.DATABASE_SSL_CA_PATH;
  delete process.env.PGSSLROOTCERT;
  delete process.env.DATABASE_SSL_CA_PATH;

  try {
    // 1. Valid CA via PGSSLROOTCERT passes strict TLS diagnostic
    process.env.PGSSLROOTCERT = validCaFile;
    const validReport = await runPostgresDiagnostics(
      `postgresql://postgres.${EXPECTED_PROJECT_REF}:${secretPw}@127.0.0.1:${validServer.port}/postgres`,
      { timeoutMs: 3000 }
    );
    assert.strictEqual(validReport.status, 'CONNECTED');
    assert.strictEqual(validReport.tlsHandshakeOk, true);
    assert.strictEqual(validReport.tlsRejectUnauthorized, true);
    assert.strictEqual(validReport.tlsCaSource, 'PGSSLROOTCERT');
    assert.strictEqual(validReport.tlsCertificateCount, 1);
    assert.strictEqual(JSON.stringify(validReport).includes('BEGIN CERTIFICATE'), false);
    assert.strictEqual(JSON.stringify(validReport).includes(secretPw), false);

    // 1b. DNS hostname SNI + strict CA verification via localhost
    const localhostReport = await runPostgresDiagnostics(
      `postgresql://postgres.${EXPECTED_PROJECT_REF}:${secretPw}@localhost:${validServer.port}/postgres`,
      { timeoutMs: 3000 }
    );
    assert.strictEqual(localhostReport.status, 'CONNECTED');
    assert.strictEqual(localhostReport.tlsHandshakeOk, true);
    assert.strictEqual(localhostReport.tlsCaSource, 'PGSSLROOTCERT');

    // 2. OpenPostgresSession with DATABASE_SSL_CA_PATH succeeds over strict TLS
    delete process.env.PGSSLROOTCERT;
    process.env.DATABASE_SSL_CA_PATH = validCaFile;
    const session = await openPostgresSession(
      `postgresql://postgres.${EXPECTED_PROJECT_REF}:${secretPw}@127.0.0.1:${validServer.port}/postgres`
    );
    try {
      const qRes = await session.query('SELECT 1;');
      assert.strictEqual(qRes[0]?.commandTag, 'SELECT 1');
    } finally {
      session.close();
    }

    // 3. Untrusted / wrong CA rejects cleanly (NO fallback to rejectUnauthorized: false)
    const wrongCaReport = await runPostgresDiagnostics(
      `postgresql://postgres.${EXPECTED_PROJECT_REF}:${secretPw}@127.0.0.1:${validServer.port}/postgres`,
      { timeoutMs: 3000, sslCaPath: otherCaFile }
    );
    assert.strictEqual(wrongCaReport.status, 'TLS_ERROR');
    assert.strictEqual(wrongCaReport.tlsHandshakeOk, false);
    assert.strictEqual(wrongCaReport.directMigrationReady, false);

    // 4. Without custom CA, self-signed synthetic server fails strict CA verification with no fallback
    delete process.env.DATABASE_SSL_CA_PATH;
    const noCaReport = await runPostgresDiagnostics(
      `postgresql://postgres.${EXPECTED_PROJECT_REF}:${secretPw}@127.0.0.1:${validServer.port}/postgres`,
      { timeoutMs: 3000 }
    );
    assert.strictEqual(noCaReport.status, 'TLS_ERROR');
    assert.strictEqual(noCaReport.tlsHandshakeOk, false);

    // 5. Valid CA + wrong certificate hostname/SAN fails strict hostname verification
    const wrongHostReport = await probePostgresConnection(
      `postgresql://postgres.${EXPECTED_PROJECT_REF}:${secretPw}@127.0.0.1:${wrongHostServer.port}/postgres`,
      { timeoutMs: 3000, sslCaPath: validCaFile }
    );
    assert.strictEqual(wrongHostReport.status, 'TLS_ERROR');
    assert.strictEqual(wrongHostReport.tlsHandshakeOk, false);

    await assert.rejects(
      () =>
        openPostgresSession(
          `postgresql://postgres.${EXPECTED_PROJECT_REF}:${secretPw}@127.0.0.1:${wrongHostServer.port}/postgres`,
          { sslCaPath: validCaFile }
        ),
      (err: unknown) => err instanceof Error && /hostname|ip|altname|certificate/i.test(err.message)
    );

    // 6. Plaintext server ('N') rejected when CA is configured
    const plaintextReport = await probePostgresConnection(
      `postgresql://postgres.${EXPECTED_PROJECT_REF}:${secretPw}@127.0.0.1:${plaintextPort}/postgres`,
      { timeoutMs: 3000, sslCaPath: validCaFile }
    );
    assert.strictEqual(plaintextReport.status, 'TLS_ERROR');
    assert.ok(plaintextReport.serverMessage?.includes('declined TLS'));

    // 7. Corrupt CA fails cleanly in both diagnostic script and migration runner dry-run
    const corruptReport = await probePostgresConnection(
      `postgresql://postgres.${EXPECTED_PROJECT_REF}:${secretPw}@127.0.0.1:${validServer.port}/postgres`,
      { timeoutMs: 3000, sslCaPath: badCaFile }
    );
    assert.strictEqual(corruptReport.status, 'TLS_ERROR');
    assert.strictEqual(corruptReport.tlsCaSource, 'invalid');

    await assert.rejects(
      () =>
        runMigration008({
          execute: false,
          databaseUrl: `postgresql://postgres.${EXPECTED_PROJECT_REF}:${secretPw}@127.0.0.1:${validServer.port}/postgres`,
          supabaseUrl: `https://${EXPECTED_PROJECT_REF}.supabase.co`,
          expectedChecksum: EXPECTED_MIGRATION_008_SHA256,
          sslCaPath: badCaFile,
        }),
      (err: unknown) => err instanceof Error && err.message.includes('Invalid SSL root CA')
    );

    // 8. Static check: neither check-db-connection.ts nor apply-migration-008.ts ever sets rejectUnauthorized: false
    const diagSrc = fs.readFileSync(path.resolve('backend/scripts/check-db-connection.ts'), 'utf8');
    const runnerSrc = fs.readFileSync(path.resolve('backend/scripts/apply-migration-008.ts'), 'utf8');
    assert.strictEqual(/rejectUnauthorized\s*:\s*false/.test(diagSrc), false);
    assert.strictEqual(/rejectUnauthorized\s*:\s*false/.test(runnerSrc), false);
  } finally {
    if (prevPgRoot !== undefined) process.env.PGSSLROOTCERT = prevPgRoot;
    else delete process.env.PGSSLROOTCERT;
    if (prevDbCa !== undefined) process.env.DATABASE_SSL_CA_PATH = prevDbCa;
    else delete process.env.DATABASE_SSL_CA_PATH;

    await validServer.close();
    await wrongHostServer.close();
    await new Promise<void>((resolve) => {
      plaintextServer.closeAllConnections?.();
      plaintextServer.close(() => resolve());
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

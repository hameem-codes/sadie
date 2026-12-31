/**
 * ADRAB / SADIE — Safe Direct PostgreSQL Connection Diagnostic Tool
 *
 * Inspects `DATABASE_URL` structure and tests direct TCP + TLS + SCRAM-SHA-256
 * PostgreSQL authentication without EVER printing passwords, tokens, or full
 * connection strings. Does NOT modify `.env`, reset credentials, or run migrations.
 *
 * Usage:
 *   npx tsx backend/scripts/check-db-connection.ts
 */

import 'dotenv/config';
import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import { pathToFileURL } from 'node:url';
import {
  buildStrictPgTlsOptions,
  loadStrictPostgresTlsConfig,
  type PostgresTlsCaSource,
  type ResolvedPostgresTlsConfig,
} from '../config/postgres-tls.js';

export interface DatabaseUrlMetadata {
  present: boolean;
  validStructure: boolean;
  protocol: string | null;
  hostname: string | null;
  port: number | null;
  database: string | null;
  username: string | null;
  usernameFormat: 'supavisor_project_scoped' | 'bare_postgres' | 'custom' | 'missing';
  projectRefFromUsername: string | null;
  projectRefFromSupabaseUrl: string | null;
  projectRefMatches: boolean | null;
  poolerMode: 'supavisor_session_5432' | 'supavisor_transaction_6543' | 'direct_or_custom';
  passwordPresent: boolean;
  passwordLength: number;
  hasPercentEncoding: boolean;
  hasWhitespaceOrQuotes: boolean;
  structuralWarnings: string[];
  structuralErrors: string[];
}

export type DiagnosticCategory =
  | 'CONNECTED'
  | 'MISSING_URL'
  | 'INVALID_STRUCTURE'
  | 'DNS_ERROR'
  | 'NETWORK_ERROR'
  | 'TLS_ERROR'
  | 'AUTH_FAILED'
  | 'SERVER_ERROR'
  | 'TIMEOUT';

export interface PostgresDiagnosticReport {
  timestamp: string;
  metadata: DatabaseUrlMetadata;
  dnsResolved: boolean;
  dnsAddresses: string[];
  tlsHandshakeOk: boolean;
  tlsCertificateWarning: string | null;
  tlsCaSource?: PostgresTlsCaSource | 'invalid';
  tlsCertificateCount?: number;
  tlsRejectUnauthorized?: true;
  authMechanismOffered: string | null;
  status: DiagnosticCategory;
  sqlState: string | null;
  serverMessage: string | null;
  detail: string | null;
  latencyMs: number;
  directMigrationReady: boolean;
}

/**
 * Parses `DATABASE_URL` into non-secret structural metadata.
 * Never returns or logs the password or full URI.
 */
export function parseDatabaseUrlMetadata(
  rawUrl: string | undefined,
  supabaseUrl?: string
): DatabaseUrlMetadata {
  const structuralWarnings: string[] = [];
  const structuralErrors: string[] = [];

  let projectRefFromSupabaseUrl: string | null = null;
  if (supabaseUrl) {
    try {
      const s = new URL(supabaseUrl.trim());
      if (s.hostname.endsWith('.supabase.co')) {
        projectRefFromSupabaseUrl = s.hostname.split('.')[0] || null;
      }
    } catch {
      // Ignore malformed SUPABASE_URL here
    }
  }

  if (!rawUrl || rawUrl.trim().length === 0) {
    structuralErrors.push('DATABASE_URL is missing or empty.');
    return {
      present: false,
      validStructure: false,
      protocol: null,
      hostname: null,
      port: null,
      database: null,
      username: null,
      usernameFormat: 'missing',
      projectRefFromUsername: null,
      projectRefFromSupabaseUrl,
      projectRefMatches: null,
      poolerMode: 'direct_or_custom',
      passwordPresent: false,
      passwordLength: 0,
      hasPercentEncoding: false,
      hasWhitespaceOrQuotes: false,
      structuralWarnings,
      structuralErrors,
    };
  }

  const trimmed = rawUrl.trim();
  const hasWhitespaceOrQuotes =
    rawUrl !== trimmed || /^['"]|['"]$/.test(trimmed) || /\s/.test(trimmed);
  if (hasWhitespaceOrQuotes) {
    structuralWarnings.push('DATABASE_URL contains surrounding whitespace or quotes.');
  }

  // Detect multiple '@' symbols which typically indicates an unencoded '@' in password
  const atCount = (trimmed.split('@').length - 1);
  if (atCount > 1) {
    structuralErrors.push(
      'DATABASE_URL contains multiple "@" characters. Special characters (such as "@") in the password must be URL-encoded.'
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    structuralErrors.push(
      'DATABASE_URL could not be parsed as a valid URL (check protocol and URL-encoding of special characters in password).'
    );
    return {
      present: true,
      validStructure: false,
      protocol: null,
      hostname: null,
      port: null,
      database: null,
      username: null,
      usernameFormat: 'missing',
      projectRefFromUsername: null,
      projectRefFromSupabaseUrl,
      projectRefMatches: null,
      poolerMode: 'direct_or_custom',
      passwordPresent: false,
      passwordLength: 0,
      hasPercentEncoding: false,
      hasWhitespaceOrQuotes,
      structuralWarnings,
      structuralErrors,
    };
  }

  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    structuralErrors.push(`Expected protocol postgres:// or postgresql://, found "${parsed.protocol}".`);
  }

  const hostname = parsed.hostname || null;
  if (!hostname) {
    structuralErrors.push('Hostname is missing from DATABASE_URL.');
  }

  const port = parsed.port ? parseInt(parsed.port, 10) : 5432;
  if (isNaN(port) || port <= 0 || port > 65535) {
    structuralErrors.push(`Invalid port "${parsed.port}".`);
  }

  const database = parsed.pathname.replace(/^\/+/, '') || 'postgres';
  const username = parsed.username ? decodeURIComponent(parsed.username) : null;
  if (!username) {
    structuralErrors.push('Database username is missing from DATABASE_URL.');
  }

  let decodedPassword = '';
  try {
    decodedPassword = decodeURIComponent(parsed.password || '');
  } catch {
    structuralErrors.push('Password contains invalid "%" escape sequence (must URL-encode literal "%" as "%25").');
  }

  const authoritySegment = trimmed.split('://')[1]?.split('@')[0] || '';
  const rawPasswordSegment = authoritySegment.includes(':')
    ? authoritySegment.slice(authoritySegment.indexOf(':') + 1)
    : '';
  const hasPercentEncoding = /%[0-9A-Fa-f]{2}/.test(rawPasswordSegment);

  if (!decodedPassword) {
    structuralErrors.push('Database password is empty in DATABASE_URL.');
  }

  // Classify Supabase username & pooler mode
  let usernameFormat: DatabaseUrlMetadata['usernameFormat'] = 'missing';
  let projectRefFromUsername: string | null = null;
  if (username) {
    if (username.startsWith('postgres.') && username.length > 'postgres.'.length) {
      usernameFormat = 'supavisor_project_scoped';
      projectRefFromUsername = username.slice('postgres.'.length);
    } else if (username === 'postgres') {
      usernameFormat = 'bare_postgres';
    } else {
      usernameFormat = 'custom';
    }
  }

  const isPoolerHost = Boolean(hostname && hostname.includes('.pooler.supabase.com'));
  const poolerMode: DatabaseUrlMetadata['poolerMode'] = isPoolerHost
    ? port === 6543
      ? 'supavisor_transaction_6543'
      : 'supavisor_session_5432'
    : 'direct_or_custom';

  if (isPoolerHost && usernameFormat === 'bare_postgres') {
    structuralErrors.push(
      'Supavisor pooler requires username "postgres.<project_ref>", not bare "postgres".'
    );
  }

  if (poolerMode === 'supavisor_transaction_6543') {
    structuralWarnings.push(
      'Port 6543 uses Supavisor transaction mode; DDL migrations with session locks/transactions should use session mode on port 5432.'
    );
  }

  const projectRefMatches =
    projectRefFromUsername && projectRefFromSupabaseUrl
      ? projectRefFromUsername === projectRefFromSupabaseUrl
      : null;

  if (projectRefMatches === false) {
    structuralErrors.push(
      `Project ref in DATABASE_URL username (${projectRefFromUsername}) does not match SUPABASE_URL (${projectRefFromSupabaseUrl}).`
    );
  }

  return {
    present: true,
    validStructure: structuralErrors.length === 0,
    protocol: parsed.protocol,
    hostname,
    port,
    database,
    username,
    usernameFormat,
    projectRefFromUsername,
    projectRefFromSupabaseUrl,
    projectRefMatches,
    poolerMode,
    passwordPresent: decodedPassword.length > 0,
    passwordLength: decodedPassword.length,
    hasPercentEncoding,
    hasWhitespaceOrQuotes,
    structuralWarnings,
    structuralErrors,
  };
}

function buildPgFrame(typeChar: string | null, payload: Buffer): Buffer {
  if (typeChar === null) {
    const len = 4 + payload.length;
    const buf = Buffer.alloc(len);
    buf.writeInt32BE(len, 0);
    payload.copy(buf, 4);
    return buf;
  }
  const len = 4 + payload.length;
  const buf = Buffer.alloc(1 + len);
  buf.writeUInt8(typeChar.charCodeAt(0), 0);
  buf.writeInt32BE(len, 1);
  payload.copy(buf, 5);
  return buf;
}

function parsePgErrorFields(payload: Buffer): { sqlState: string | null; message: string | null; detail: string | null } {
  let offset = 0;
  let sqlState: string | null = null;
  let message: string | null = null;
  let detail: string | null = null;

  while (offset < payload.length) {
    const fieldType = payload.readUInt8(offset++);
    if (fieldType === 0) break;
    const endIdx = payload.indexOf(0, offset);
    if (endIdx === -1) break;
    const val = payload.toString('utf8', offset, endIdx);
    offset = endIdx + 1;

    const ch = String.fromCharCode(fieldType);
    if (ch === 'C') sqlState = val;
    else if (ch === 'M') message = val;
    else if (ch === 'D') detail = val;
  }

  return { sqlState, message, detail };
}

function xorBuffers(a: Buffer, b: Buffer): Buffer {
  const out = Buffer.alloc(a.length);
  for (let i = 0; i < a.length; i++) {
    out[i] = a[i] ^ b[i];
  }
  return out;
}

function parseScramAttributes(input: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const part of input.split(',')) {
    const eq = part.indexOf('=');
    if (eq > 0) {
      map[part.slice(0, eq)] = part.slice(eq + 1);
    }
  }
  return map;
}

/**
 * Probes direct PostgreSQL connectivity over TCP + SSL + SCRAM-SHA-256 without
 * storing, exposing, or modifying credentials.
 */
export interface PostgresDiagnosticOptions {
  supabaseUrl?: string;
  timeoutMs?: number;
  sslCaPath?: string;
  caPem?: string | Buffer;
  requireExplicitCa?: boolean;
}

/**
 * Probes direct PostgreSQL connectivity over TCP + strict TLS + SCRAM-SHA-256 without
 * storing, exposing, or modifying credentials. Enforces `rejectUnauthorized: true`
 * and hostname verification unconditionally (never falls back to insecure TLS).
 */
export async function probePostgresConnection(
  rawUrl: string | undefined,
  options: PostgresDiagnosticOptions = {}
): Promise<PostgresDiagnosticReport> {
  const startMs = Date.now();
  const timeoutMs = options.timeoutMs ?? 6000;
  const metadata = parseDatabaseUrlMetadata(rawUrl, options.supabaseUrl);

  const baseReport = (
    status: DiagnosticCategory,
    overrides: Partial<PostgresDiagnosticReport> = {}
  ): PostgresDiagnosticReport => ({
    timestamp: new Date().toISOString(),
    metadata,
    dnsResolved: false,
    dnsAddresses: [],
    tlsHandshakeOk: false,
    tlsCertificateWarning: null,
    tlsRejectUnauthorized: true,
    authMechanismOffered: null,
    status,
    sqlState: null,
    serverMessage: null,
    detail: null,
    latencyMs: Date.now() - startMs,
    directMigrationReady: status === 'CONNECTED',
    ...overrides,
  });

  if (!metadata.present) {
    return baseReport('MISSING_URL', { serverMessage: 'DATABASE_URL is not set.' });
  }
  if (!metadata.validStructure || !metadata.hostname || !metadata.port || !metadata.username || !metadata.database) {
    return baseReport('INVALID_STRUCTURE', {
      serverMessage: metadata.structuralErrors.join(' '),
    });
  }

  let tlsConfig: ResolvedPostgresTlsConfig;
  try {
    tlsConfig = loadStrictPostgresTlsConfig({
      caPem: options.caPem,
      sslCaPath: options.sslCaPath,
      requireExplicitCa: options.requireExplicitCa,
    });
  } catch (caErr: any) {
    const errMsg = caErr?.message || 'Invalid SSL root CA configuration.';
    return baseReport('TLS_ERROR', {
      tlsCaSource: 'invalid',
      tlsCertificateWarning: errMsg,
      serverMessage: errMsg,
    });
  }

  let password = '';
  try {
    password = decodeURIComponent(new URL(rawUrl!.trim()).password);
  } catch {
    return baseReport('INVALID_STRUCTURE', { serverMessage: 'Failed to decode password from DATABASE_URL.' });
  }

  let dnsAddresses: string[] = [];
  try {
    const records = await dns.lookup(metadata.hostname, { all: true });
    dnsAddresses = records.map((r) => `${r.address} (IPv${r.family})`);
  } catch (err: any) {
    return baseReport('DNS_ERROR', {
      serverMessage: `DNS lookup failed for ${metadata.hostname} (${err?.code || err?.message || 'ENOTFOUND'}).`,
    });
  }

  const host = metadata.hostname;
  const port = metadata.port;
  const username = metadata.username;
  const database = metadata.database;

  return await new Promise<PostgresDiagnosticReport>((resolve) => {
    let settled = false;
    let activeSocket: net.Socket | tls.TLSSocket | null = null;
    let buffer = Buffer.alloc(0);
    let waitingSslReply = true;
    let tlsHandshakeOk = false;
    let tlsCertificateWarning: string | null = null;
    let authMechanismOffered: string | null = null;

    // SCRAM-SHA-256 state
    const clientNonce = crypto.randomBytes(18).toString('base64url');
    const clientFirstBare = `n=,r=${clientNonce}`;
    let expectedServerSig: Buffer | null = null;

    const finish = (report: PostgresDiagnosticReport) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        activeSocket?.destroy();
      } catch {
        // Ignore close errors
      }
      resolve(report);
    };

    const timer = setTimeout(() => {
      finish(
        baseReport('TIMEOUT', {
          dnsResolved: true,
          dnsAddresses,
          tlsHandshakeOk,
          tlsCertificateWarning,
          authMechanismOffered,
          serverMessage: `Connection timed out after ${timeoutMs}ms.`,
        })
      );
    }, timeoutMs);

    const sendStartup = () => {
      const startupBody = Buffer.from(
        `user\0${username}\0database\0${database}\0\0`,
        'utf8'
      );
      const header = Buffer.alloc(4);
      header.writeInt32BE(196608, 0); // Protocol 3.0
      activeSocket!.write(buildPgFrame(null, Buffer.concat([header, startupBody])));
    };

    const attachStream = (sock: net.Socket | tls.TLSSocket) => {
      activeSocket = sock;

      sock.on('error', (err: any) => {
        const msg = err?.message || String(err);
        const isTls = msg.toLowerCase().includes('tls') || msg.toLowerCase().includes('cert') || err?.code?.startsWith('ERR_TLS');
        finish(
          baseReport(isTls ? 'TLS_ERROR' : 'NETWORK_ERROR', {
            dnsResolved: true,
            dnsAddresses,
            tlsHandshakeOk,
            tlsCertificateWarning,
            authMechanismOffered,
            serverMessage: msg,
          })
        );
      });

      sock.on('data', (chunk: Buffer) => {
        if (waitingSslReply) {
          waitingSslReply = false;
          const reply = chunk.readUInt8(0);
          if (reply === 0x53 /* 'S' */) {
            sock.removeAllListeners('data');
            sock.removeAllListeners('error');
            const tlsSock = tls.connect(buildStrictPgTlsOptions(host, sock as net.Socket, tlsConfig));
            activeSocket = tlsSock;
            tlsSock.once('secureConnect', () => {
              if (!tlsSock.authorized) {
                const authErr = String(tlsSock.authorizationError || 'TLS peer certificate authorization failed.');
                finish(
                  baseReport('TLS_ERROR', {
                    dnsResolved: true,
                    dnsAddresses,
                    tlsHandshakeOk: false,
                    tlsCaSource: tlsConfig.caSource,
                    tlsCertificateCount: tlsConfig.certificateCount,
                    tlsCertificateWarning: authErr,
                    serverMessage: authErr,
                  })
                );
                return;
              }
              tlsHandshakeOk = true;
              attachStream(tlsSock);
              sendStartup();
            });
            tlsSock.on('error', (tlsErr: any) => {
              const errMsg = tlsErr?.message || 'TLS handshake failed';
              finish(
                baseReport('TLS_ERROR', {
                  dnsResolved: true,
                  dnsAddresses,
                  tlsHandshakeOk: false,
                  tlsCaSource: tlsConfig.caSource,
                  tlsCertificateCount: tlsConfig.certificateCount,
                  tlsCertificateWarning: errMsg,
                  serverMessage: errMsg,
                })
              );
            });
            return;
          }
          // Server declined SSL ('N') -> reject immediately if strict CA is configured
          if (tlsConfig.ca || options.requireExplicitCa) {
            finish(
              baseReport('TLS_ERROR', {
                dnsResolved: true,
                dnsAddresses,
                tlsHandshakeOk: false,
                tlsCaSource: tlsConfig.caSource,
                tlsCertificateCount: tlsConfig.certificateCount,
                tlsCertificateWarning: 'PostgreSQL server declined TLS despite SSL CA configuration.',
                serverMessage: 'PostgreSQL server declined TLS despite SSL CA configuration.',
              })
            );
            return;
          }
          // Plaintext ('N') permitted only for unencrypted local mock socket tests without CA
          if (chunk.length > 1) {
            buffer = Buffer.concat([buffer, chunk.subarray(1)]);
          }
          sendStartup();
          return;
        }

        buffer = Buffer.concat([buffer, chunk]);
        while (buffer.length >= 5) {
          const msgType = String.fromCharCode(buffer.readUInt8(0));
          const msgLen = buffer.readInt32BE(1);
          if (msgLen < 4 || buffer.length < 1 + msgLen) break;

          const payload = buffer.subarray(5, 1 + msgLen);
          buffer = buffer.subarray(1 + msgLen);

          if (msgType === 'E') {
            const { sqlState, message, detail } = parsePgErrorFields(payload);
            const isAuthErr = sqlState === '28P01' || sqlState === '28000';
            finish(
              baseReport(isAuthErr ? 'AUTH_FAILED' : 'SERVER_ERROR', {
                dnsResolved: true,
                dnsAddresses,
                tlsHandshakeOk,
                tlsCertificateWarning,
                authMechanismOffered,
                sqlState,
                serverMessage: message,
                detail,
              })
            );
            return;
          }

          if (msgType === 'R') {
            const authCode = payload.readInt32BE(0);
            if (authCode === 0) {
              // AuthenticationOk
              try {
                activeSocket?.write(buildPgFrame('X', Buffer.alloc(0)));
              } catch {
                // Ignore
              }
              finish(
                baseReport('CONNECTED', {
                  dnsResolved: true,
                  dnsAddresses,
                  tlsHandshakeOk,
                  tlsCertificateWarning,
                  tlsCaSource: tlsConfig.caSource,
                  tlsCertificateCount: tlsConfig.certificateCount,
                  authMechanismOffered: authMechanismOffered || 'none',
                  serverMessage: 'PostgreSQL authentication succeeded.',
                })
              );
              return;
            } else if (authCode === 10) {
              // AuthenticationSASL
              const mechs = payload.subarray(4).toString('utf8').split('\0').filter(Boolean);
              authMechanismOffered = mechs.join(', ');
              if (!mechs.includes('SCRAM-SHA-256')) {
                finish(
                  baseReport('SERVER_ERROR', {
                    dnsResolved: true,
                    dnsAddresses,
                    tlsHandshakeOk,
                    tlsCertificateWarning,
                    authMechanismOffered,
                    serverMessage: `Unsupported SASL mechanisms offered: ${authMechanismOffered}`,
                  })
                );
                return;
              }
              const clientFirstMsg = `n,,${clientFirstBare}`;
              const mechBuf = Buffer.from('SCRAM-SHA-256\0', 'utf8');
              const initialBuf = Buffer.from(clientFirstMsg, 'utf8');
              const lenBuf = Buffer.alloc(4);
              lenBuf.writeInt32BE(initialBuf.length, 0);
              activeSocket!.write(buildPgFrame('p', Buffer.concat([mechBuf, lenBuf, initialBuf])));
            } else if (authCode === 11) {
              // AuthenticationSASLContinue
              const serverFirstMsg = payload.subarray(4).toString('utf8');
              const attrs = parseScramAttributes(serverFirstMsg);
              const combinedNonce = attrs['r'];
              const saltB64 = attrs['s'];
              const iterations = parseInt(attrs['i'] || '0', 10);

              if (!combinedNonce?.startsWith(clientNonce) || !saltB64 || !iterations) {
                finish(
                  baseReport('SERVER_ERROR', {
                    dnsResolved: true,
                    dnsAddresses,
                    tlsHandshakeOk,
                    tlsCertificateWarning,
                    authMechanismOffered,
                    serverMessage: 'Malformed SCRAM-SHA-256 server-first challenge.',
                  })
                );
                return;
              }

              const salt = Buffer.from(saltB64, 'base64');
              const saltedPassword = crypto.pbkdf2Sync(password, salt, iterations, 32, 'sha256');
              const clientKey = crypto.createHmac('sha256', saltedPassword).update('Client Key').digest();
              const storedKey = crypto.createHash('sha256').update(clientKey).digest();
              const clientFinalWithoutProof = `c=biws,r=${combinedNonce}`;
              const authMessage = `${clientFirstBare},${serverFirstMsg},${clientFinalWithoutProof}`;
              const clientSignature = crypto.createHmac('sha256', storedKey).update(authMessage).digest();
              const clientProof = xorBuffers(clientKey, clientSignature);
              const serverKey = crypto.createHmac('sha256', saltedPassword).update('Server Key').digest();
              expectedServerSig = crypto.createHmac('sha256', serverKey).update(authMessage).digest();

              const clientFinalMsg = `${clientFinalWithoutProof},p=${clientProof.toString('base64')}`;
              activeSocket!.write(buildPgFrame('p', Buffer.from(clientFinalMsg, 'utf8')));
            } else if (authCode === 12) {
              // AuthenticationSASLFinal
              const serverFinalMsg = payload.subarray(4).toString('utf8');
              const attrs = parseScramAttributes(serverFinalMsg);
              if (attrs['v'] && expectedServerSig) {
                const receivedSig = Buffer.from(attrs['v'], 'base64');
                if (!crypto.timingSafeEqual(receivedSig, expectedServerSig)) {
                  finish(
                    baseReport('AUTH_FAILED', {
                      dnsResolved: true,
                      dnsAddresses,
                      tlsHandshakeOk,
                      tlsCertificateWarning,
                      authMechanismOffered,
                      sqlState: '28P01',
                      serverMessage: 'Server SCRAM-SHA-256 signature verification failed.',
                    })
                  );
                  return;
                }
              }
            }
          }
        }
      });
    };

    const tcpSock = net.createConnection({ host, port });
    attachStream(tcpSock);
    tcpSock.once('connect', () => {
      // PostgreSQL SSLRequest packet: Int32(8), Int32(80877103)
      const sslReq = Buffer.alloc(8);
      sslReq.writeInt32BE(8, 0);
      sslReq.writeInt32BE(80877103, 4);
      tcpSock.write(sslReq);
    });
  });
}

export async function runPostgresDiagnostics(
  rawUrl: string | undefined,
  options: PostgresDiagnosticOptions = {}
): Promise<PostgresDiagnosticReport> {
  return await probePostgresConnection(rawUrl, options);
}

function printReport(report: PostgresDiagnosticReport): void {
  const { metadata } = report;
  console.log('========================================================================');
  console.log('ADRAB / SADIE — Safe Direct PostgreSQL Connection Diagnostic');
  console.log('========================================================================');
  console.log(`Status                 : ${report.status}`);
  console.log(`Direct Migration Ready : ${report.directMigrationReady ? 'YES' : 'NO'}`);
  console.log(`Hostname               : ${metadata.hostname ?? 'N/A'}`);
  console.log(`Port                   : ${metadata.port ?? 'N/A'} (${metadata.poolerMode})`);
  console.log(`Database               : ${metadata.database ?? 'N/A'}`);
  console.log(`Username               : ${metadata.username ?? 'N/A'} (${metadata.usernameFormat})`);
  console.log(`Project Ref Match      : ${metadata.projectRefMatches ?? 'unknown'}`);
  console.log(`Password Configured    : ${metadata.passwordPresent ? `yes (length=${metadata.passwordLength}, percentEncoded=${metadata.hasPercentEncoding})` : 'NO'}`);
  console.log(`DNS Resolved           : ${report.dnsResolved ? report.dnsAddresses.join(', ') : 'NO'}`);
  const tlsLine = report.tlsHandshakeOk
    ? `OK (strict CA verified; source=${report.tlsCaSource ?? 'system_default'}, certs=${report.tlsCertificateCount ?? 0})`
    : report.status === 'TLS_ERROR'
      ? `FAILED (strict verification failed; source=${report.tlsCaSource ?? 'unknown'})`
      : 'NO / SKIPPED';
  console.log(`TLS Handshake          : ${tlsLine}`);
  if (report.tlsCertificateWarning) {
    console.log(`TLS CA Note            : ${report.tlsCertificateWarning}`);
  }
  console.log(`Auth Mechanism         : ${report.authMechanismOffered ?? 'N/A'}`);
  console.log(`SQLSTATE               : ${report.sqlState ?? 'N/A'}`);
  console.log(`Server Message         : ${report.serverMessage ?? 'N/A'}`);
  if (report.detail) {
    console.log(`Detail                 : ${report.detail}`);
  }
  console.log(`Latency                : ${report.latencyMs}ms`);
  if (metadata.structuralWarnings.length > 0) {
    console.log(`Warnings               : ${metadata.structuralWarnings.join(' | ')}`);
  }
  if (metadata.structuralErrors.length > 0) {
    console.log(`Structure Errors       : ${metadata.structuralErrors.join(' | ')}`);
  }
  console.log('========================================================================');
}

const isMainModule =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  const report = await runPostgresDiagnostics(process.env.DATABASE_URL, {
    supabaseUrl: process.env.SUPABASE_URL,
  });
  printReport(report);
  process.exit(report.status === 'CONNECTED' ? 0 : 1);
}

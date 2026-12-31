/**
 * ADRAB / SADIE — Strict PostgreSQL TLS & CA Certificate Configuration
 *
 * Centralizes CA loading, PEM/X.509 validation, and strict `tls.ConnectionOptions`
 * construction across all direct PostgreSQL clients (diagnostics & migration runners).
 *
 * Security Invariants:
 * - Reads CA certificate path from explicit options, `PGSSLROOTCERT`, or `DATABASE_SSL_CA_PATH`.
 * - Passes CA contents explicitly to Node `tls.connect({ ca, rejectUnauthorized: true, ... })`.
 * - Enforces `rejectUnauthorized: true` and hostname verification (`servername` + `tls.checkServerIdentity`).
 * - Never permits insecure TLS fallback (`rejectUnauthorized: false` is prohibited).
 * - Fails clearly on missing, unreadable, empty, or malformed CA certificates.
 * - Never logs certificate contents, credentials, or secrets.
 */

import fs from 'node:fs';
import path from 'node:path';
import tls from 'node:tls';
import crypto from 'node:crypto';
import net from 'node:net';

export type PostgresTlsCaSource =
  | 'option_pem'
  | 'option_path'
  | 'PGSSLROOTCERT'
  | 'DATABASE_SSL_CA_PATH'
  | 'system_default';

export interface PostgresTlsLoadOptions {
  caPem?: string | Buffer;
  sslCaPath?: string;
  requireExplicitCa?: boolean;
}

export interface ResolvedPostgresTlsConfig {
  ca?: Buffer;
  caPath?: string;
  caSource: PostgresTlsCaSource;
  certificateCount: number;
  rejectUnauthorized: true;
}

const PEM_CERT_BLOCK_RE = /-----BEGIN CERTIFICATE-----[\r\n]+[\s\S]*?-----END CERTIFICATE-----/g;

/**
 * Parses and validates one or more PEM-encoded X.509 certificates without
 * exposing any certificate contents in error messages.
 */
export function parseAndValidateCaPem(
  pem: string | Buffer,
  sourceLabel: string
): { pemBuffer: Buffer; certificateCount: number } {
  const pemBuffer = Buffer.isBuffer(pem) ? pem : Buffer.from(pem, 'utf8');
  const text = pemBuffer.toString('utf8');

  if (!text.trim()) {
    throw new Error(`SSL root CA certificate from ${sourceLabel} is empty.`);
  }

  const blocks = text.match(PEM_CERT_BLOCK_RE) ?? [];
  if (blocks.length === 0) {
    throw new Error(
      `Invalid SSL root CA certificate from ${sourceLabel}: no valid PEM CERTIFICATE block found.`
    );
  }

  for (let i = 0; i < blocks.length; i++) {
    try {
      new crypto.X509Certificate(blocks[i]);
    } catch (err: any) {
      const reason = err?.code || err?.message || 'malformed ASN.1/DER structure';
      throw new Error(
        `Invalid SSL root CA certificate #${i + 1} from ${sourceLabel}: ${reason}.`
      );
    }
  }

  try {
    tls.createSecureContext({ ca: pemBuffer });
  } catch (err: any) {
    const reason = err?.code || err?.message || 'failed to construct OpenSSL trust store';
    throw new Error(
      `Invalid SSL root CA trust bundle from ${sourceLabel}: ${reason}.`
    );
  }

  return { pemBuffer, certificateCount: blocks.length };
}

/**
 * Loads and validates strict PostgreSQL TLS configuration from explicit options,
 * `PGSSLROOTCERT`, or `DATABASE_SSL_CA_PATH`.
 */
export function loadStrictPostgresTlsConfig(
  options: PostgresTlsLoadOptions = {},
  rawEnv: Record<string, string | undefined> = process.env
): ResolvedPostgresTlsConfig {
  if (options.caPem !== undefined) {
    const { pemBuffer, certificateCount } = parseAndValidateCaPem(
      options.caPem,
      'explicit caPem option'
    );
    return {
      ca: pemBuffer,
      caSource: 'option_pem',
      certificateCount,
      rejectUnauthorized: true,
    };
  }

  let selectedPath: string | undefined;
  let caSource: PostgresTlsCaSource = 'system_default';

  const optPath = options.sslCaPath?.trim();
  const pgRootCert = rawEnv.PGSSLROOTCERT?.trim();
  const dbSslCaPath = rawEnv.DATABASE_SSL_CA_PATH?.trim();

  if (optPath) {
    selectedPath = optPath;
    caSource = 'option_path';
  } else if (pgRootCert) {
    selectedPath = pgRootCert;
    caSource = 'PGSSLROOTCERT';
  } else if (dbSslCaPath) {
    selectedPath = dbSslCaPath;
    caSource = 'DATABASE_SSL_CA_PATH';
  }

  if (!selectedPath) {
    if (options.requireExplicitCa) {
      throw new Error(
        'Strict PostgreSQL TLS requires PGSSLROOTCERT or DATABASE_SSL_CA_PATH to be configured with a valid CA certificate file.'
      );
    }
    return {
      caSource: 'system_default',
      certificateCount: 0,
      rejectUnauthorized: true,
    };
  }

  const resolvedPath = path.resolve(selectedPath);

  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolvedPath);
  } catch (err: any) {
    const code = err?.code;
    if (code === 'ENOENT') {
      throw new Error(
        `Configured SSL root CA certificate file (${caSource}) does not exist: ${resolvedPath}`
      );
    }
    throw new Error(
      `Cannot access SSL root CA certificate file (${caSource}) at ${resolvedPath}: ${code || err?.message || 'stat failed'}`
    );
  }

  if (!stat.isFile()) {
    throw new Error(
      `Configured SSL root CA path (${caSource}) is not a regular file: ${resolvedPath}`
    );
  }

  let rawBytes: Buffer;
  try {
    rawBytes = fs.readFileSync(resolvedPath);
  } catch (err: any) {
    throw new Error(
      `Failed to read SSL root CA certificate file (${caSource}) at ${resolvedPath}: ${err?.code || err?.message || 'read failed'}`
    );
  }

  const { pemBuffer, certificateCount } = parseAndValidateCaPem(
    rawBytes,
    `${caSource} (${resolvedPath})`
  );

  return {
    ca: pemBuffer,
    caPath: resolvedPath,
    caSource,
    certificateCount,
    rejectUnauthorized: true,
  };
}

/**
 * Constructs strict `tls.ConnectionOptions` for upgrading a PostgreSQL TCP socket.
 * Always enforces `rejectUnauthorized: true` and hostname identity verification.
 */
export function buildStrictPgTlsOptions(
  host: string,
  socket: net.Socket,
  tlsConfig: ResolvedPostgresTlsConfig
): tls.ConnectionOptions {
  const trimmedHost = host?.trim() || '';
  if (!trimmedHost) {
    throw new Error('Cannot establish strict PostgreSQL TLS connection without a target hostname.');
  }

  const isIpLiteral = net.isIP(trimmedHost) !== 0;

  const tlsOptions: tls.ConnectionOptions = {
    socket,
    host: trimmedHost,
    ...(isIpLiteral ? {} : { servername: trimmedHost }),
    rejectUnauthorized: true,
    checkServerIdentity: (_serverName, cert) => tls.checkServerIdentity(trimmedHost, cert),
  };

  if (tlsConfig.ca) {
    tlsOptions.ca = tlsConfig.ca;
  }

  return tlsOptions;
}

# SADIE / ADRAB — Phase 02A Step 06F: Strict PostgreSQL TLS & CA Verification Report

- **Date:** 2026-12-21
- **Repository:** `C:\adrab\sadie1` (`recovery/phase1-phase2a-integration`)
- **Target Database Environment:** `sadie-staging1` (`uwbxalyhjroizaenjzcn`, `aws-0-ap-south-1.pooler.supabase.com:5432`)
- **Certificate Path Verified:** `C:\adrab\certificates\prod-ca-2021.crt` (`1367` bytes, `CN=Supabase Root 2021 CA`, valid `Apr 28 10:56:53 2021 GMT` to `Apr 26 10:56:53 2031 GMT`)
- **Execution Scope:** No database migration (`008`) was executed; staging and production databases and `.env` were not modified.

---

## 1. Root Cause Analysis

Before this change, running `npm run db:check` could report:

```text
TLS Handshake: ENCRYPTED (sslmode=require; strict CA missing Supabase root cert)
```

Three defects caused inconsistent and potentially unsafe TLS behavior:

1. **`backend/scripts/check-db-connection.ts` ignored CA environment variables:** It never read `PGSSLROOTCERT` or `DATABASE_SSL_CA_PATH` and never passed `ca` to `tls.connect()`.
2. **Insecure fallback in `runPostgresDiagnostics()`:** When strict verification failed on custom/self-signed CAs, `runPostgresDiagnostics()` re-probed with `rejectUnauthorized: false`, downgrading verification to unauthenticated encryption (`sslmode=require`).
3. **Lack of shared PEM/X.509 validation & IP-SNI guard:**
   - `backend/config/env.ts` neither exposed nor validated `PGSSLROOTCERT` / `DATABASE_SSL_CA_PATH`.
   - `backend/scripts/apply-migration-008.ts` only checked `fs.existsSync()` and read raw bytes without validating PEM certificate structure or X.509 parsing (`crypto.X509Certificate`), and did not reject empty or malformed PEM files during dry-run.
   - Passing an IP literal into `tls.connect({ servername })` causes Node.js to throw `ERR_INVALID_ARG_VALUE` under RFC 6066; shared handling was needed to preserve `checkServerIdentity` for both DNS hostnames (with SNI `servername`) and IP literals (without SNI `servername`).

---

## 2. Changes Implemented

### 2.1 Shared Strict TLS Helper — `backend/config/postgres-tls.ts`
- Added `parseAndValidateCaPem(pem, sourceLabel)` to require non-empty input, valid `-----BEGIN CERTIFICATE-----` blocks, valid `crypto.X509Certificate` parsing per block, and `tls.createSecureContext({ ca })` construction without ever logging certificate bytes.
- Added `loadStrictPostgresTlsConfig(options, rawEnv)` reading CA paths in deterministic precedence: explicit `caPem` -> explicit `sslCaPath` -> `PGSSLROOTCERT` -> `DATABASE_SSL_CA_PATH`. Fails clearly on missing paths, non-regular files (directories), unreadable files, empty files, or corrupt PEM/ASN.1 content.
- Added `buildStrictPgTlsOptions(host, socket, tlsConfig)` returning strict `tls.ConnectionOptions`:
  - `rejectUnauthorized: true` unconditionally.
  - Explicit `checkServerIdentity: (_serverName, cert) => tls.checkServerIdentity(trimmedHost, cert)`.
  - `servername: trimmedHost` for DNS hostnames (omitted only for IP literals while preserving `checkServerIdentity` against IP SANs).
  - Explicit `ca: tlsConfig.ca` when configured.

### 2.2 Environment Configuration — `backend/config/env.ts` & `.env.example`
- Added `PGSSLROOTCERT` and `DATABASE_SSL_CA_PATH` to `ServerEnv` and `validateEnv()`.
- When either variable is configured, `validateEnv()` validates the CA file via `loadStrictPostgresTlsConfig()` and adds descriptive errors if missing, unreadable, empty, or malformed.
- Updated `getClientSafeEnv()` to assert `PGSSLROOTCERT` and `DATABASE_SSL_CA_PATH` are never exposed in client-safe environment objects.
- Documented `PGSSLROOTCERT` and `DATABASE_SSL_CA_PATH` in `.env.example` (without modifying `.env`). Note: neither variable was persisted in `.env` or Windows Machine/User environment variables on this host, so scripts expecting explicit CA pinning require setting `PGSSLROOTCERT` or `DATABASE_SSL_CA_PATH` in `.env` or the shell environment.

### 2.3 Connection Diagnostic Script — `backend/scripts/check-db-connection.ts`
- Replaced ad-hoc TLS socket creation with `loadStrictPostgresTlsConfig()` and `buildStrictPgTlsOptions()`.
- Removed `rejectUnauthorized` from `PostgresDiagnosticOptions` and deleted the `rejectUnauthorized: false` fallback branch from `runPostgresDiagnostics()`.
- Rejected server plaintext (`'N'`) downgrade responses with `TLS_ERROR` whenever explicit CA configuration is active.
- Preserved non-secret reporting (`tlsCaSource`, `tlsCertificateCount`, `tlsRejectUnauthorized: true`) and never logs PEM contents, passwords, or full `DATABASE_URL` strings.

### 2.4 Migration Runner — `backend/scripts/apply-migration-008.ts`
- Replaced local `resolveSslCaPem()` with `loadStrictPostgresTlsConfig()` and `buildStrictPgTlsOptions()` while keeping `rejectUnauthorized: true` and strict `tlsSock.authorized` verification.
- Added early CA validation in dry-run mode (`runMigration008({ execute: false })`) so misconfigured CA certificates fail before execution.

### 2.5 Automated Tests — `backend/tests/`
- Added `backend/tests/postgres-tls.test.ts` covering:
  - Loading valid CA certificates from `PGSSLROOTCERT` and `DATABASE_SSL_CA_PATH`.
  - Clear failure messages (and zero PEM byte leakage) for missing files, directories, empty files, non-PEM text, corrupt X.509 ASN.1 certs, and missing `requireExplicitCa`.
  - `validateEnv()` CA validation and `getClientSafeEnv()` secret/path isolation.
  - Strict TLS handshakes against in-process TLS mock PostgreSQL servers using synthetic X.509 v3 PKI (`127.0.0.1` IP SAN and `localhost` DNS SNI), rejection of untrusted/absent CAs without fallback, rejection of hostname mismatches (`ERR_TLS_CERT_ALTNAME_INVALID`), rejection of plaintext `'N'` downgrades when CA is configured, and dry-run/session rejection of corrupt CAs.
- Updated `backend/tests/db-connection-diagnostic.test.ts` and `backend/tests/migration-runner-and-rollback.test.ts` so local plaintext `'N'` mock server tests temporarily clear `PGSSLROOTCERT` / `DATABASE_SSL_CA_PATH` in `try/finally` blocks for shell-environment determinism.

---

## 3. Verification Results

All checks below were executed after the final code edits with `PGSSLROOTCERT=C:\adrab\certificates\prod-ca-2021.crt` and `DATABASE_SSL_CA_PATH=C:\adrab\certificates\prod-ca-2021.crt` set in the command environment (and one negative check overriding `PGSSLROOTCERT` to a nonexistent file):

| Check | Command | Outcome | Observed Details |
| :--- | :--- | :--- | :--- |
| PostgreSQL TLS, Diagnostic, Runner, Env & Migration Tests | `.\node_modules\.bin\tsx.cmd --test backend/tests/postgres-tls.test.ts backend/tests/db-connection-diagnostic.test.ts backend/tests/migration-runner-and-rollback.test.ts backend/tests/env.test.ts backend/tests/migrations.test.ts` | **PASS** (exit `0`) | **24 passed, 0 failed, 0 skipped** (`5797.8ms`) |
| Live Staging DB Diagnostic (Valid CA) | `npm.cmd run db:check` | **PASS** (exit `0`) | `Status: CONNECTED`, `Direct Migration Ready: YES`, `TLS Handshake: OK (strict CA verified; source=PGSSLROOTCERT, certs=1)`, `Auth Mechanism: SCRAM-SHA-256`, `Latency: 197ms` |
| Live DB Diagnostic (Missing CA Negative Check) | `npm.cmd run db:check` (with missing path) | **PASS** (rejected, exit `1`) | `Status: TLS_ERROR`, `Direct Migration Ready: NO`, `TLS Handshake: FAILED (strict verification failed; source=invalid)`, failed immediately in `3ms` with no insecure fallback |
| Migration 008 Runner Dry-Run | `.\node_modules\.bin\tsx.cmd backend/scripts/apply-migration-008.ts` | **PASS** (exit `0`) | `Target Project Ref: uwbxalyhjroizaenjzcn`, `SHA-256 Checksum: 043425e3e540fbd5a157f8d536ca60a47bef44e909f4506d90efa19e262c7230`, `TLS Configuration: strict (rejectUnauthorized=true, source=PGSSLROOTCERT, certs=1)`, `MODE: DRY-RUN VERIFIED` |
| Backend Lint | `.\node_modules\.bin\oxlint.cmd backend/ api/` | **PASS** (exit `0`) | `0 errors`, `4` pre-existing `no-unused-vars` warnings in `backend/tests/frontend-auth.test.ts` and `backend/tests/frontend-case-management.test.ts` across `80` files |

---

## 4. Security & Operational Notes

- `rejectUnauthorized: false` is absent across `backend/config/postgres-tls.ts`, `backend/scripts/check-db-connection.ts`, and `backend/scripts/apply-migration-008.ts`.
- Neither `.env` nor staging/production database state was altered, and Migration `008` remains unapplied (`DRY-RUN VERIFIED` only).
- Note for local shell convenience: `C:\adrab\sadie1\.env` currently does not define `PGSSLROOTCERT` or `DATABASE_SSL_CA_PATH` on disk; when running outside a shell that already exports those variables, add `PGSSLROOTCERT=C:\adrab\certificates\prod-ca-2021.crt` (and optionally `DATABASE_SSL_CA_PATH=C:\adrab\certificates\prod-ca-2021.crt`) to `.env` if you want explicit CA pinning persisted across new terminals.

# PHASE 02A STEP 06E — Independent Logical Backup Readiness & Gap Report

**Date:** 2026-12-21  
**Repository:** `C:\adrab\sadie1`  
**Branch:** `recovery/phase1-phase2a-integration`  
**Target Database:** `sadie-staging1` (`uwbxalyhjroizaenjzcn` — `aws-0-ap-south-1.pooler.supabase.com:5432`, PostgreSQL `17.12`)  
**Safety Status:** Migration `008` was **NOT** executed; staging and production remain untouched; TLS certificate verification was **NOT** weakened; no database credentials were printed or stored.

---

## 1. Executive Verdict

- **Complete Independent Logical Backup Created:** **`NO (BLOCKED BY MISSING PREREQUISITES)`**
- **Independent Temporary Restore Possible Right Now:** **`NO (BLOCKED BY MISSING PREREQUISITES)`**

Under strict security requirements (**certificate verification enabled** + complete schema/data/functions/triggers/policies/grants/sequences/migration-history export), a complete backup cannot currently be produced or test-restored from this workstation without installing PostgreSQL client tools and providing Supabase's SSL root CA certificate.

---

## 2. Observed Tooling & Environment Inspection

| Tool / Setting | Observed Status | Path / Notes |
| --- | --- | --- |
| `pg_dump` | **NOT INSTALLED** | Absent from `PATH` and `C:\Program Files\PostgreSQL` / `x86` |
| `pg_restore` | **NOT INSTALLED** | Absent from `PATH` and standard install paths |
| `psql` | **NOT INSTALLED** | Absent from `PATH` |
| `supabase` CLI | **NOT INSTALLED** | Absent from `PATH` |
| `docker` | **INSTALLED (`29.10.2`)** | `docker.exe` running; only cached image is `node:22-alpine` (no `postgres` image) |
| `PGSSLROOTCERT` | **UNSET (`false`)** | No `.crt`/`.pem` CA files found in repo, `.postgresql`, or `Downloads` |
| `DATABASE_SSL_CA_PATH` | **UNSET (`false`)** | Required by [apply-migration-008.ts](file:///c:/adrab/sadie1/backend/scripts/apply-migration-008.ts) for strict CA verification |
| `PGSSLMODE` | **UNSET** | Strict verification requires `verify-full` with Supabase CA |
| `SUPABASE_ACCESS_TOKEN` | **UNSET (`false`)** | Management API snapshot/branch inspection unavailable |

---

## 3. Secure Connection Verification Result (Strict TLS Enabled)

Running `probePostgresConnection` from [check-db-connection.ts](file:///c:/adrab/sadie1/backend/scripts/check-db-connection.ts) with `rejectUnauthorized: true` against `DATABASE_URL` (`aws-0-ap-south-1.pooler.supabase.com:5432`) returned:

- **Status:** `TLS_ERROR`
- **TLS Handshake OK:** `false`
- **Certificate Chain Error:** `self-signed certificate in certificate chain`

Because default OS/Node trust stores do not include Supabase's internal/pooler root CA (`prod-ca-2021.crt`), enforcing strict certificate verification prevents connecting directly over PostgreSQL TCP until the Supabase root CA certificate is downloaded and configured via `PGSSLROOTCERT` / `DATABASE_SSL_CA_PATH`. Per strict security policy, TLS verification was **not** weakened (`rejectUnauthorized: false` was not used).

---

## 4. Why Existing Local Snapshot & PostgREST Are Not Complete Backups

1. **[staging_pre_008_snapshot.json](file:///c:/adrab/sadie1/reports/backups/staging_pre_008_snapshot.json):** Captures only pre-`008` `pg_policies`, `pg_proc`, `pg_trigger`, `adrab_meta.migration_history`, and aggregate row counts — it does **not** export table/index/constraint DDL, sequences, table row data (`cases`, `profiles`, `research_documents`, `research_document_chunks`, etc.), or grants/ACLs on tables and sequences.
2. **PostgREST (`@supabase/supabase-js`):** Exposes REST table operations on `public` only and cannot dump schemas (`adrab_meta`), DDL, functions, triggers, RLS policies, grants, or sequences.

---

## 5. Exact Missing Items Required to Produce & Restore-Test the Backup

1. **Missing Certificate Authority File (`prod-ca-2021.crt`):**
   - Download Supabase's PostgreSQL SSL certificate bundle from **Supabase Dashboard → `sadie-staging1` (`uwbxalyhjroizaenjzcn`) → Project Settings → Database → SSL Configuration**.
   - Place it outside git-committed secrets (or gitignored, e.g., `C:\adrab\sadie1\certs\prod-ca-2021.crt`) and set:
     - `PGSSLROOTCERT=C:\adrab\sadie1\certs\prod-ca-2021.crt`
     - `DATABASE_SSL_CA_PATH=C:\adrab\sadie1\certs\prod-ca-2021.crt`
2. **Missing PostgreSQL 17 Client Binaries (`pg_dump`, `pg_restore`, `psql`):**
   - Install PostgreSQL `17.x` client tools on Windows (matching staging's `PostgreSQL 17.12`), **or** pull an official `postgres:17` Docker image (`docker pull postgres:17-alpine`) on the already-running Docker Desktop engine (`29.10.2`).
3. **Missing Temporary Restoration Target:**
   - Restoration testing requires an isolated temporary PostgreSQL 17 instance (e.g., an ephemeral local Docker `postgres:17` container with pre-created Supabase role stubs `anon`, `authenticated`, `service_role`, `supabase_admin`, plus stub `auth.users` / `auth.uid()` if restoring RLS/FKs cleanly), never `sadie-staging1` or production.

---

## 6. Recommended Safe Backup & Restore Verification Procedure (Once Prerequisites Are Present)

1. **Export Full Logical Backup (Strict TLS `verify-full`, No Credentials Stored):**
   ```powershell
   $ts = Get-Date -Format "yyyyMMdd_HHmmss"
   $env:PGSSLMODE = "verify-full"
   $env:PGSSLROOTCERT = "C:\adrab\sadie1\certs\prod-ca-2021.crt"
   pg_dump "$env:DATABASE_URL" `
     --format=custom `
     --schema=public --schema=adrab_meta `
     --no-owner `
     --file="reports/backups/sadie_staging_pre008_$ts.dump"
   ```
   *(If you prefer plain inspectable SQL alongside `.dump`, run `--format=plain --inserts` with `-f "reports/backups/sadie_staging_pre008_$ts.sql"`; never echo `$env:DATABASE_URL`.)*
2. **Generate SHA-256 Checksum & Verify Archive TOC:**
   ```powershell
   Get-FileHash -Algorithm SHA256 "reports/backups/sadie_staging_pre008_$ts.dump" |
     Out-File "reports/backups/sadie_staging_pre008_$ts.dump.sha256"
   pg_restore --list "reports/backups/sadie_staging_pre008_$ts.dump"
   ```
3. **Verify Independent Restoration Against a Temporary Local PostgreSQL 17 Container:**
   - Spin up ephemeral `postgres:17` on Docker, create minimal Supabase role/auth stubs (`auth` schema + `auth.users` + `anon` / `authenticated` / `service_role`), restore with `pg_restore --exit-on-error`, and verify restored `adrab_meta.migration_history` (`001`–`007`), `19` `public` tables, `47` `pg_policies`, `4` functions + `proacl`, sequences, and `30` `research_documents` rows before destroying the temporary container.

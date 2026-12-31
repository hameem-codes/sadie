# PHASE 02A STEP 03 — Safe Direct PostgreSQL Connection Diagnostic Report

**Date:** 2026-12-20  
**Repository:** `C:\adrab\sadie1`  
**Branch:** `recovery/phase1-phase2a-integration`  
**Target Project:** `sadie-staging1` (ref `uwbxalyhjroizaenjzcn`)  
**Safety Compliance:** `.env` was NOT modified, no passwords or full connection strings were printed, no database credentials were reset, and Migration `008` was NOT applied.

---

## 1. Configuration & Dependency Inspection

1. **Runtime Persistence vs. Direct PostgreSQL:**
   - The application runtime ([backend/db/client.ts](file:///c:/adrab/sadie1/backend/db/client.ts), [postgres-adapter.ts](file:///c:/adrab/sadie1/backend/db/postgres-adapter.ts)) uses `@supabase/supabase-js` over HTTPS PostgREST (`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` / user JWT), **not** `DATABASE_URL`. That is why live staging PostgREST checks succeed despite direct PostgreSQL failing.
   - Direct PostgreSQL (`DATABASE_URL`) is validated in [backend/config/env.ts](file:///c:/adrab/sadie1/backend/config/env.ts) (never exposed via `getClientSafeEnv`) and used for direct administrative SQL connections/migrations.
2. **Database Drivers & Migration Tooling:**
   - Neither `package.json` (`pg` absent) nor `.venv` / [requirements.txt](file:///c:/adrab/sadie1/requirements.txt) (`psycopg` / `psycopg2` / `asyncpg` absent) currently declares a direct PostgreSQL driver, and no local `supabase` CLI is installed.
   - Therefore, [backend/scripts/check-db-connection.ts](file:///c:/adrab/sadie1/backend/scripts/check-db-connection.ts) (`npm run db:check`) was implemented using Node.js built-ins (`node:net`, `node:tls`, `node:crypto`, `node:dns/promises`) + existing `dotenv`, performing a full read-only PostgreSQL v3 `SSLRequest` + `StartupMessage` + `SCRAM-SHA-256` handshake with zero new dependencies and zero secret leakage.

---

## 2. Diagnostic Tooling Created & Observed Output

- **Diagnostic Tool:** [backend/scripts/check-db-connection.ts](file:///c:/adrab/sadie1/backend/scripts/check-db-connection.ts) (invoked via `npm run db:check`)
- **Automated Unit Tests:** [backend/tests/db-connection-diagnostic.test.ts](file:///c:/adrab/sadie1/backend/tests/db-connection-diagnostic.test.ts)

### Actual `npm.cmd run db:check` Result (No Secrets Printed)

| Check Field | Observed Value | Interpretation |
| --- | --- | --- |
| **Environment Loading** | `DATABASE_URL` present (total raw length `112`, no quotes/whitespace) | **OK** (`dotenv` loaded cleanly) |
| **Protocol & Database** | `postgresql:`, database `postgres` | **OK** |
| **Hostname & Port** | `aws-0-ap-south-1.pooler.supabase.com:5432` (`supavisor_session_5432`) | **OK** (Session pooler mode on port `5432` supports DDL & advisory locks) |
| **DNS Resolution** | Pooler IPv4 resolved (`3.111.105.85`, `65.0.195.55`); `db.uwbxalyhjroizaenjzcn.supabase.co` = `ENOTFOUND` | **Pooler Required** on IPv4 network (`db.<ref>` is IPv6-only here) |
| **Username Format** | `postgres.uwbxalyhjroizaenjzcn` (`supavisor_project_scoped`) | **OK** (Matches `SUPABASE_URL` ref `uwbxalyhjroizaenjzcn`) |
| **Password Encoding** | Length `18`, `hasPercentEncoding=false`, no unencoded `@` | **OK** (Structurally valid URI) |
| **Strict TLS Verification** | `self-signed certificate in certificate chain` (`TLS_ERROR` on default Node CA) | **Ancillary Finding:** Requires `sslmode=require` (or Supabase root CA `prod-ca-2021.crt` for `verify-full`) |
| **TLS (`sslmode=require`) + SASL** | Encrypted TLS succeeded → Offered `SCRAM-SHA-256` → **`Status: AUTH_FAILED`** | **CONFIRMED ROOT CAUSE** |
| **SQLSTATE & Server Message** | **`SQLSTATE: 28P01`** — `password authentication failed for user "postgres"` (`750ms`) | Password in `.env` does not match the project's active database password |

---

## 3. Confirmed Root Cause Analysis

Checking each possible cause:
1. **Incorrect password — CONFIRMED.** Supavisor resolved the tenant (`postgres.uwbxalyhjroizaenjzcn`), completed the encrypted TLS handshake (`sslmode=require`), initiated `SCRAM-SHA-256` challenge-response, and rejected the client proof with `SQLSTATE 28P01` (`password authentication failed for user "postgres"`). *(Note: during the earlier read-only audit, `.env` `DATABASE_URL` had password length `22`; it currently has length `18` and still fails authentication, indicating the password in `.env` does not match the database password currently active on `sadie-staging1`.)*
2. **Incorrect pooler username — RULED OUT.** `postgres.uwbxalyhjroizaenjzcn` matches `SUPABASE_URL` ref `uwbxalyhjroizaenjzcn` and reaches `SCRAM-SHA-256` rather than `"Tenant or user not found"`.
3. **Incorrect connection-string encoding — RULED OUT.** No quotes, spaces, multiple `@` characters, or malformed `%` escapes are present.
4. **Incorrect port or pooler mode — RULED OUT.** Port `5432` on `aws-0-ap-south-1.pooler.supabase.com` is the correct IPv4 Supavisor Session Pooler endpoint (`db.<ref>.supabase.co` does not resolve via IPv4 here).
5. **Incorrect environment-variable loading — RULED OUT.** `dotenv` loads `DATABASE_URL` accurately.
6. **Strict TLS CA chain (secondary transport note) — IDENTIFIED.** Without Supabase's root CA (`prod-ca-2021.crt`), strict certificate verification (`verify-full`) reports `self-signed certificate in certificate chain` on `aws-0-ap-south-1.pooler.supabase.com:5432`; SQL clients should use `?sslmode=require` (or supply Supabase's downloaded CA certificate for `verify-full`).

---

## 4. Expected Configuration & Manual Correction Instructions

### Expected `DATABASE_URL` Format (Redacted Template)
For IPv4 Supavisor Session Mode (recommended for DDL migrations on port `5432`):

```env
DATABASE_URL=postgresql://postgres.uwbxalyhjroizaenjzcn:<URL_ENCODED_DB_PASSWORD>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require
```

- **Protocol:** `postgresql://`
- **Username:** `postgres.uwbxalyhjroizaenjzcn`
- **Password:** URL-encode any reserved URI characters before placing into `DATABASE_URL` (e.g., `@` → `%40`, `#` → `%23`, `%` → `%25`, `:` → `%3A`, `/` → `%2F`, `?` → `%3F`, `&` → `%26`, `+` → `%2B`).
- **Hostname & Port:** `aws-0-ap-south-1.pooler.supabase.com:5432`
- **Database & Query:** `/postgres?sslmode=require` *(or load `prod-ca-2021.crt` from Supabase Dashboard if enforcing `sslmode=verify-full`)*.

### Manual Steps Required From You to Fix `.env`
1. Open the Supabase Dashboard for project **`sadie-staging1`** (`uwbxalyhjroizaenjzcn`).
2. Go to **Connect** (top bar) → select **Session pooler** (`aws-0-ap-south-1.pooler.supabase.com`, port `5432`) to confirm the exact URI structure.
3. Under **Project Settings → Database → Database password**, verify the active database password (or reset it manually in the Dashboard if the original password is unknown).
4. Manually update `DATABASE_URL` in your local `C:\adrab\sadie1\.env` using the URL-encoded password and `?sslmode=require`.
5. Run the non-secret verification command:
   ```powershell
   npm run db:check
   ```
   Confirm `Status : CONNECTED` and `SQLSTATE : N/A` (`Direct Migration Ready : YES`) before running any database migrations.

---

## 5. Direct Migration Readiness & Test Summary

- **Is direct migration execution possible right now?**
  **NO.** Direct PostgreSQL connection is currently blocked by **`SQLSTATE 28P01` (`password authentication failed for user "postgres"`)**. Even after `DATABASE_URL` is corrected, direct scripted execution from Node/Python will also require either `psql` / `supabase` CLI / `pg` / `psycopg`, OR pasting [008_rls_security_hardening.sql](file:///c:/adrab/sadie1/backend/db/migrations/008_rls_security_hardening.sql) directly into the Supabase Dashboard SQL Editor (which operates independently of `DATABASE_URL`).

### Verification Results (Observed After Final Edit)

| Command | Result |
| --- | --- |
| `npm.cmd run db:check` | **Exit 1 — `Status: AUTH_FAILED` (`SQLSTATE: 28P01`, `SCRAM-SHA-256`, `750ms`)**; strict TLS note: `self-signed certificate in certificate chain` (`sslmode=require` needed unless Supabase CA is provided); zero secrets printed. |
| `.\node_modules\.bin\tsx.cmd --test backend/tests/db-connection-diagnostic.test.ts` | **3 passed, 0 failed, 0 skipped** (validates metadata parsing, `@`/username/ref error checks, secret omission, mock `28P01`, network failure, and mock `SCRAM-SHA-256` success). |
| `npm.cmd run test:backend` | **178 passed, 0 failed, 4 skipped** (182 total; 4 live gated suites skipped). |
| `.\node_modules\.bin\oxlint.cmd backend/ api/` | **0 errors, 4 warnings** (76 files; pre-existing unused-var warnings in `frontend-auth.test.ts` and `frontend-case-management.test.ts`). |
| `npm.cmd run build` | **Passed (0 errors, `2.14s`)**. |

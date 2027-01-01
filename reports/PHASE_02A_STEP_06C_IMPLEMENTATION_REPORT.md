# PHASE 02A STEP 06C — Rollback Script & Migration Runner Hardening Report

**Date:** 2026-12-21  
**Repository:** `C:\adrab\sadie1`  
**Branch:** `recovery/phase1-phase2a-integration`  
**Reference Review:** [PHASE_02A_STEP_06B_BACKUP_ROLLBACK_REVIEW.md](file:///c:/adrab/sadie1/reports/PHASE_02A_STEP_06B_BACKUP_ROLLBACK_REVIEW.md)  
**Safety Status:** Migration `008` and rollback SQL were **NOT executed** against staging (`sadie-staging1` / `uwbxalyhjroizaenjzcn`) or production. Frontend design, clinical logic, and TLS verification guarantees were preserved.

---

## 1. Exact Files Created & Modified

1. [backend/db/rollback/008_rls_security_hardening_rollback.sql](file:///c:/adrab/sadie1/backend/db/rollback/008_rls_security_hardening_rollback.sql) *(new)* — Complete, transactional (`BEGIN; ... COMMIT;`), data-preserving rollback script for Migration `008`.
2. [backend/scripts/apply-migration-008.ts](file:///c:/adrab/sadie1/backend/scripts/apply-migration-008.ts) — Hardened transactional staging migration runner with pinned SHA-256 verification, PostgreSQL advisory locking, connect/query timeouts, socket `end`/`close` failure handling, and strict TLS verification (`rejectUnauthorized: true`).
3. [backend/tests/migration-runner-and-rollback.test.ts](file:///c:/adrab/sadie1/backend/tests/migration-runner-and-rollback.test.ts) *(new)* — Automated synthetic unit & mock-wire tests verifying runner safety guarantees and rollback script completeness.

---

## 2. Corrections Implemented

### A. Complete Data-Preserving Rollback Script (`008_rls_security_hardening_rollback.sql`)
- **Drops Trigger & New Functions:** Drops `trg_profiles_prevent_escalation` on `public.profiles` and drops newly added Migration `008` functions (`prevent_profile_privilege_escalation()`, `can_edit_case(UUID)`, `can_access_case(UUID)`, `is_chief_surgeon()`, `is_active_user()`).
- **Removes All Policies Created by Migration `008`:** Drops all **37** policies created by `008_rls_security_hardening.sql` (all 34 clinical/case/file/audit/upload/member policies plus the 4 `profiles` policies / `audit_logs_select_authorized` added during Step 01).
- **Restores All Original Pre-`008` Policies:** Recreates all **33** original policies dropped by `008` using their exact definitions from Migrations `002`, `003`, and `007` (verified against [staging_pre_008_snapshot.json](file:///c:/adrab/sadie1/reports/backups/staging_pre_008_snapshot.json)).
- **Restores Original Functions & Snapshot ACLs:** Restores original definitions of `current_user_role()`, `is_data_admin()`, `is_surgical_staff()`, and `confirm_file_upload_atomic(TEXT, BIGINT, TEXT, TEXT, UUID)` (exact `007` body), and restores original pre-`008` `GRANT EXECUTE ON FUNCTION ... TO PUBLIC, anon, authenticated, service_role;` permissions.
- **Preserves `case_members` & `primary_surgeon_id` Data:** Contains **zero** `DROP TABLE`, `DROP COLUMN`, or `TRUNCATE` statements. Any rows written to `public.case_members` or `cases.primary_surgeon_id` after `008` are preserved; dropping `case_members` requires an explicit separate check (`SELECT count(*) FROM public.case_members;`) confirming zero rows.
- **Migration History Cleanup:** Deletes `'008'` from `adrab_meta.migration_history` while keeping `001`–`007` intact.

### B. Hardened Migration Runner (`apply-migration-008.ts`)
- **Pinned Checksum Assertion:** Pins `EXPECTED_MIGRATION_008_SHA256 = '043425e3e540fbd5a157f8d536ca60a47bef44e909f4506d90efa19e262c7230'` and aborts via `verifyMigrationChecksum()` before opening any DB connection if file bytes differ.
- **PostgreSQL Advisory Locking:** Acquires session-level advisory lock `847291008` (`pg_try_advisory_lock`) before checking `adrab_meta.migration_history`, aborting concurrent runs and releasing the lock cleanly in `finally`.
- **Timeouts & Socket Failure Handling:** Enforces explicit `connectTimeoutMs` (`10,000ms` default) and `queryTimeoutMs` (`30,000ms` default), and binds `error`, `end`, and `close` handlers on both TCP and TLS sockets so mid-handshake or mid-query drops reject immediately rather than hanging.
- **Strict TLS Verification (`rejectUnauthorized: true`):** Removed `rejectUnauthorized: false`; supports loading Supabase's root CA certificate via `PGSSLROOTCERT` or `DATABASE_SSL_CA_PATH` while enforcing `rejectUnauthorized: true` unconditionally.
- **Transaction & Duplicate Protection Preserved:** Retains `uwbxalyhjroizaenjzcn` project-ref verification, duplicate `'008'` guard, prerequisite `001`–`007` count check, and atomic `BEGIN; ... COMMIT;` with `ROLLBACK;` on error.

---

## 3. Tests Executed & Actual Observed Results

| Command | Scope | Result |
| --- | --- | --- |
| `.\node_modules\.bin\tsx.cmd --test backend/tests/migration-runner-and-rollback.test.ts backend/tests/migrations.test.ts backend/tests/rls-security.test.ts backend/tests/cases-auth.test.ts backend/tests/db-connection-diagnostic.test.ts` | Runner checksum/lock/timeout/socket/`ROLLBACK` tests, rollback SQL verification (all 37 removed / 33 restored / ACLs / `case_members` data / `migration_history`), migration `001`–`008` checks, RLS isolation, case auth, and DB diagnostic tests | **22 passed, 0 failed, 1 skipped** (`Live Supabase PostgREST Multi-User RLS Isolation` skipped — requires `008` deployed + multi-user staging accounts) |
| `.\node_modules\.bin\tsx.cmd backend/scripts/apply-migration-008.ts` | Staging runner dry-run check against `.env` `uwbxalyhjroizaenjzcn` | **Exit `0` (`DRY-RUN VERIFIED`)** — confirmed `008_rls_security_hardening.sql` SHA-256 `043425e3e540fbd5a157f8d536ca60a47bef44e909f4506d90efa19e262c7230` and project ref `uwbxalyhjroizaenjzcn` |
| `npm.cmd run test:backend` | Full offline backend test suite (`backend/tests/*.test.ts`) | **182 passed, 0 failed, 4 skipped** (`186` total; 4 live gated suites skipped: `LIVE_GEMINI_TESTS`, `LIVE_RLS_TESTS`, `LIVE_STAGING_TESTS`, `LIVE_CLOUD_STORAGE_TESTS`) |
| `.\node_modules\.bin\oxlint.cmd backend/ api/` | Backend & API static lint across `78` files | **0 errors, 4 warnings** (pre-existing unused-var imports in `frontend-auth.test.ts` and `frontend-case-management.test.ts`) |
| `npm.cmd run build` (`tsc -b && vite build`) | Full TypeScript build & Vite production bundle | **Passed (0 errors, `2.79s`)** |

---

## 4. Backup Status & Remaining Limitations

1. **Backup Status Remains `NOT VERIFIED`:**
   - Neither PostgreSQL WAL archiving (`pg_stat_archiver`) nor the local metadata file [staging_pre_008_snapshot.json](file:///c:/adrab/sadie1/reports/backups/staging_pre_008_snapshot.json) proves a restorable full database backup.
   - **External Verification Still Required Before Executing Migration `008`:**
     - Confirm a recent Supabase backup in **Supabase Dashboard → `sadie-staging1` (`uwbxalyhjroizaenjzcn`) → Project Settings → Database → Backups**.
     - Confirm its exact restore availability (automated daily snapshot vs. PITR retention window).
     - Record/confirm the appropriate recovery point timestamp immediately before executing `008` (or take a manual logical `pg_dump` full backup).
2. **Strict TLS Root CA for `aws-0-ap-south-1.pooler.supabase.com:5432`:**
   - Because `apply-migration-008.ts` strictly enforces `rejectUnauthorized: true`, connecting directly to Supabase Supavisor requires downloading Supabase's CA bundle (`prod-ca-2021.crt` from **Project Settings → Database → SSL Configuration**) and setting `PGSSLROOTCERT` or `DATABASE_SSL_CA_PATH` before running `--execute-staging-008` (as noted in Step 03, default system CA trust reports `self-signed certificate in certificate chain` on `aws-0-ap-south-1.pooler.supabase.com:5432`).
3. **Live PostgREST RLS Verification Pending Deployment:**
   - `LIVE_RLS_TESTS` remains skipped until Migration `008` is deployed to `sadie-staging1` and synthetic multi-user accounts (`Surgeon A`, `Surgeon B`, `Administrator`) are configured.

---

## 5. Updated Deployment Readiness

- **Rollback status:** **`SAFE`** *(audited transactional rollback script [008_rls_security_hardening_rollback.sql](file:///c:/adrab/sadie1/backend/db/rollback/008_rls_security_hardening_rollback.sql) tested against snapshot invariants; preserves `case_members` data).*
- **Migration runner:** **`SAFE`** *(pinned SHA-256 verification, advisory lock, connect/query timeouts, socket close/end failure handling, strict TLS `rejectUnauthorized: true`, and automatic `ROLLBACK` verified).*
- **Backup status:** **`NOT VERIFIED`** *(requires external confirmation of a restorable Supabase staging backup & recovery point + downloading `prod-ca-2021.crt` into `PGSSLROOTCERT`/`DATABASE_SSL_CA_PATH`).*
- **Updated deployment recommendation:** **`NOT READY` (Code/Tooling Ready; Blocked Only on External Backup Confirmation & Supabase CA Cert Configuration)** — once you verify the restorable Supabase backup timestamp in Dashboard and configure `PGSSLROOTCERT` / `DATABASE_SSL_CA_PATH`, Migration `008` can be executed safely on `sadie-staging1`.

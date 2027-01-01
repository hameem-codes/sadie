# PHASE 02A STEP 04 — Migration 008 Deployment Preparation & Pre-Flight Review

**Date:** 2026-12-20  
**Repository:** `C:\adrab\sadie1`  
**Branch:** `recovery/phase1-phase2a-integration`  
**Target Environment:** `sadie-staging1` (project ref `uwbxalyhjroizaenjzcn`, **staging only**)  
**Migration Reviewed:** [backend/db/migrations/008_rls_security_hardening.sql](file:///c:/adrab/sadie1/backend/db/migrations/008_rls_security_hardening.sql)  
**Safety Status:** **NOT APPLIED.** All checks on `sadie-staging1` were strictly read-only catalog introspections. Production was not touched, credentials were not reset, and no application/frontend/clinical code was modified.

---

## 1. Live Staging Baseline & Schema Compatibility Verification (Read-Only)

Direct PostgreSQL connection (`npm run db:check`) verified `Status: CONNECTED` against `aws-0-ap-south-1.pooler.supabase.com:5432` (`postgres.uwbxalyhjroizaenjzcn`, `195ms`). Read-only catalog introspection of `uwbxalyhjroizaenjzcn` confirmed:

1. **Migration History (`adrab_meta.migration_history`):** Migrations `001` through `007` are recorded as applied (`2026-12-03`), matching local [001](file:///c:/adrab/sadie1/backend/db/migrations/001_initial_schema.sql)–[007](file:///c:/adrab/sadie1/backend/db/migrations/007_storage_and_atomic_transactions.sql).
2. **Table Ownership & RLS State (`pg_class`):** All `19` `public` tables are owned by `postgres`, have `relrowsecurity = t`, and have `relforcerowsecurity = f`. Therefore, `SECURITY DEFINER` helpers owned by `postgres` bypass RLS safely when querying `public.profiles`, `public.cases`, and `public.case_members`—guaranteeing **zero recursive RLS evaluation**.
3. **Current Row Counts (Non-PHI Aggregate Check):**
   - `public.cases`: `0` rows (`cases_null_owner = 0`, `cases_shared = 0`).
   - `public.profiles`: `1` row (`profiles_active = 1`).
   - `public.case_audit_logs`: `0` rows.
   - *(No legacy NULL-owner staging cases exist to break strict ownership policies, and `research_documents` retains 30 corpus rows untouched.)*
4. **Column & Policy Compatibility:**
   - Every table, column (`owner_id`, `is_shared`, `is_deleted`, `author_id`, `uploaded_by`, `uploader_id`, `examiner_id`, `recorded_by`, `last_updated`, `updated_at`, `cases_count`, `active`, `status`, `role`), and dropped policy name in `008_rls_security_hardening.sql` matches live `information_schema.columns` and `pg_policies` on `uwbxalyhjroizaenjzcn` exactly (`29` permissive/legacy policies matched for replacement; reference/research/copilot policies preserved conflict-free).

---

## 2. Helper Functions, `SECURITY DEFINER`, Permissions & `service_role` Audit

### Positive Findings
- Every function added/replaced in `008` (`is_active_user`, `is_data_admin`, `is_chief_surgeon`, `is_surgical_staff`, `can_access_case`, `can_edit_case`, `prevent_profile_privilege_escalation`, `confirm_file_upload_atomic`) specifies `SECURITY DEFINER` and `SET search_path = public`.
- Live `pg_proc` inspection shows `confirm_file_upload_atomic` in Migration `007` currently lacks `proconfig` (`{search_path=public}` is missing in live staging); `008` fixes this.
- `prevent_profile_privilege_escalation()` checks `auth.uid() IS NOT NULL AND NOT public.is_data_admin()`, allowing `service_role` (`auth.uid() IS NULL`) administrative updates from [PostgresDatabaseAdapter](file:///c:/adrab/sadie1/backend/db/postgres-adapter.ts) while blocking privilege escalation from `authenticated` users.
- PostgREST queries from `getSupabaseAdminClient()` (`service_role`) continue bypassing table RLS (`cases`, `profiles`, `case_files`, `file_upload_sessions`, `raw_*`).

### Critical & Medium Defects Found in Pre-Flight Review

1. **[CRITICAL] Unauthenticated `anon` Bypass & Excessive `EXECUTE` Grants on `confirm_file_upload_atomic` and Helpers:**
   - Live `pg_proc.proacl` on `sadie-staging1` confirms PostgreSQL grants `EXECUTE` by default to `PUBLIC` and `anon` (`{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}`).
   - `008` contains **no `REVOKE ALL ... FROM PUBLIC, anon`** statements.
   - Worse, `confirm_file_upload_atomic` (line 545 of `008`) only guards `IF auth.uid() IS NOT NULL THEN ... END IF;`. When invoked via PostgREST `/rest/v1/rpc/confirm_file_upload_atomic` with the public `VITE_SUPABASE_ANON_KEY` (unauthenticated `anon` role), **`auth.uid()` is `NULL`**, allowing an unauthenticated caller who obtains a `p_session_id` to **bypass the caller/case authorization check completely**.
   - **Required Fix:**
     - `REVOKE ALL ON FUNCTION public.confirm_file_upload_atomic(TEXT, BIGINT, TEXT, TEXT, UUID) FROM PUBLIC, anon;` and `GRANT EXECUTE ... TO authenticated, service_role;`
     - Inside `confirm_file_upload_atomic`, explicitly verify caller role (`COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), current_user) IN ('service_role', 'postgres', 'supabase_admin')`) before allowing `auth.uid() IS NULL` bypass, rejecting `'anon'` explicitly with `42501`.
     - Revoke `EXECUTE` from `PUBLIC, anon` on `is_active_user()`, `is_data_admin()`, `is_chief_surgeon()`, `is_surgical_staff()`, `can_access_case(UUID)`, `can_edit_case(UUID)`, and `current_user_role()`, granting only to `authenticated, service_role`; revoke from `PUBLIC, anon, authenticated` on trigger function `prevent_profile_privilege_escalation()`.

2. **[MEDIUM] `public.profiles` Trigger Allows Non-Admin `email` / `id` Self-Modification:**
   - `prevent_profile_privilege_escalation()` blocks non-admin updates to `role`, `active`, `status`, and `cases_count`, but does not block changing `email` or `id` on `public.profiles`, which could desync `public.profiles.email` from `auth.users.email`.
   - **Required Fix:** Include `NEW.id IS DISTINCT FROM OLD.id OR NEW.email IS DISTINCT FROM OLD.email` in the non-admin guard inside `prevent_profile_privilege_escalation()`.

3. **[LOW] Operator Precedence Clarity in `case_files_insert_authorized` (`008` lines 369–373):**
   - `((uploader_id IS NULL OR uploader_id = auth.uid()) AND (uploaded_by IS NULL OR uploaded_by = auth.uid()) OR public.is_data_admin())` relies on implicit `AND` precedence over `OR`; wrap the ownership conjunction in explicit parentheses for readability.

4. **[OPERATIONAL NOTE] Local Tooling & Transaction/History Wrapping:**
   - Neither `psql`, `supabase` CLI, `pg` (`package.json`), nor `psycopg` (`.venv`) is installed locally. Applying `008` requires either the Supabase Dashboard SQL Editor or an audited transactional Node script over TLS (`?sslmode=require`) wrapping `008` in `BEGIN; ... COMMIT;` and recording `008` in `adrab_meta.migration_history`.
   - After `008` is deployed to `sadie-staging1`, update [postgres-adapter.ts](file:///c:/adrab/sadie1/backend/db/postgres-adapter.ts) to persist `primary_surgeon_id` and `case_members` rows.

---

## 3. Validation Tests Executed (Observed)

| Check | Result |
| --- | --- |
| `npm.cmd run db:check` | **Exit `0` — `Status: CONNECTED`**, `Direct Migration Ready: YES`, `195ms` (`postgres.uwbxalyhjroizaenjzcn` via `aws-0-ap-south-1.pooler.supabase.com:5432`, encrypted TLS). |
| Read-only `sadie-staging1` catalog introspection (`pg_class`, `pg_policies`, `pg_proc`, `information_schema.columns`, `adrab_meta.migration_history`) | Confirmed all `19` tables exist (`001`–`007` applied), `relforcerowsecurity = f`, all target policy/column names match, and `pg_proc.proacl` exposes `anon=X` on `SECURITY DEFINER` functions. |
| `.\node_modules\.bin\tsx.cmd --test backend/tests/migrations.test.ts backend/tests/cases-auth.test.ts backend/tests/clinical-records.test.ts backend/tests/rls-security.test.ts backend/tests/storage.test.ts backend/tests/db-connection-diagnostic.test.ts` | **40 passed, 0 failed, 1 skipped** (`Live Supabase PostgREST Multi-User RLS Isolation` skipped pending `008` deployment + multi-user staging accounts). |

---

## 4. Migration Readiness Decision

**Migration readiness: `NOT READY`**

Migration `008_rls_security_hardening.sql` must **NOT** be applied to `sadie-staging1` until the `anon`/`PUBLIC` `EXECUTE` ACLs and `confirm_file_upload_atomic` `auth.uid() IS NULL` / `'anon'` JWT guard are corrected (Issues 1–3 below).

---

## 5. Issues Requiring Correction Before Staging Apply

1. **Harden `confirm_file_upload_atomic` against `anon` callers (`auth.uid() IS NULL`):** Reject any PostgREST caller unless `COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), current_user) IN ('service_role', 'postgres', 'supabase_admin')` OR `auth.uid() IS NOT NULL` passes ownership/leadership checks.
2. **Restrict `FUNCTION` `EXECUTE` Privileges (`pg_proc.proacl`):** Add explicit `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon;` and targeted `GRANT EXECUTE` statements (`authenticated, service_role` for helpers + `confirm_file_upload_atomic`; `service_role` only for trigger function `prevent_profile_privilege_escalation()`), including existing `002` function `public.current_user_role()`.
3. **Lock `id` and `email` in `prevent_profile_privilege_escalation()`:** Add `NEW.id IS DISTINCT FROM OLD.id OR NEW.email IS DISTINCT FROM OLD.email` to the non-admin protection block on `public.profiles`.
4. **Clarify `case_files_insert_authorized` parentheses:** Explicitly parenthesize `((uploader_id IS NULL OR uploader_id = auth.uid()) AND (uploaded_by IS NULL OR uploaded_by = auth.uid())) OR public.is_data_admin()`.

---

## 6. Staging Backup & Rollback Instructions

### Pre-Migration Staging Backup (Zero-Data-Loss Snapshot)
1. **Supabase Point-in-Time / Logical Schema Snapshot (`sadie-staging1` only):**
   - Trigger or verify a Supabase Dashboard backup (**Project Settings → Database → Backups**) before applying `008`.
   - Export pre-migration policy & function definitions via `pg_dump` (or read-only SQL query against `pg_policies` and `pg_proc` for `001`–`007` saved to `reports/backups/` if needed).

### Rollback SQL Plan (Additive Revert — Preserves All Case & Research Data)
Because `008` preserves existing tables/data, rolling back permissions and policies restores `002`/`003`/`007` safely without dropping user or clinical rows:

```sql
BEGIN;

-- 1. Drop 008 trigger and hardened policies
DROP TRIGGER IF EXISTS trg_profiles_prevent_escalation ON public.profiles;
DROP POLICY IF EXISTS "case_members_select_authorized" ON public.case_members;
DROP POLICY IF EXISTS "case_members_manage_authorized" ON public.case_members;
-- Drop 008 replacement policies on profiles, cases, case_findings, case_measurements,
-- case_timeline_events, case_files, case_audit_logs, raw_clinical_examinations,
-- raw_patient_questionnaires, raw_radiological_observations, file_upload_sessions.

-- 2. Re-apply original definitions from 002_rls_security_policies.sql (lines 39-172),
--    003_raw_clinical_records.sql (lines 105-128), and
--    007_storage_and_atomic_transactions.sql (lines 57-246).
-- Note: Keep public.case_members and cases.primary_surgeon_id nullable columns in place
-- (or DROP TABLE public.case_members / DROP COLUMN primary_surgeon_id only if unused).

-- 3. Remove 008 record from adrab_meta.migration_history if recorded.
DELETE FROM adrab_meta.migration_history WHERE version = '008';

COMMIT;
```

---

## 7. Exact Staging Deployment Procedure (Execute Only After Fixing Section 5 & Approval)

1. **Correct `008_rls_security_hardening.sql`** per Section 5 and re-run `tsx --test backend/tests/migrations.test.ts` and `npm run test:backend`.
2. **Pre-Flight Check on Staging (`uwbxalyhjroizaenjzcn`):**
   ```powershell
   npm run db:check
   ```
   Confirm `Status : CONNECTED` and `Project Ref Match : true`.
3. **Apply `008` Atomically to `sadie-staging1` ONLY** (either via Supabase Dashboard SQL Editor for `uwbxalyhjroizaenjzcn`, or via `psql` if installed on the operator workstation):
   - Recommended `psql` command (uses `DATABASE_URL` from `.env`, wrapped in single transaction with `ON_ERROR_STOP=1`):
     ```powershell
     psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction -f backend/db/migrations/008_rls_security_hardening.sql
     ```
   - Record migration checksum in `adrab_meta.migration_history` (`version = '008'`, `filename = '008_rls_security_hardening.sql'`, SHA-256 hash). *(Note: if `psql` is unavailable locally, apply the contents of `008` wrapped in `BEGIN; ... COMMIT;` inside the Supabase Dashboard SQL Editor for `sadie-staging1` or use a dedicated transactional Node migration runner.)*
4. **Post-Migration Verification on Staging (Read-Only + Staging Smoke Regression):**
   - Verify `pg_policies` contains **zero** `qual = 'true'` or `with_check = 'true'` rows on clinical/file/audit/upload tables (`research_*`, `knowledge_documents`, `rubric_*` unchanged).
   - Verify `pg_proc.proconfig` includes `{search_path=public}` and `proacl` excludes `anon` / `PUBLIC` for `confirm_file_upload_atomic` and security helpers.
   - Run `$env:LIVE_STAGING_TESTS='true'; .\node_modules\.bin\tsx.cmd --test backend/tests/staging-live-integration.test.ts` (and restore `false`).
   - Provision synthetic multi-user staging accounts (`Surgeon A`, `Surgeon B`, `Administrator`) and run `LIVE_RLS_TESTS=true tsx --test backend/tests/rls-security.test.ts` to verify PostgREST isolation live.

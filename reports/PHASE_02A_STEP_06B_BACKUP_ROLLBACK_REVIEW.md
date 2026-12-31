# PHASE 02A STEP 06B — Backup, Rollback & Migration Runner Verification Review

**Date:** 2026-12-20  
**Repository:** `C:\adrab\sadie1`  
**Branch:** `recovery/phase1-phase2a-integration`  
**Target Environment:** `sadie-staging1` (`uwbxalyhjroizaenjzcn`)  
**Reviewed Artifacts:**
- [reports/PHASE_02A_STEP_06_DEPLOYMENT_REPORT.md](file:///c:/adrab/sadie1/reports/PHASE_02A_STEP_06_DEPLOYMENT_REPORT.md)
- [reports/backups/staging_pre_008_snapshot.json](file:///c:/adrab/sadie1/reports/backups/staging_pre_008_snapshot.json)
- [backend/db/migrations/008_rls_security_hardening.sql](file:///c:/adrab/sadie1/backend/db/migrations/008_rls_security_hardening.sql)
- [backend/scripts/apply-migration-008.ts](file:///c:/adrab/sadie1/backend/scripts/apply-migration-008.ts)

**Safety Status:** Migration `008` has **NOT** been executed; staging and production remain untouched.

---

## 1. Backup Verification (`Backup status: NOT VERIFIED`)

1. **What Is Actually Observed:**
   - **WAL Archiving (`pg_stat_archiver` in `staging_pre_008_snapshot.json` lines 81–90):** PostgreSQL reports `archived_count = "51"`, `last_archived_wal = "0000000100000000000000AE"`, `last_archived_time = "2026-12-20 14:45:03.906834+00"`, `failed_count = "0"`.
   - **Local Snapshot ([staging_pre_008_snapshot.json](file:///c:/adrab/sadie1/reports/backups/staging_pre_008_snapshot.json)):** Captures `adrab_meta.migration_history` (`001`–`007`), `47` `pg_policies`, `4` `pg_proc` function definitions/ACLs, `0` triggers, and aggregate `research_documents` counts (`30` total).
2. **Why Neither Proves a Restorable Supabase Backup:**
   - **WAL Archiving Is NOT a Restorable Backup:** `pg_stat_archiver` shows continuous WAL segment shipping only; a restorable recovery point requires a valid physical base backup / Supabase snapshot or PITR window within retention, which PostgreSQL SQL catalog views alone cannot confirm.
   - **Local JSON Snapshot Is NOT a Full Database Backup:** `staging_pre_008_snapshot.json` excludes table row data (`cases`, `profiles`, `research_documents` payloads, `case_files`, etc.), table/index/constraint DDL, `auth.users`, and Supabase Storage bucket objects.
   - **Supabase Backup Timestamp & Restore Availability Unverifiable Locally:** Neither `SUPABASE_ACCESS_TOKEN` nor the `supabase` CLI is available locally, so Supabase Management API / Dashboard scheduled backup timestamps, retention tier (Free vs. Pro PITR), and restore availability on `uwbxalyhjroizaenjzcn` could not be verified.
3. **Action Required Before Applying `008`:**
   - Verify in Supabase Dashboard (**Project Settings → Database → Backups** for `sadie-staging1` / `uwbxalyhjroizaenjzcn`) that an automated/manual restorable backup exists with timestamp and restore capability, or export a full logical dump (`pg_dump`) prior to execution.

---

## 2. Rollback Verification (`Rollback status: NEEDS CORRECTION`)

Inspection of every database object created or modified by [008_rls_security_hardening.sql](file:///c:/adrab/sadie1/backend/db/migrations/008_rls_security_hardening.sql) against [staging_pre_008_snapshot.json](file:///c:/adrab/sadie1/reports/backups/staging_pre_008_snapshot.json) identified concrete gaps in the Stage B rollback plan in [PHASE_02A_STEP_06_DEPLOYMENT_REPORT.md](file:///c:/adrab/sadie1/reports/PHASE_02A_STEP_06_DEPLOYMENT_REPORT.md#L49):

### Object-by-Object Impact Inventory
- **Tables & Columns Added:**
  - `public.cases`: adds nullable `primary_surgeon_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL` + `idx_cases_primary_surgeon_id`.
  - `public.case_members`: **Does NOT currently exist** in `sadie-staging1` (live catalog has `19` `public` tables from `001`–`007`). Migration `008` executes `CREATE TABLE IF NOT EXISTS public.case_members (...)` + `idx_case_members_case_id` + `idx_case_members_user_id` + `ENABLE ROW LEVEL SECURITY`.
  - **CRITICAL `case_members` Rollback Defect:** Stage B in `PHASE_02A_STEP_06_DEPLOYMENT_REPORT.md` proposes unconditionally dropping `public.case_members`. If any rows are inserted into `case_members` (or `cases.primary_surgeon_id`) between `008` deployment and rollback, dropping the table would **permanently delete data**. A safe rollback must preserve data: drop/disable `008` RLS policies on `case_members` (or drop `case_members` **only** after verifying `NOT EXISTS (SELECT 1 FROM public.case_members)`) and retain `cases.primary_surgeon_id`.
- **Triggers:**
  - Currently `0` triggers in `staging_pre_008_snapshot.json` (`triggers: []`). `008` adds `trg_profiles_prevent_escalation` on `public.profiles`. Rollback must `DROP TRIGGER IF EXISTS trg_profiles_prevent_escalation ON public.profiles;`.
- **Functions & `pg_proc.proacl` Permissions:**
  - `008` modifies existing `is_data_admin()` (widening role check to include `'Administrator'`) and `confirm_file_upload_atomic(...)` (adding `SET search_path = public` and caller/role guards), creates `is_active_user()`, `is_chief_surgeon()`, `can_access_case(UUID)`, `can_edit_case(UUID)`, `prevent_profile_privilege_escalation()`, and revokes `PUBLIC`/`anon` `EXECUTE` on **all 9 functions** (including `002`'s `current_user_role()` and `is_surgical_staff()`, which originally had `anon=X` / `PUBLIC` `EXECUTE` in `staging_pre_008_snapshot.json` lines 526–548).
  - Rollback must restore exact original definitions of `is_data_admin()` and `confirm_file_upload_atomic(...)` from `staging_pre_008_snapshot.json` (plus original `GRANT EXECUTE` permissions if strict pre-`008` state is required) and `DROP FUNCTION IF EXISTS` only the newly introduced `008` functions.
- **RLS Policies (`pg_policies`):**
  - `008` drops `29` existing policies across `11` tables and creates `34` new/replacement policies (`cases`, `case_members`, `case_findings`, `case_measurements`, `case_timeline_events`, `case_files`, `case_audit_logs`, `raw_clinical_examinations`, `raw_patient_questionnaires`, `raw_radiological_observations`, `file_upload_sessions`, `profiles`).
  - Untouched (`18` existing policies): `knowledge_documents`, `rubric_criteria`, `rubric_versions`, `copilot_conversations`, `copilot_messages`, `research_documents`, `research_document_chunks`, `research_inquiry_logs`.
  - **Missing Executable Script:** Only high-level prose exists in `PHASE_02A_STEP_06_DEPLOYMENT_REPORT.md`; no concrete, audited rollback `.sql` script exists yet that drops every named `008` policy and recreates every exact original `002`/`003`/`007` policy from `staging_pre_008_snapshot.json`.
- **Migration History (`adrab_meta.migration_history`):**
  - Rollback must execute `DELETE FROM adrab_meta.migration_history WHERE version = '008';` within the same transaction, leaving `001`–`007` untouched.

---

## 3. Migration Runner Verification (`Migration runner: NEEDS CORRECTION`)

Inspection of [backend/scripts/apply-migration-008.ts](file:///c:/adrab/sadie1/backend/scripts/apply-migration-008.ts) lines 1–317:

| Criterion | Finding | Status |
| --- | --- | --- |
| **Transaction Boundaries** | Explicitly executes `BEGIN;` (`line 291`), `sqlContent` (`line 293`), `INSERT INTO adrab_meta.migration_history ...` (`line 295`), and `COMMIT;` (`line 297`) over a single session-mode TCP/TLS connection. | **PASS** |
| **Project-Reference Verification** | Calls `parseDatabaseUrlMetadata(rawDbUrl, rawSupaUrl)` and aborts unless `meta.projectRefFromUsername === 'uwbxalyhjroizaenjzcn'` and `meta.projectRefMatches === true` (`lines 249–254`). | **PASS** |
| **Duplicate Execution Protection** | Queries `adrab_meta.migration_history` for `version = '008'` (`lines 276–281`) and verifies all `7` prior migrations `001`–`007` exist (`lines 283–288`) before starting `BEGIN;`. | **PASS** *(minor improvement: acquire a PostgreSQL session advisory lock like `001`–`007` did to prevent concurrent runs)* |
| **Migration Checksum Validation** | **DEFECT (`lines 260–267`):** Computes `sha256` of `008_rls_security_hardening.sql` at runtime and inserts whatever hash is computed, **without asserting equality against the reviewed/approved checksum** (`043425e3e540fbd5a157f8d536ca60a47bef44e909f4506d90efa19e262c7230`) or requiring an explicit `--expected-checksum` argument. | **NEEDS CORRECTION** |
| **Failure Handling & Rollback Behavior** | **DEFECTS (`lines 109–241`, `lines 299–308`):** (1) `openPostgresSession` lacks socket `'close'` / `'end'` rejection handlers when `ready === true` and has no connection/query timeout, so an unexpected TCP drop mid-query would hang indefinitely instead of rejecting cleanly and failing loudly; (2) `tls.connect` uses `rejectUnauthorized: false` unconditionally instead of validating Supabase's CA or making `--sslmode=require` explicit; (3) In `SimpleQuery` (`'Q'`), after `'E'` sets `queryError`, PostgreSQL waits for `'Z'` (`ReadyForQuery`), which works for single errors, though multi-error batches or disconnect errors should reject deterministically. | **NEEDS CORRECTION** |

---

## 4. Final Deployment Assessment

- **Backup status:** **`NOT VERIFIED`** *(WAL archiving and local DDL/policy snapshot are observed, but no restorable Supabase base backup timestamp or restore capability could be verified locally without Dashboard / Management API access.)*
- **Rollback status:** **`NEEDS CORRECTION`** *(Must replace prose rollback summary with an audited, concrete rollback SQL script restoring all `29` dropped policies, original `is_data_admin`/`confirm_file_upload_atomic` definitions and `pg_proc` ACLs, deleting `008` from `adrab_meta.migration_history`, and protecting `case_members` against accidental data deletion.)*
- **Migration runner:** **`NEEDS CORRECTION`** *(Must enforce pinned SHA-256 checksum validation `043425e3e540fbd5a157f8d536ca60a47bef44e909f4506d90efa19e262c7230`, add socket `'close'`/`'end'` failure handlers, timeouts, advisory locking, and explicit TLS handling in [apply-migration-008.ts](file:///c:/adrab/sadie1/backend/scripts/apply-migration-008.ts).)*
- **Deployment recommendation:** **`NOT READY`**

Do **NOT** execute Migration `008` until:
1. A restorable `sadie-staging1` backup timestamp/availability is confirmed in Supabase Dashboard (or `pg_dump` logical backup is taken).
2. An audited, non-destructive rollback `.sql` script is written and reviewed.
3. The checksum validation and socket failure-handling fixes are implemented in [apply-migration-008.ts](file:///c:/adrab/sadie1/backend/scripts/apply-migration-008.ts).

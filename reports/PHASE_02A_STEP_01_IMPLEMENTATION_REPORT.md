# PHASE 02A STEP 01 — Implementation Report (Supabase RLS & Case Isolation Remediation)

**Date:** 2026-12-20  
**Repository:** `C:\adrab\sadie1`  
**Branch:** `recovery/phase1-phase2a-integration`  
**Reference Plan:** [PHASE_02A_SECURITY_REMEDIATION_PLAN.md](file:///c:/adrab/sadie1/reports/PHASE_02A_SECURITY_REMEDIATION_PLAN.md)  
**Migration Safety:** Additive local migration `008` authored & tested offline only; **NOT applied to `sadie-staging1` or production**. Existing migrations `001`–`007` are untouched. Frontend UI design and clinical scoring rules remain unchanged.

---

## 1. Exact Files Changed & Added

1. [backend/db/migrations/008_rls_security_hardening.sql](file:///c:/adrab/sadie1/backend/db/migrations/008_rls_security_hardening.sql) *(new)* — Additive PostgreSQL/Supabase migration hardening RLS policies across all 11 clinical/profile tables using the exact schema and relationships planned in [PHASE_02A_SECURITY_REMEDIATION_PLAN.md](file:///c:/adrab/sadie1/reports/PHASE_02A_SECURITY_REMEDIATION_PLAN.md) (`cases.primary_surgeon_id` + `public.case_members`), locking `SECURITY DEFINER` `search_path = public`, adding `trg_profiles_prevent_escalation`, and hardening `confirm_file_upload_atomic`.
2. [src/types/index.ts](file:///c:/adrab/sadie1/src/types/index.ts) — Added optional ID-based authorization fields (`primarySurgeonId`, `sharedWithIds`, `editableByIds`) to `CaseItem`.
3. [backend/services/cases-service.ts](file:///c:/adrab/sadie1/backend/services/cases-service.ts) — Removed substring display-name matching (`primarySurgeon.includes(user.name)`) in `canViewCase` and blanket cross-surgeon `Attending Surgeon` / `Fellow` edit permissions in `canUpdateCase`; switched to stable ID checks and populated `primarySurgeonId` in `createCase`.
4. [backend/services/clinical-records-service.ts](file:///c:/adrab/sadie1/backend/services/clinical-records-service.ts) — Added `this.casesService.getCaseById(caseId, user)` and `canViewCase` enforcement inside `verifyRadiologicalObservation`.
5. [backend/services/users-service.ts](file:///c:/adrab/sadie1/backend/services/users-service.ts) — Prevented non-admin users from altering `role`, `status`, or another user's profile (`actor.id !== id`), while preserving self-updates for non-privileged fields and full user management for `'Chief Surgeon'`, `'Administrator'`, and `'Data Administrator'`.
6. [backend/tests/migrations.test.ts](file:///c:/adrab/sadie1/backend/tests/migrations.test.ts) — Added static verification of `008_rls_security_hardening.sql` (zero `USING (TRUE)`/`WITH CHECK (TRUE)` outside SQL comments, required `SECURITY DEFINER` helpers and RPC, dropped policies, hardened `profiles` and `case_audit_logs`, trigger presence, and append-only audit preservation).
7. [backend/tests/rls-security.test.ts](file:///c:/adrab/sadie1/backend/tests/rls-security.test.ts) *(new)* — Automated multi-user security tests (`Surgeon A`, `Surgeon B`, `Name-Collision Surgeon`, `Data Administrator`) covering backend isolation, unauthorized inserts/updates/deletes, upload-session & file isolation, unauthorized radiological verification, unauthorized profile privilege escalation, legitimate admin access, plus gated direct Supabase/PostgREST tests (`LIVE_RLS_TESTS=true`).
8. [backend/tests/frontend-clinical-records.test.ts](file:///c:/adrab/sadie1/backend/tests/frontend-clinical-records.test.ts) — Updated the multi-role radiology verification test fixture (`OP-21`) to create its case with `isShared: true` so independent clinical reviewers have legitimate team visibility.

> **Note:** [postgres-adapter.ts](file:///c:/adrab/sadie1/backend/db/postgres-adapter.ts) was intentionally kept compatible with the current live `sadie-staging1` `001`–`007` schema (not emitting `primary_surgeon_id` on `cases` inserts/updates until Migration `008` is deployed) so `PGRST204` schema-cache errors are avoided on staging.

---

## 2. Policies Replaced & Hardened (All 11 Required Tables + `case_members`)

| Table | Old Policy / Behavior (`002`, `003`, `007`) | Replacement Policies in Migration `008` |
| --- | --- | --- |
| `public.profiles` | `profiles_select_authenticated` (`active = TRUE`), `profiles_update_self_or_admin` (no column lock; non-admin could mutate `role`/`active`/`status`) | `profiles_select_authenticated` (`is_data_admin() OR id = auth.uid() OR (active = TRUE AND is_active_user())`), `profiles_update_self_or_admin` (plus BEFORE UPDATE trigger `trg_profiles_prevent_escalation`), `profiles_insert_admin_only`, `profiles_delete_admin_only` |
| `public.cases` | `cases_select_clinical_staff` (`USING (TRUE)`), `cases_insert_surgical_staff`, `cases_update_authorized_staff` (any surgical staff could edit any private case), `cases_delete_leadership_only` | `cases_select_authorized` (`can_access_case(id)`), `cases_insert_surgical_staff` (`(is_surgical_staff() OR is_data_admin()) AND (owner_id = auth.uid() OR is_data_admin())`), `cases_update_authorized` (`can_edit_case(id)`), `cases_delete_authorized` (admin, Chief Surgeon, or `owner_id = auth.uid()`) |
| `public.case_members` | N/A (planned additive join table in `PHASE_02A_SECURITY_REMEDIATION_PLAN.md`) | `case_members_select_authorized` (`can_access_case(case_id)`), `case_members_manage_authorized` (`can_edit_case(case_id)`) |
| `public.case_findings` | `case_findings_select`/`insert`/`update` (`USING (TRUE)`/`WITH CHECK (TRUE)`), `case_findings_delete` | `case_findings_select_authorized` (`can_access_case`), `case_findings_insert_authorized`, `case_findings_update_authorized`, `case_findings_delete_authorized` (`can_edit_case`) |
| `public.case_measurements` | `case_measurements_select`/`insert`/`update` (`USING (TRUE)`/`WITH CHECK (TRUE)`), `case_measurements_delete` | `case_measurements_select_authorized` (`can_access_case`), `case_measurements_insert_authorized`, `case_measurements_update_authorized`, `case_measurements_delete_authorized` (`can_edit_case`) |
| `public.case_timeline_events` | `case_timeline_select`/`insert`/`update` (`USING (TRUE)`/`WITH CHECK (TRUE)`), `case_timeline_delete` | `case_timeline_select_authorized` (`can_access_case`), `case_timeline_insert_authorized` (`can_edit_case` + `author_id = auth.uid()` or admin), `case_timeline_update_authorized`, `case_timeline_delete_authorized` |
| `public.case_files` | `case_files_select`/`insert` (`USING (TRUE)`/`WITH CHECK (TRUE)`), `case_files_delete` | `case_files_select_authorized` (`can_access_case`), `case_files_insert_authorized` (`can_edit_case` + `uploader_id`/`uploaded_by = auth.uid()` or admin), `case_files_delete_authorized` (`can_edit_case`) |
| `public.case_audit_logs` | `audit_logs_select_leadership` (blanket `Attending Surgeon` read across private cases), `audit_logs_insert_append_only` (`WITH CHECK (TRUE)`) | `audit_logs_select_authorized` (`is_data_admin() OR is_chief_surgeon() OR (can_access_case(case_id) AND is_surgical_staff())`), `audit_logs_insert_append_only` (`(user_id = auth.uid() AND can_access_case(case_id)) OR is_data_admin()`). No `UPDATE`/`DELETE` policies (append-only preserved). |
| `public.raw_clinical_examinations` | `raw_exams_select` (`USING (TRUE)`), `raw_exams_insert` (`WITH CHECK (TRUE)`) | `raw_exams_select_authorized` (`can_access_case`), `raw_exams_insert_authorized` (`can_edit_case` + `examiner_id = auth.uid()` or admin) |
| `public.raw_patient_questionnaires` | `raw_quest_select` (`USING (TRUE)`), `raw_quest_insert` (`WITH CHECK (TRUE)`) | `raw_quest_select_authorized` (`can_access_case`), `raw_quest_insert_authorized` (`can_edit_case` + `recorded_by = auth.uid()` or admin) |
| `public.raw_radiological_observations` | `raw_rad_select` (`USING (TRUE)`), `raw_rad_insert` (`WITH CHECK (TRUE)`), `raw_rad_verify_authorized` (role only, no case check) | `raw_rad_select_authorized` (`can_access_case`), `raw_rad_insert_authorized` (`can_edit_case` + `recorded_by = auth.uid()` or admin), `raw_rad_verify_authorized` (`can_access_case(case_id)` + verifying role) |
| `public.file_upload_sessions` | `upload_sessions_authenticated_select`/`insert`/`update` (`USING (TRUE)` / `WITH CHECK (TRUE)`) | `upload_sessions_select_authorized`, `upload_sessions_insert_authorized`, `upload_sessions_update_authorized` (restricted to `uploader_id = auth.uid()` with case access/edit, Chief Surgeon, or Data Administrator) |

*(Research governance tables from Migration `005` — `research_documents`, `research_document_chunks`, `research_inquiry_logs` — and read-only catalog tables `knowledge_documents`, `rubric_criteria`, `rubric_versions` remain untouched.)*

---

## 3. Database Functions & Policies Secured

1. **`public.confirm_file_upload_atomic(...)` (`SECURITY DEFINER`, `SET search_path = public`):**
   - Preserves atomic multi-table confirmation (`case_files` insert + `file_upload_sessions` confirmed + `cases` timestamps + `case_audit_logs` insert).
   - Locks `SET search_path = public` against search-path hijacking.
   - Enforces caller/session/case authorization when `auth.uid() IS NOT NULL` (`is_data_admin() OR is_chief_surgeon() OR (auth.uid() = p_actor_id AND v_session.uploader_id = auth.uid() AND public.can_edit_case(v_session.case_id))`), while keeping `service_role` calls (`auth.uid() IS NULL`) operational.
2. **`raw_rad_verify_authorized` (`UPDATE` RLS Policy on `public.raw_radiological_observations`):**
   - Note: In Migration `003`, `raw_rad_verify_authorized` is a PostgreSQL RLS `UPDATE` policy rather than a standalone stored function. Migration `008` drops and recreates it to enforce `public.can_access_case(case_id)` alongside the active verifying role (`Radiologist`, `Oral Radiologist`, `Chief Surgeon`, `Attending Surgeon`).
3. **Non-Recursive `SECURITY DEFINER` Helper Functions (all locked with `SET search_path = public`):**
   - `public.is_active_user()`
   - `public.is_data_admin()` (supports `'Data Administrator'` and `'Administrator'`)
   - `public.is_chief_surgeon()`
   - `public.is_surgical_staff()`
   - `public.can_access_case(p_case_id UUID)`
   - `public.can_edit_case(p_case_id UUID)`
   - `public.prevent_profile_privilege_escalation()` (trigger function on `BEFORE UPDATE ON public.profiles`)

---

## 4. Tests Executed & Actual Results

All checks below ran **after the final code edit**:

| Command | Scope | Observed Result |
| --- | --- | --- |
| `.\node_modules\.bin\tsx.cmd --test backend/tests/migrations.test.ts backend/tests/cases-auth.test.ts backend/tests/clinical-records.test.ts backend/tests/api-contracts.test.ts backend/tests/rls-security.test.ts` | Targeted security, profile escalation, migration `008`, case auth, and clinical records | **28 passed, 0 failed, 1 skipped** (`Live Supabase PostgREST Multi-User RLS Isolation: [BLOCKED BY CONFIGURATION / MIGRATION 008]`) |
| `npm.cmd run test:backend` | Full offline backend suite (`backend/tests/*.test.ts`) | **170 passed, 0 failed, 4 skipped** (live gated suites: `Live Gemini API Smoke Test`, `Live Supabase PostgREST Multi-User RLS Isolation`, `Supabase Staging Live Integration (10 Checks)`, `Supabase Storage Cloud Integration`) |
| `.\node_modules\.bin\oxlint.cmd backend/ api/` | Static lint across 73 backend & API files | **0 errors, 4 warnings** (pre-existing `no-unused-vars` imports in `frontend-auth.test.ts` and `frontend-case-management.test.ts`) |
| `npm.cmd run build` (`tsc -b && vite build`) | TypeScript compilation & Vite production bundle | **Passed (0 errors, built in 2.91s)** |
| `$env:LIVE_STAGING_TESTS='true'; .\node_modules\.bin\tsx.cmd --test backend/tests/staging-live-integration.test.ts` | Live `sadie-staging1` regression without `008` applied (login, JWT, case/exam CRUD, private storage upload/download/delete, Copilot/research) | **5 passed, 0 failed, 0 skipped**; `.env` live flags verified `false` afterward (`LIVE_GEMINI_TESTS=false`, `LIVE_STAGING_TESTS=false`, `LIVE_CLOUD_STORAGE_TESTS=false`) |

---

## 5. Tests Still Requiring Live Supabase Verification & Remaining Blockers

1. **Direct Supabase/PostgREST Multi-User RLS Verification (`LIVE_RLS_TESTS` in [rls-security.test.ts](file:///c:/adrab/sadie1/backend/tests/rls-security.test.ts)):**
   - Implemented in `rls-security.test.ts` (`Surgeon A`, `Surgeon B`, and `Admin` PostgREST clients verifying private `cases`, `raw_clinical_examinations`, `raw_radiological_observations` verification rejection, `file_upload_sessions`, `confirm_file_upload_atomic` RPC rejection, and `profiles` role escalation rejection via `trg_profiles_prevent_escalation`), currently **SKIPPED** (`[BLOCKED BY CONFIGURATION / MIGRATION 008]`).
2. **Blocker 1 — Migration `008` Not Applied (`DATABASE_URL` `SQLSTATE 28P01` & No Local `supabase` CLI):**
   - Per task rules, Migration `008` was not applied to staging/production and the `DATABASE_URL` SCRAM-SHA-256 auth failure (`28P01`) was not bypassed.
3. **Blocker 2 — Single Staging Synthetic Clinician Account:**
   - `sadie-staging1` currently has only one synthetic clinician account (`staging-surgeon@example.com`, UID `6af4a0d7-95d6-447e-960d-fd71b362b931`). Running `LIVE_RLS_TESTS` requires provisioning synthetic `Surgeon A`, `Surgeon B`, and `Administrator` staging accounts (`TEST_LIVE_SURGEON_A_*`, `TEST_LIVE_SURGEON_B_*`, `TEST_LIVE_ADMIN_*`) after `008` is applied.
4. **Subsequent Phase 02A Steps (Out of Scope Here):**
   - Step 02: Restrict wildcard CORS in `backend/middleware/error-handler.ts` / `backend/dev-server.ts`.
   - Step 03: Exclude `/api/` and signed file downloads from Service Worker caching in `public/sw.js`.
   - Step 04: Resolve `DATABASE_URL` (`28P01`) credentials cleanly for direct PostgreSQL migrations and wire `primary_surgeon_id` / `case_members` persistence in `postgres-adapter.ts` after `008` deployment.

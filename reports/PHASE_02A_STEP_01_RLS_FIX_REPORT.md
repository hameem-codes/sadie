# SADI / ADRAB — Phase 02A Step 01: Supabase RLS & Case Isolation Security Report

**Repository:** `C:\adrab\sadie1`  
**Branch:** `recovery/phase1-phase2a-integration`  
**Staging Target:** `sadie-staging1` (project ref `uwbxalyhjroizaenjzcn`)  
**Status:** Local implementation & offline/staging backend regression complete; **live Supabase PostgREST RLS verification of Migration 008 PENDING deployment**

---

## 1. Executive Summary

Phase 02A Step 01 remediates the permissive Row-Level Security (`RLS`) policies introduced in migrations `002`, `003`, and `007`, alongside two backend ID-based authorization defects discovered during remediation:

1. **Additive SQL Hardening ([008_rls_security_hardening.sql](file:///c:/adrab/sadie1/backend/db/migrations/008_rls_security_hardening.sql)):** Eliminates all permissive `USING (TRUE)` and `WITH CHECK (TRUE)` policies across case, child-record, file, raw clinical record, and upload-session tables; introduces explicit case membership (`public.case_members`) and surgeon assignment (`cases.primary_surgeon_id`); uses non-recursive `SECURITY DEFINER SET search_path = public` helper functions; prevents non-admin profile role/status escalation; preserves append-only `case_audit_logs`; and hardens `confirm_file_upload_atomic`.
2. **Backend Service Authorization Hardening:**
   - Removed substring/display-name matching (`primarySurgeon.toLowerCase().includes(user.name.toLowerCase())`) and blanket cross-surgeon `Attending Surgeon` / `Fellow` edit permissions from [cases-service.ts](file:///c:/adrab/sadie1/backend/services/cases-service.ts), replacing them with stable user IDs (`ownerId`, `primarySurgeonId`, `sharedWithIds`, `editableByIds`).
   - Added missing case-access authorization (`getCaseById` + `canViewCase`) to `verifyRadiologicalObservation` in [clinical-records-service.ts](file:///c:/adrab/sadie1/backend/services/clinical-records-service.ts), closing an IDOR gap where any `Attending Surgeon` or `Radiologist` could verify or amend observations on another clinician's private case.
3. **Important Live-Deployment Disclosure:** Migration `008` has **NOT** yet been applied to `sadie-staging1` because direct PostgreSQL TCP connectivity (`DATABASE_URL`) currently fails SCRAM-SHA-256 authentication with `SQLSTATE 28P01` and the `supabase` CLI is not installed in this environment. Consequently, direct PostgREST multi-user RLS tests (`LIVE_RLS_TESTS`) are explicitly skipped/blocked in the test suite rather than misreported as live-verified.

---

## 2. Vulnerabilities Fixed

| ID | Component | Original Vulnerability | Remediation Implemented |
| --- | --- | --- | --- |
| **V-01** | Migrations `002`, `003`, `007` | Permissive `USING (TRUE)` / `WITH CHECK (TRUE)` policies allowed any authenticated user with the Supabase `anon` key and a valid JWT to read or modify another clinician's clinical records, files, or upload sessions directly over PostgREST. | Replaced all permissive policies in [008_rls_security_hardening.sql](file:///c:/adrab/sadie1/backend/db/migrations/008_rls_security_hardening.sql) with case-scoped helpers (`public.can_access_case`, `public.can_edit_case`) anchored to `auth.uid()`, ownership, surgeon assignment, and `public.case_members`. |
| **V-02** | `raw_radiological_observations` & backend `verifyRadiologicalObservation` | Migration `003` (`raw_rad_verify_authorized`) only checked role (`Radiologist`, `Oral Radiologist`, `Chief Surgeon`, `Attending Surgeon`) without checking parent case access; `ClinicalRecordsService.verifyRadiologicalObservation` similarly lacked `getCaseById` / `canViewCase`. | `008` adds `public.can_access_case(case_id)` to `raw_rad_verify_authorized`; [clinical-records-service.ts](file:///c:/adrab/sadie1/backend/services/clinical-records-service.ts#L367-L370) now enforces `casesService.getCaseById(caseId, user)` and `canViewCase`. |
| **V-03** | `cases-service.ts` authorization | `canViewCase` used substring name matching (`primarySurgeon.includes(user.name)`), creating name-collision spoofing risk; `canUpdateCase` allowed any `Attending Surgeon` or `Fellow` to mutate another surgeon's case. | Replaced substring checks with stable IDs (`ownerId`, `primarySurgeonId`, `sharedWithIds`, `editableByIds`) across `canViewCase` and `canUpdateCase`; `isShared` grants read-only visibility unless explicitly granted edit membership. |
| **V-04** | `confirm_file_upload_atomic` & `profiles` | `confirm_file_upload_atomic` lacked an explicit `SET search_path` lock and caller/case validation when invoked under a user JWT; `profiles` lacked a trigger preventing non-admin self-modification of `role`/`active`/`status`. | `008` locks `SET search_path = public`, enforces caller/session/case ownership when `auth.uid() IS NOT NULL`, and adds `trg_profiles_prevent_escalation` on `public.profiles`. |

---

## 3. Migration `008` Details & Table/Policy Inventory

File: [backend/db/migrations/008_rls_security_hardening.sql](file:///c:/adrab/sadie1/backend/db/migrations/008_rls_security_hardening.sql)

### Schema Additions
- `ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS primary_surgeon_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;` (with `idx_cases_primary_surgeon_id`)
- `CREATE TABLE IF NOT EXISTS public.case_members (id, case_id, user_id, access_level IN ('viewer', 'editor', 'lead'), added_by, created_at, UNIQUE (case_id, user_id))` with RLS enabled.

### Non-Recursive Security Helper Functions (`SECURITY DEFINER`, `SET search_path = public`)
- `public.is_data_admin()` — Active profile with role `'Data Administrator'` or `'Administrator'`.
- `public.is_chief_surgeon()` — Active profile with role `'Chief Surgeon'`.
- `public.is_surgical_staff()` — Active profile with role in `('Chief Surgeon', 'Attending Surgeon', 'Fellow', 'Senior Resident')`.
- `public.can_access_case(p_case_id UUID)` — True when non-deleted case (`COALESCE(is_deleted, FALSE) = FALSE`) matches Data Admin, Chief Surgeon, `owner_id = auth.uid()`, `primary_surgeon_id = auth.uid()`, `is_shared = TRUE`, or membership in `public.case_members`.
- `public.can_edit_case(p_case_id UUID)` — True when non-deleted case matches Data Admin, Chief Surgeon, `owner_id = auth.uid()`, `primary_surgeon_id = auth.uid()`, or `public.case_members.access_level IN ('editor', 'lead')`. (`is_shared = TRUE` alone does **not** grant write access.)

> **Staging Schema Compatibility Note:** Until Migration `008` is executed on `sadie-staging1`, [postgres-adapter.ts](file:///c:/adrab/sadie1/backend/db/postgres-adapter.ts) intentionally continues inserting/updating existing `cases` columns without emitting `primary_surgeon_id`, preventing `PGRST204` schema-cache failures during live staging checks.

### Tables and Policies Replaced

| Table | Dropped Permissive Policies | New Hardened Policies |
| --- | --- | --- |
| `public.cases` | `cases_select_clinical_staff`, `cases_insert_surgical_staff`, `cases_update_authorized_staff`, `cases_delete_leadership_only` | `cases_select_authorized`, `cases_insert_surgical_staff` (`owner_id = auth.uid()` or admin), `cases_update_authorized`, `cases_delete_authorized` (admin, Chief Surgeon, or owner) |
| `public.case_members` | N/A (new table) | `case_members_select_authorized`, `case_members_manage_authorized` |
| `public.case_findings` | `case_findings_select`, `case_findings_insert`, `case_findings_update`, `case_findings_delete` | `case_findings_select_authorized`, `case_findings_insert_authorized`, `case_findings_update_authorized`, `case_findings_delete_authorized` |
| `public.case_measurements` | `case_measurements_select`, `case_measurements_insert`, `case_measurements_update`, `case_measurements_delete` | `case_measurements_select_authorized`, `case_measurements_insert_authorized`, `case_measurements_update_authorized`, `case_measurements_delete_authorized` |
| `public.case_timeline_events` | `case_timeline_select`, `case_timeline_insert`, `case_timeline_update`, `case_timeline_delete` | `case_timeline_select_authorized`, `case_timeline_insert_authorized`, `case_timeline_update_authorized`, `case_timeline_delete_authorized` |
| `public.case_files` | `case_files_select`, `case_files_insert`, `case_files_delete` | `case_files_select_authorized`, `case_files_insert_authorized` (`uploader_id`/`uploaded_by = auth.uid()` or admin), `case_files_delete_authorized` |
| `public.case_audit_logs` | `audit_logs_insert_append_only` | `audit_logs_insert_append_only` (`user_id = auth.uid() AND can_access_case(case_id)` or admin). **No `UPDATE` or `DELETE` policy** (append-only preserved). |
| `public.raw_clinical_examinations` | `raw_exams_select`, `raw_exams_insert` | `raw_exams_select_authorized`, `raw_exams_insert_authorized` (`examiner_id = auth.uid()` or admin) |
| `public.raw_patient_questionnaires` | `raw_quest_select`, `raw_quest_insert` | `raw_quest_select_authorized`, `raw_quest_insert_authorized` (`recorded_by = auth.uid()` or admin) |
| `public.raw_radiological_observations` | `raw_rad_select`, `raw_rad_insert`, `raw_rad_verify_authorized` | `raw_rad_select_authorized`, `raw_rad_insert_authorized` (`recorded_by = auth.uid()` or admin), `raw_rad_verify_authorized` (`can_access_case(case_id)` + verifying role) |
| `public.file_upload_sessions` | `upload_sessions_authenticated_select`, `upload_sessions_authenticated_insert`, `upload_sessions_authenticated_update` | `upload_sessions_select_authorized`, `upload_sessions_insert_authorized`, `upload_sessions_update_authorized` |

---

## 4. Access-Control Model Summary

1. **Private Cases (`isShared = false`):** Readable and editable only by `ownerId`, `primarySurgeonId`, explicit case members (`sharedWithIds` read-only / `editableByIds` read-write; SQL `case_members`), `Chief Surgeon`, and `Data Administrator` / `Administrator`.
2. **Unit-Shared Cases (`isShared = true`):** Readable by authenticated clinical unit staff for multi-disciplinary collaboration and radiological review, while writes/mutations remain restricted to case owners, assigned primary surgeons, explicit editors, `Chief Surgeon`, or Administrators.
3. **Clinical Records & Files:** Clinical examinations, patient questionnaires, radiological observations (including verification), files, and direct upload sessions all inherit authorization from their parent case.
4. **Research Governance Unchanged:** `research_documents` and `research_document_chunks` RLS (`approved_for_ai = 1 AND verification_status = 'approved'`) from Migration `005` and `PAP-001`–`PAP-014` `in_review` states remain completely untouched.

---

## 5. Modified & Added Files

- [backend/db/migrations/008_rls_security_hardening.sql](file:///c:/adrab/sadie1/backend/db/migrations/008_rls_security_hardening.sql) — Additive PostgreSQL/Supabase RLS hardening migration.
- [src/types/index.ts](file:///c:/adrab/sadie1/src/types/index.ts) — Added optional `primarySurgeonId`, `sharedWithIds`, `editableByIds` fields to `CaseItem`.
- [backend/services/cases-service.ts](file:///c:/adrab/sadie1/backend/services/cases-service.ts) — ID-based `canViewCase`/`canUpdateCase` and `primarySurgeonId` assignment in `createCase`.
- [backend/services/clinical-records-service.ts](file:///c:/adrab/sadie1/backend/services/clinical-records-service.ts) — Enforced `casesService.getCaseById` / `canViewCase` inside `verifyRadiologicalObservation`.
- [backend/tests/migrations.test.ts](file:///c:/adrab/sadie1/backend/tests/migrations.test.ts) — Added static verification of Migration `008` (ensuring zero `USING (TRUE)`/`WITH CHECK (TRUE)` outside comments, required helper functions, dropped policies, trigger, and append-only audit log preservation).
- [backend/tests/rls-security.test.ts](file:///c:/adrab/sadie1/backend/tests/rls-security.test.ts) — Multi-user isolation tests (`Surgeon A`, `Surgeon B`, `Name-Collision Surgeon`, `Data Administrator`) covering private cases, exams, PROMs, radiology observations/verification, files, upload sessions, shared read-only visibility, plus gated direct PostgREST `LIVE_RLS_TESTS` suite.
- [backend/tests/frontend-clinical-records.test.ts](file:///c:/adrab/sadie1/backend/tests/frontend-clinical-records.test.ts) — Updated multi-role radiology verification test fixture (`OP-21`) to create its case with `isShared: true` so the independent Attending Surgeon and Radiologist reviewers have legitimate team visibility.

---

## 6. Verification & Test Results (Observed)

| Check / Command | Scope | Result | Notes |
| --- | --- | --- | --- |
| `.\node_modules\.bin\tsx.cmd --test backend/tests/migrations.test.ts backend/tests/cases-auth.test.ts backend/tests/clinical-records.test.ts backend/tests/rls-security.test.ts` | Targeted authorization, migration `008`, clinical records, and multi-user RLS isolation | **20 passed, 0 failed, 1 skipped** | Skipped test: `Live Supabase PostgREST Multi-User RLS Isolation: [BLOCKED BY CONFIGURATION / MIGRATION 008]`. |
| `npm.cmd run test:backend` | Full offline backend suite (`backend/tests/*.test.ts`) | **169 passed, 0 failed, 4 skipped** | The 4 skipped suites are live external-service tests gated by `.env` (`LIVE_GEMINI_TESTS`, `LIVE_RLS_TESTS`, `LIVE_STAGING_TESTS`, `LIVE_CLOUD_STORAGE_TESTS`). |
| `.\node_modules\.bin\oxlint.cmd backend/ api/` | Static lint across 73 backend/API files | **0 errors, 4 warnings** | All 4 warnings are pre-existing `no-unused-vars` imports in `frontend-auth.test.ts` and `frontend-case-management.test.ts`. |
| `npm.cmd run build` (`tsc -b && vite build`) | Full TypeScript typecheck and Vite production bundle | **Passed (0 errors, 2.59s)** | Confirms `CaseItem` and backend services compile cleanly without frontend redesign. |
| `$env:LIVE_STAGING_TESTS='true'; .\node_modules\.bin\tsx.cmd --test backend/tests/staging-live-integration.test.ts` | Live `sadie-staging1` regression check (login, JWT, case/exam CRUD, private storage upload/download/delete, Copilot/research) | **5 passed, 0 failed, 0 skipped** | Confirmed no regressions on live staging before `008` is deployed. `.env` live flags verified all `false`. |

---

## 7. Remaining Security Limitations & Next Steps

1. **Migration `008` Not Yet Executed on `sadie-staging1`:** Direct PostgreSQL (`DATABASE_URL`) authentication currently returns `SQLSTATE 28P01` and `supabase` CLI is absent locally. Once the database password / pooler connection string is updated or `008_rls_security_hardening.sql` is executed via the Supabase SQL Editor, deploy `008` to `sadie-staging1` and backfill `cases.primary_surgeon_id` where assignable.
2. **Direct PostgREST Multi-User RLS Verification Blocked:** `sadie-staging1` currently has only one synthetic clinician account (`staging-surgeon@example.com`, UID `6af4a0d7-95d6-447e-960d-fd71b362b931`). After `008` is applied and synthetic staging accounts for Surgeon A, Surgeon B, and Administrator (`TEST_LIVE_SURGEON_A_*`, `TEST_LIVE_SURGEON_B_*`, `TEST_LIVE_ADMIN_*`) are provisioned, run `LIVE_RLS_TESTS=true tsx --test backend/tests/rls-security.test.ts` to verify live PostgREST isolation end-to-end.
3. **Adapter Sync After `008` Deployment:** After `008` is live on `sadie-staging1`, wire `primary_surgeon_id` persistence into [postgres-adapter.ts](file:///c:/adrab/sadie1/backend/db/postgres-adapter.ts) and populate `case_members` rows alongside `sharedWithIds`/`editableByIds`.
4. **Remaining Phase 02A Steps (Out of Scope for Step 01):**
   - Step 02: Restrict wildcard CORS in `backend/middleware/error-handler.ts`.
   - Step 03: Exclude `/api/` and signed file downloads from Service Worker caching in `public/sw.js`.
   - Step 04: Resolve `DATABASE_URL` (`28P01`) credentials cleanly for direct migration tooling.

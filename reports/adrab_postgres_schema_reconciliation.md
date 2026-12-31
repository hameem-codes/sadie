# ADRAB — Final PostgreSQL Schema Reconciliation Report

**Date:** December 1, 2026  
**Repository:** `d:\ML_Projects\adrab\sadie1` (`main`)  
**Migration Status:** Pre-release (`001`–`007` never applied to any live database)  

---

## 1. Executive Summary

All schema inconsistencies identified during the Supabase staging preflight across migrations `001`–`007`, [postgres-adapter.ts](file:///d:/ML_Projects/adrab/sadie1/backend/db/postgres-adapter.ts), [storage-service.ts](file:///d:/ML_Projects/adrab/sadie1/backend/services/storage-service.ts), and [auth.ts](file:///d:/ML_Projects/adrab/sadie1/backend/middleware/auth.ts) have been reconciled in the pre-release migration set.

- **Static & Unit Verification:** Passed (`migrations.test.ts` and `postgres-adapter.test.ts` pass).
- **Live PostgreSQL Execution Verification:** **`[BLOCKED]`** — No local PostgreSQL instance (`psql`, `docker`, or PostgreSQL service) or remote staging database is available in this environment. SQLite and mocked PostgREST tests are **not** presented as proof of live PostgreSQL execution.

---

## 2. Reconciled Inconsistencies

| # | Inconsistency Found | Resolution Applied | Files Updated |
| :--- | :--- | :--- | :--- |
| 1 | **`UUID` vs `TEXT` IDs** | Standardized all clinical/operational tables (`cases`, `case_measurements`, `case_files`, `case_audit_logs`, `raw_*`, `copilot_*`, `knowledge_documents`, `rubric_criteria`) on `UUID` PKs/FKs matching `auth.users(id)` and `public.profiles(id)`. Kept `file_upload_sessions.id`, `rubric_versions.version`, and `research_*` corpus IDs as `TEXT` (with `file_upload_sessions.case_id` and `uploader_id` as `UUID` FKs). Updated `postgres-adapter.ts` and `storage-service.ts` (when `driver === 'postgres'`) to generate `crypto.randomUUID()`. | `001`, `004`, `006`, `007`, `postgres-adapter.ts`, `storage-service.ts` |
| 2 | **`public.profiles` vs `public.users`** | Established `public.profiles` (`001`) as the single authoritative identity & team directory table. Added `status`, `cases_count`, `last_active`, and full `UserRole` check values to `001`. Removed duplicate `users` table from `004`. Updated `postgres-adapter.ts` user methods to query `profiles` and keep `active` synced with `status` (`Suspended` sets `active = false`). | `001`, `004`, `postgres-adapter.ts` |
| 3 | **Conflicting `CREATE TABLE IF NOT EXISTS`** | Consolidated `knowledge_documents`, `rubric_criteria`, `copilot_conversations`, and `copilot_messages` into `001_initial_schema.sql` with unified operational columns (`code`, `owner_id`, `role`, `timestamp`, `*_json`, etc.). Removed duplicate `CREATE TABLE IF NOT EXISTS` blocks from `004` and `006`. | `001`, `004`, `006` |
| 4 | **Missing `cases.notes` & `cases.is_archived`** | Added `notes TEXT` and `is_archived BOOLEAN NOT NULL DEFAULT FALSE` to `public.cases` in `001` and `006`. | `001`, `006` |
| 5 | **`case_audit_logs.timestamp` vs `created_at`** | Updated `007` (`confirm_file_upload_atomic`) to insert `created_at` (instead of non-existent `timestamp`), `gen_random_uuid()` (`UUID` `id`), and `jsonb_build_object(...)` (`JSONB` `details`). Updated `postgres-adapter.ts` `logAudit()` to pass an object `{ message }` for `JSONB`. | `007`, `postgres-adapter.ts` |
| 6 | **Foreign-key alignment** | Aligned `file_upload_sessions.case_id -> cases(id)` (`UUID`), `file_upload_sessions.uploader_id -> profiles(id)` (`UUID`), `case_files.uploader_id -> profiles(id)` (`UUID`), and `copilot_conversations.owner_id -> profiles(id)` (`UUID`). | `001`, `006`, `007` |
| 7 | **Missing RLS on `005` & weakened RLS in `006`** | Enabled RLS on `research_documents`, `research_document_chunks`, and `research_inquiry_logs` in `005` (restricting unapproved/retracted docs to Data Admins, and isolating inquiry logs per user). Removed duplicate permissive `USING (TRUE)` case policies from `006` so `002` remains authoritative. | `002`, `005`, `006` |
| 8 | **Atomic RPC (`confirm_file_upload_atomic`)** | Updated signature to accept `p_actor_id UUID`, generate `gen_random_uuid()` for `case_files.id` and `case_audit_logs.id`, populate both `file_type` and `type`, and return `JSONB` with `::TEXT` IDs. | `007` |

---

## 3. Final Authoritative Schema & ID Strategy

- **Identity Root (`UUID`):** `auth.users(id)` → `public.profiles(id UUID PRIMARY KEY)`.
- **Clinical & Operational Tables (`UUID`):** `cases`, `case_findings`, `case_measurements`, `case_timeline_events`, `case_files`, `case_audit_logs`, `raw_clinical_examinations`, `raw_patient_questionnaires`, `raw_radiological_observations`, `knowledge_documents`, `rubric_criteria`, `copilot_conversations`, `copilot_messages`.
- **Ephemeral & Reference Tables (`TEXT` PKs):** `file_upload_sessions(id TEXT, case_id UUID, uploader_id UUID)`, `rubric_versions(version TEXT)`, `research_documents(id TEXT)`, `research_document_chunks(id TEXT, document_id TEXT)`, `research_inquiry_logs(id TEXT, user_id TEXT)`.

---

## 4. RLS Policy & RPC Verification Summary

- **`002_rls_security_policies.sql`**: Protects `profiles`, `cases`, `case_findings`, `case_measurements`, `case_timeline_events`, `case_files`, `knowledge_documents`, `rubric_criteria`, `copilot_conversations` (`owner_id = auth.uid()`), `copilot_messages`, and enforces append-only `case_audit_logs` (no `UPDATE` or `DELETE` policies).
- **`003_raw_clinical_records.sql`**: Enforces RLS on `raw_clinical_examinations`, `raw_patient_questionnaires`, `raw_radiological_observations` (with verification `UPDATE` restricted to `Radiologist`, `Chief Surgeon`, `Attending Surgeon`).
- **`004` & `005`**: Enforces RLS on `rubric_versions`, `research_documents`, `research_document_chunks` (`approved_for_ai = 1 AND verification_status = 'approved'`), and `research_inquiry_logs`.
- **Service-Role Compensation**: Backend API handlers (`api/**`) use `SUPABASE_SERVICE_ROLE_KEY` via `PostgresDatabaseAdapter` and enforce server-side authentication (`auth.ts`), suspension checks (`active === true`), RBAC (`SURGICAL_ROLES`, `ADMIN_ROLES`), and case isolation (`CasesService.canViewCase` / `canUpdateCase` / `canDeleteCase`).

---

## 5. Verification Results & Limitations

| Check | Result | Scope / Notes |
| :--- | :--- | :--- |
| **`npm run test:backend`** | **155 Passed, 2 Skipped, 0 Failed** | Includes updated `migrations.test.ts` (7/7) and `postgres-adapter.test.ts`. Live staging & storage suites skipped (`[BLOCKED BY CONFIGURATION]`). |
| **`python -m pytest tests/`** | **107 Passed, 0 Failed** | All Python clinical/evaluator tests pass. |
| **`npx oxlint backend/ api/`** | **0 Errors** | Clean static lint on backend and API routes. |
| **`npm run build`** | **Passed** | `tsc -b && vite build` succeeded; zero `src/` files were modified. |
| **Live PostgreSQL Execution** | **`[BLOCKED]`** | No local PostgreSQL binary/Docker or live staging DB available in environment. |


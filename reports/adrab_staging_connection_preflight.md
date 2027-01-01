# ADRAB — Supabase Staging Connection & Migration Preflight Report

**Date:** December 2, 2026  
**Repository:** `d:\ML_Projects\adrab\sadie1` (`main`)  
**Preflight Outcome:** **BLOCKED — CONFIGURATION REQUIRED**

---

## 1. Environment Configuration Inspection

Inspected `sadie1/` and active process environment variables without printing any secret values:
- **Local `.env` Files Present:** Only [.env.example](file:///d:/ML_Projects/adrab/sadie1/.env.example) exists. No `.env`, `.env.local`, or `.env.staging` file is present. (`.gitignore` properly ignores `.env` and `.env.*` except `!.env.example`.)
- **Missing Staging Credentials (Absent from both `.env*` files and `process.env`):**
  - **Browser-Safe Variables:**
    - `VITE_SUPABASE_URL`
    - `VITE_SUPABASE_ANON_KEY`
  - **Server-Only Variables:**
    - `SUPABASE_URL`
    - `SUPABASE_ANON_KEY`
    - `SUPABASE_SERVICE_ROLE_KEY`
    - `DATABASE_URL`
    - `STORAGE_SIGNING_SECRET` (for server-side fallback/local signing parity)
  - **Live Staging Verification Variables (for [staging-live-integration.test.ts](file:///d:/ML_Projects/adrab/sadie1/backend/tests/staging-live-integration.test.ts) & [storage-cloud-integration.test.ts](file:///d:/ML_Projects/adrab/sadie1/backend/tests/storage-cloud-integration.test.ts)):**
    - `LIVE_STAGING_TESTS` (`true`)
    - `LIVE_CLOUD_STORAGE_TESTS` (`true`)
    - `TEST_LIVE_SUPABASE_URL`
    - `TEST_LIVE_SUPABASE_ANON_KEY`
    - `TEST_LIVE_SUPABASE_SERVICE_KEY`
    - `TEST_LIVE_STORAGE_BUCKET` (`case-files`)
    - `TEST_LIVE_USER_EMAIL`
    - `TEST_LIVE_USER_PASSWORD`

---

## 2. Supabase Connectivity, Project Identity & Database Emptiness Check

- **Supabase Connectivity:** **Not Executed (Blocked)** — `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `DATABASE_URL` are not configured.
- **Dedicated Staging Project Confirmation:** **Blocked** — Cannot verify target project reference or organization until staging credentials are provided.
- **Database Emptiness / Conflicting Tables Check:** **Blocked** — Cannot inspect `information_schema.tables` or existing `public.*` / `supabase_migrations` tables without a live staging connection.

---

## 3. Migration 001–007 Execution Order & Prerequisites

Verified locally on disk (`backend/db/migrations/`) and via [migrations.test.ts](file:///d:/ML_Projects/adrab/sadie1/backend/tests/migrations.test.ts) (`7/7` passing):
1. [001_initial_schema.sql](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/001_initial_schema.sql) — Core `UUID` schema (`profiles`, `cases`, `case_*`, `knowledge_documents`, `rubric_criteria`, `copilot_*`). Prerequisite: `uuid-ossp` and `pgcrypto` extensions enabled (`CREATE EXTENSION IF NOT EXISTS`).
2. [002_rls_security_policies.sql](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/002_rls_security_policies.sql) — Security helper functions (`current_user_role`, `is_data_admin`, `is_surgical_staff`) and RLS policies (including append-only `case_audit_logs`).
3. [003_raw_clinical_records.sql](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/003_raw_clinical_records.sql) — `raw_clinical_examinations`, `raw_patient_questionnaires`, `raw_radiological_observations`, epistemic constraints, and verification RLS.
4. [004_users_knowledge_copilot.sql](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/004_users_knowledge_copilot.sql) — `profiles` / `knowledge` / `copilot` indexes and `rubric_versions` table + RLS.
5. [005_research_ai_corpus.sql](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/005_research_ai_corpus.sql) — `research_documents`, `research_document_chunks`, `research_inquiry_logs` + governance RLS.
6. [006_schema_parity_and_operational_sync.sql](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/006_schema_parity_and_operational_sync.sql) — Operational parity columns (`cases.notes`, `cases.is_archived`, `case_measurements.*`, `case_files.*`) and indexes.
7. [007_storage_and_atomic_transactions.sql](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/007_storage_and_atomic_transactions.sql) — `file_upload_sessions`, storage metadata columns on `case_files`, `confirm_file_upload_atomic(TEXT, BIGINT, TEXT, TEXT, UUID)` RPC, and upload session RLS.

No migrations were modified or applied.

---

## 4. Browser-Safe vs. Server-Only Secret Separation

Verified via [env.test.ts](file:///d:/ML_Projects/adrab/sadie1/backend/tests/env.test.ts) (`5/5` passing) and [frontend-auth.test.ts](file:///d:/ML_Projects/adrab/sadie1/backend/tests/frontend-auth.test.ts) (`9/9` passing):
- Browser code under `src/` references only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in [supabase.ts](file:///d:/ML_Projects/adrab/sadie1/src/lib/supabase.ts).
- Static scan confirms zero occurrences of `SUPABASE_SERVICE_ROLE_KEY` or `DATABASE_URL` in `src/`.
- [getClientSafeEnv()](file:///d:/ML_Projects/adrab/sadie1/backend/config/env.ts#L217-L237) explicitly strips `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, and `GEMINI_API_KEY`.

---

## 5. Private `case-files` Bucket Requirements

Confirmed against [storage-service.ts](file:///d:/ML_Projects/adrab/sadie1/backend/services/storage-service.ts):
- **Bucket Name:** `case-files` (or `SUPABASE_STORAGE_BUCKET` override).
- **Visibility:** **Private** (Public access **disabled**). All downloads use short-lived signed URLs (`createSignedUrl`).
- **Upload Protocol:** Standard signed PUT (`createSignedUploadUrl`) and resumable TUS (`https://<project-ref>.storage.supabase.co/storage/v1/upload/resumable` or `SUPABASE_TUS_ENDPOINT`), governed by `STORAGE_PLAN_TIER` (`free`: 50 MB ceiling; `pro`/`team`/`enterprise`: up to 2 GB application default).

---

## 6. Remaining Manual Supabase Dashboard Actions

1. **Provision Dedicated Staging Project:** Create/select an isolated Supabase staging project (never production; zero PHI).
2. **Create `.env.local` Locally (Uncommitted):** Copy [.env.example](file:///d:/ML_Projects/adrab/sadie1/.env.example) to `.env.local` and populate the staging keys listed in Section 1.
3. **Verify Target Database State:** Confirm `public` schema has no conflicting legacy tables before running migrations `001`–`007`.
4. **Create Private Storage Bucket:** In **Storage → Buckets**, create `case-files` with **Public = OFF**.
5. **Configure Auth & Synthetic Test User:** Enable Email/Password provider in **Authentication → Providers**, set Site URL (`http://localhost:5173`), create a synthetic staging user in `auth.users`, and insert a corresponding active row in `public.profiles` (`role = 'Chief Surgeon'`, `active = true`).

---

## 7. Final Verdict

**BLOCKED — CONFIGURATION REQUIRED**


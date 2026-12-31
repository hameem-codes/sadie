# ADRAB — Supabase Staging Storage & Live Integration Report

**Date:** December 3, 2026  
**Target Project:** `sadie-staging1` (`uwbxalyhjroizaenjzcn`)  
**Repository:** `D:\ML_Projects\adrab\sadie1`  
**Staging Readiness Verdict:** **STAGING READY — ALL LIVE INTEGRATIONS VERIFIED**

---

## 1. Private Storage Bucket Configuration (`case-files`)

- **Bucket Status:** Created and verified via Supabase Storage Admin API.
- **Name:** `case-files`
- **Public Access:** **Disabled (`public: false`)**
- **File Size Limit:** **50 MB (`52428800` bytes)**, matching the Supabase Free plan tier (`STORAGE_PLAN_TIER=free`).
- **Storage RLS Policies (`storage.objects`):** `0` permissive policies defined for `anon` or `authenticated`. All uploads and downloads are brokered by [storage-service.ts](file:///d:/ML_Projects/adrab/sadie1/backend/services/storage-service.ts) using server-side authorization (`SUPABASE_SERVICE_ROLE_KEY`), short-lived signed PUT URLs, TUS `x-signature` tokens, and short-lived signed download URLs (`createSignedUrl`).

---

## 2. Synthetic Staging Test Account

- **Status:** Created and confirmed in Supabase Auth (`email_confirm: true`), with matching row upserted into `public.profiles`.
- **Email:** `staging-surgeon@example.com` (synthetic `example.com` domain; zero real user or patient data)
- **Auth User ID:** `6af4a0d7-95d6-447e-960d-fd71b362b931`
- **Assigned Role:** `Chief Surgeon` (`status: 'Active'`, `active: true`, `department: 'Craniofacial Surgery'`)
- **Credentials Storage:** Stored locally in gitignored `.env` (`TEST_LIVE_USER_EMAIL`, `TEST_LIVE_USER_PASSWORD`); password and keys are never printed in logs or reports.

---

## 3. Live Staging Test Results (Actual Cloud Execution)

Executed with `LIVE_STAGING_TESTS=true` and `LIVE_CLOUD_STORAGE_TESTS=true` loaded from `.env` against `sadie-staging1` (`uwbxalyhjroizaenjzcn`):

### 3.1 [staging-live-integration.test.ts](file:///d:/ML_Projects/adrab/sadie1/backend/tests/staging-live-integration.test.ts) — **5/5 Passed, 0 Failed**
1. **Supabase Auth Login, Refresh & Logout:** `signInWithPassword`, `refreshSession`, and `signOut` succeeded against live Supabase Auth.
2. **Backend JWT Verification & Profile/Role Retrieval:** `authenticateRequest()` verified live JWT and retrieved `role = 'Chief Surgeon'` and `active = true` from `public.profiles`.
3. **PostgreSQL Case & Clinical-Record Persistence:** `CasesService.createCase()`, `getCaseById()`, `PostgresDatabaseAdapter.insertExamination()`, and `listExaminationsForCase()` persisted and retrieved records in live PostgreSQL.
4. **Private Synthetic-File Upload, Download & Deletion:** `StorageService.createUploadSession()`, direct HTTP `PUT` to signed URL, `confirmUploadSession()` (atomic RPC `confirm_file_upload_atomic`), `generateSignedDownloadUrl()`, and `deleteFile()` succeeded against live `case-files` bucket and PostgreSQL.
5. **Copilot Persistence & Research Corpus Retrieval:** `createConversation()`, `addCopilotMessage()`, `getConversationMessages()`, and `getResearchCorpusStats()` succeeded against live PostgreSQL.

### 3.2 [storage-cloud-integration.test.ts](file:///d:/ML_Projects/adrab/sadie1/backend/tests/storage-cloud-integration.test.ts) — **3/3 Passed, 0 Failed**
1. **Bucket Connectivity & Plan Configuration:** Confirmed `case-files` bucket existence and accessibility.
2. **Signed Standard Upload URL & Direct Object Persistence:** Uploaded synthetic buffer via signed PUT URL, confirmed checksum/size, generated signed download URL, and cleaned up.
3. **Signed TUS Resumable Authorization Parameters:** Verified `resumable-tus` method (`10 MB` on Free plan > `6 MB` threshold), dedicated `/storage/v1/upload/resumable` endpoint, `x-signature` token mapping, `6 MB` chunk size, `Upload-Metadata`, and unauthorized confirmation rejection (`403 Forbidden`).

---

## 4. Cleanup Verification

Post-test cleanup verified on `sadie-staging1`:
- `cases`: `0` rows
- `copilot_conversations`: `0` rows
- `case_files`: `0` rows
- `file_upload_sessions`: `0` rows
- `case-files` bucket (`cases/` prefix): `0` objects
- `public.profiles`: `1` row (`staging-surgeon@example.com` preserved)
- `adrab_meta.migration_history`: `7` rows (`001`–`007` preserved)

---

## 5. Remaining Supabase Setup & Production Blockers

1. **Research Corpus & Reference Data Seeding:** `research_documents` / `knowledge_documents` / `rubric_criteria` are empty (`0` rows) on staging until reference seed data is imported.
2. **Production Environment Provisioning:** Production Supabase project, Vercel Production environment variables (`NODE_ENV=production`, `DB_DRIVER=postgres`, `STORAGE_PROVIDER=supabase`, and secrets), and Supabase Auth production redirect URLs are not yet provisioned.
3. **Plan Tier for Large Scans (> 50 MB):** Staging uses the Supabase Free plan (`50 MB` limit). Production volumetric CBCT/DICOM datasets > `50 MB` require Supabase Pro (`STORAGE_PLAN_TIER=pro`).


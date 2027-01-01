# ADRAB — Supabase Staging Setup & Preflight Audit

**Date:** December 1, 2026  
**Repository:** `d:\ML_Projects\adrab\sadie1` (`main`)  
**Status:** Preflight Complete — **Do NOT execute live migrations until schema mismatches in Section 2 are reconciled**

---

## 1. Preflight Summary

An audit of [001_initial_schema.sql](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/001_initial_schema.sql) through [007_storage_and_atomic_transactions.sql](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/007_storage_and_atomic_transactions.sql), [postgres-adapter.ts](file:///d:/ML_Projects/adrab/sadie1/backend/db/postgres-adapter.ts), [auth.ts](file:///d:/ML_Projects/adrab/sadie1/backend/middleware/auth.ts), and [storage-service.ts](file:///d:/ML_Projects/adrab/sadie1/backend/services/storage-service.ts) was completed without modifying live databases or committing secrets.

### Verified Alignment
- **`public.profiles` & Supabase Auth (`001` + `auth.ts`)**: [001_initial_schema.sql](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/001_initial_schema.sql#L14-L35) defines `public.profiles` referencing `auth.users(id)` with `email`, `name`, `role` (`Chief Surgeon`, `Attending Surgeon`, `Fellow`, `Senior Resident`, `Junior Resident`, `Radiologist`, `Clinical Research Coordinator`, `Data Administrator`), `department`, and `active`. [auth.ts](file:///d:/ML_Projects/adrab/sadie1/backend/middleware/auth.ts#L92-L123) queries `profiles` by `authData.user.id` and rejects `active = false`.
- **Storage Service (`storage-service.ts`)**: Expects a private bucket (`SUPABASE_STORAGE_BUCKET=case-files`), uses `createSignedUploadUrl` / `createSignedUrl` / `remove`, and derives the dedicated TUS endpoint `https://<project-ref>.storage.supabase.co/storage/v1/upload/resumable` (or `SUPABASE_TUS_ENDPOINT`).

---

## 2. Schema & Configuration Mismatches Identified (Must Resolve Before Migration)

1. **`UUID` vs `TEXT` Primary/Foreign Key Mismatch (`001`/`003` vs `004`/`006`/`007` & `postgres-adapter.ts`)**
   - `001_initial_schema.sql` and `003_raw_clinical_records.sql` define `id`, `case_id`, `owner_id`, `user_id`, `examiner_id`, `recorded_by`, `reviewer_id`, `imaging_file_id`, `conversation_id` as **`UUID`**.
   - [postgres-adapter.ts](file:///d:/ML_Projects/adrab/sadie1/backend/db/postgres-adapter.ts#L188) generates string IDs (`cs-...`, `m-...`, `file-...`, `convo-...`, `msg-...`, `audit-...`), which will fail with PostgreSQL `22P02` (`invalid input syntax for type uuid`) against `001`/`003`.
   - `004_users_knowledge_copilot.sql` defines `copilot_conversations.case_id TEXT ... FOREIGN KEY (case_id) REFERENCES cases(id)`, which fails in PostgreSQL (`42804`) because `cases.id` is `UUID`.
   - `007_storage_and_atomic_transactions.sql` defines `file_upload_sessions.case_id TEXT NOT NULL REFERENCES public.cases(id)` (fails `42804` against `UUID`), and `confirm_file_upload_atomic` inserts `TEXT` `v_file_id` (`file-...`) into `case_files.id` (`UUID` in `001`).

2. **Shadowed `CREATE TABLE IF NOT EXISTS` in `004` & `006`**
   - `001` already creates `knowledge_documents`, `rubric_criteria`, `copilot_conversations`, and `copilot_messages`.
   - `004` and `006` use `CREATE TABLE IF NOT EXISTS` with different column names (`code` vs `criterion_code`, `role` vs `sender_role`, `thinking_trace_json` vs `thinking_trace`, plus `owner_id`, `case_name`, `timestamp`, `user_name`, `user_role`, `case_context_id`). On a fresh database where `001` runs first, `004`/`006` will silently skip table creation, causing `postgres-adapter.ts` queries to fail on missing columns.

3. **Missing Columns on `public.cases` (`notes`, `is_archived`)**
   - [postgres-adapter.ts](file:///d:/ML_Projects/adrab/sadie1/backend/db/postgres-adapter.ts#L210-L211) inserts `notes` and `is_archived` into `cases`, whereas `001` uses `clinical_notes` and neither `001` nor `006` adds `notes` or `is_archived`.

4. **`case_audit_logs` Column & Type Mismatch in `007`**
   - `001` defines `case_audit_logs` with `details JSONB` and `created_at TIMESTAMPTZ`.
   - `007` (`confirm_file_upload_atomic`) inserts `(id, case_id, user_id, action, details, timestamp)` with a `TEXT` `id`, `TEXT` `details`, and non-existent column `timestamp`.

5. **Dual User Tables (`public.profiles` vs `public.users`)**
   - `auth.ts` reads `public.profiles` (`001`), while `postgres-adapter.ts` reads/writes `public.users` (`004`) with a different `role` CHECK constraint (`Resident`, `Oral Radiologist`, `Administrator`).

6. **Missing RLS on `005_research_ai_corpus.sql` & Missing `storage.objects` Policies**
   - `005` does not enable RLS on `research_documents`, `research_document_chunks`, or `research_inquiry_logs`.
   - Private `case-files` bucket creation and `storage.objects` RLS policies are not included in `001`–`007`.

---

## 3. Exact Migration Execution Order (After Reconciling Section 2)

Once a corrective alignment migration (or reconciled `001`–`007` set) resolves the `UUID`/`TEXT` and column parity mismatches above, execute in strict numerical order on the **staging** project only:

1. `backend/db/migrations/001_initial_schema.sql`
2. `backend/db/migrations/002_rls_security_policies.sql`
3. `backend/db/migrations/003_raw_clinical_records.sql`
4. `backend/db/migrations/004_users_knowledge_copilot.sql`
5. `backend/db/migrations/005_research_ai_corpus.sql`
6. `backend/db/migrations/006_schema_parity_and_operational_sync.sql`
7. `backend/db/migrations/007_storage_and_atomic_transactions.sql`

---

## 4. Private Bucket & Storage Policy Configuration

In the Supabase Staging Dashboard (**Storage → Buckets**):
- **Bucket Name:** `case-files`
- **Public Bucket:** **OFF (Private)**
- **Allowed MIME Types / Size Limit:** Configure per plan tier (`50 MB` on Free; up to `2 GB` application cap via `STORAGE_MAX_FILE_SIZE_BYTES` on Pro/Team).
- **Storage RLS Policies (`storage.objects`)**:
  - Backend operations use `SUPABASE_SERVICE_ROLE_KEY` via [storage-service.ts](file:///d:/ML_Projects/adrab/sadie1/backend/services/storage-service.ts) and issue short-lived signed URLs.
  - Keep `storage.objects` closed to `anon` and restrict direct `authenticated` access to `bucket_id = 'case-files'`.

---

## 5. Authentication Provider Setup (Staging)

In Supabase Staging Dashboard (**Authentication → Providers & URL Configuration**):
1. Enable **Email** provider (disable public self-signup if clinician accounts are admin-provisioned).
2. Set **Site URL** to `http://localhost:5173` (local staging verification) or your staging preview URL.
3. Add a dedicated synthetic test user in **Authentication → Users** (e.g., `staging-surgeon@example.org`) and insert a matching row in `public.profiles` (`id = <auth_user_uuid>`, `role = 'Chief Surgeon'`, `active = true`).

---

## 6. Environment Variables & Local Configuration

Do **not** commit `.env` or `.env.local` (both are gitignored). Copy [.env.example](file:///d:/ML_Projects/adrab/sadie1/.env.example) to `.env.local` for staging verification:

### Browser-Safe (`VITE_*` prefix only)
- `VITE_APP_TITLE=SADIE`
- `VITE_API_BASE_URL=/api`
- `VITE_SUPABASE_URL=<staging_project_url>`
- `VITE_SUPABASE_ANON_KEY=<staging_anon_key>`

### Server-Only (Never `VITE_*` prefixed)
- `NODE_ENV=development` (or `production` when testing production fail-safes)
- `DB_DRIVER=postgres`
- `STORAGE_PROVIDER=supabase`
- `SUPABASE_URL=<staging_project_url>`
- `SUPABASE_ANON_KEY=<staging_anon_key>`
- `SUPABASE_SERVICE_ROLE_KEY=<staging_service_role_key>`
- `DATABASE_URL=<staging_postgres_connection_string>`
- `SUPABASE_STORAGE_BUCKET=case-files`
- `STORAGE_SIGNING_SECRET=<random-32-byte-hex-secret>`

### Staging Integration Test Variables
- `LIVE_STAGING_TESTS=true`
- `LIVE_CLOUD_STORAGE_TESTS=true`
- `TEST_LIVE_SUPABASE_URL=<staging_project_url>`
- `TEST_LIVE_SUPABASE_ANON_KEY=<staging_anon_key>`
- `TEST_LIVE_SUPABASE_SERVICE_KEY=<staging_service_role_key>`
- `TEST_LIVE_STORAGE_BUCKET=case-files`
- `TEST_LIVE_USER_EMAIL=<dedicated_staging_test_user_email>`
- `TEST_LIVE_USER_PASSWORD=<dedicated_staging_test_user_password>`

---

## 7. Rollback Considerations

- **Database:** Take a Supabase point-in-time snapshot/backup before applying migrations. Since this is a dedicated staging project, rollback of schema changes can be performed by dropping/recreating the `public` schema tables or restoring the pre-migration snapshot.
- **Storage:** Staging tests in [staging-live-integration.test.ts](file:///d:/ML_Projects/adrab/sadie1/backend/tests/staging-live-integration.test.ts) and [storage-cloud-integration.test.ts](file:///d:/ML_Projects/adrab/sadie1/backend/tests/storage-cloud-integration.test.ts) clean up uploaded objects in `test.after()`. Any orphaned objects under `cases/` in staging can be purged from the `case-files` bucket.

---

## 8. Verification Commands

```powershell
# Run full backend suite (includes live staging & storage checks when env vars are set)
npm run test:backend

# Run specifically the 10-check staging live integration suite
npx tsx --test backend/tests/staging-live-integration.test.ts

# Run specifically the live storage integration suite
npx tsx --test backend/tests/storage-cloud-integration.test.ts

# Run Python clinical/evaluator suite, linter, and production build
python -m pytest tests/
npx oxlint backend/ api/ src/
npm run build
```


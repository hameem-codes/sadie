# ADRAB — Migration Execution Checklist (Staging)

**Date:** December 1, 2026  
**Target:** Dedicated Supabase Staging Project Only (Never Production)  

---

## 1. Pre-Execution Checks
- [ ] Confirm target is a **dedicated staging** Supabase project (zero real patient data / PHI).
- [ ] Take a pre-migration database snapshot in Supabase Dashboard (**Database → Backups**).
- [ ] Confirm no files under `src/` were altered during schema reconciliation.

## 2. Sequential Migration Execution Order
Execute each file in **Supabase SQL Editor** (or `supabase db push` / `psql`) in exact numerical order:

1. [ ] `backend/db/migrations/001_initial_schema.sql` — Core tables (`profiles`, `cases`, `case_*`, `knowledge_documents`, `rubric_criteria`, `copilot_*`) with `UUID` PKs/FKs.
2. [ ] `backend/db/migrations/002_rls_security_policies.sql` — RLS helper functions (`current_user_role`, `is_data_admin`, `is_surgical_staff`) and policies (including append-only `case_audit_logs`).
3. [ ] `backend/db/migrations/003_raw_clinical_records.sql` — Raw examinations, PROMs, radiological observations, epistemic constraints, and verification RLS.
4. [ ] `backend/db/migrations/004_users_knowledge_copilot.sql` — Operational indexes on `profiles`, `knowledge_documents`, `rubric_criteria`, `copilot_*`, plus `rubric_versions` table & RLS.
5. [ ] `backend/db/migrations/005_research_ai_corpus.sql` — `research_documents`, `research_document_chunks`, `research_inquiry_logs`, plus governance RLS policies.
6. [ ] `backend/db/migrations/006_schema_parity_and_operational_sync.sql` — Operational columns (`cases.notes`, `cases.is_archived`, `case_measurements.*`, `case_files.*`) and indexes.
7. [ ] `backend/db/migrations/007_storage_and_atomic_transactions.sql` — `file_upload_sessions`, storage metadata columns on `case_files`, `confirm_file_upload_atomic(TEXT, BIGINT, TEXT, TEXT, UUID)` RPC, and upload session RLS.

## 3. Post-Migration Storage & Auth Setup
- [ ] Create private Storage bucket `case-files` (**Public = OFF**).
- [ ] Enable Email/Password Auth provider and configure staging Site URL / Redirect URLs.
- [ ] Create dedicated synthetic staging test user in `auth.users` and matching row in `public.profiles` (`active = true`, `role = 'Chief Surgeon'`).

## 4. Post-Migration Verification Commands
Run locally against staging credentials (in `.env.local`, never committed):
```powershell
npx tsx --test backend/tests/staging-live-integration.test.ts
npx tsx --test backend/tests/storage-cloud-integration.test.ts
npm run test:backend
```


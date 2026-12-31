# ADRAB — Supabase Staging Migration Execution Report

**Date:** December 3, 2026  
**Target Project:** `sadie-staging1` (`uwbxalyhjroizaenjzcn`)  
**Repository:** `D:\ML_Projects\adrab\sadie1`  
**Final Verdict:** **ALL 7 MIGRATIONS APPLIED AND VERIFIED**

---

## 1. Pre-Execution Safety Verification

- **Project Reference Confirmed:** `uwbxalyhjroizaenjzcn` (verified in both `SUPABASE_URL` and `DATABASE_URL` user without printing secrets).
- **Pre-Migration State:** `public` schema was confirmed empty (`0` tables, `0` routines), and `adrab_meta.migration_history` did not exist.
- **Destructive SQL Scan:** Scanned `001`–`007` for `DROP TABLE`, `DROP DATABASE`, `DROP SCHEMA`, `TRUNCATE`, `DELETE FROM`, and `DROP COLUMN` — **0 destructive operations found**.
- **Concurrency & Privilege Controls:** Acquired PostgreSQL session advisory lock (`847291042`) and created private tracking schema `adrab_meta.migration_history` with all privileges revoked from `PUBLIC`, `anon`, and `authenticated`.

---

## 2. Migration Execution History (`adrab_meta.migration_history`)

All 7 migrations executed sequentially, each within its own transaction:

| Version | Filename | Status | SHA-256 Checksum | Applied At (UTC) |
| :--- | :--- | :--- | :--- | :--- |
| `001` | [001_initial_schema.sql](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/001_initial_schema.sql) | **APPLIED** | `4f42072101bad7c05aa61f2912aaaec49d876b2464be8d0568e61ce01ab4dbf9` | `2026-12-03T07:26:14.483647+00:00` |
| `002` | [002_rls_security_policies.sql](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/002_rls_security_policies.sql) | **APPLIED** | `34b705f51068f88f4a764a1007a2c5d2edd9fb446114befcf94106cc049928a0` | `2026-12-03T07:26:14.792795+00:00` |
| `003` | [003_raw_clinical_records.sql](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/003_raw_clinical_records.sql) | **APPLIED** | `29b16c4db7a7bc3367fe25d2eae0a50da7ce08fd0b99e6623095a7fdc579a484` | `2026-12-03T07:26:14.917631+00:00` |
| `004` | [004_users_knowledge_copilot.sql](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/004_users_knowledge_copilot.sql) | **APPLIED** | `c7adddeeb2f5ee157fa1e03089b35dcd259e88fec3e044d31a0673fc0416f205` | `2026-12-03T07:26:15.044458+00:00` |
| `005` | [005_research_ai_corpus.sql](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/005_research_ai_corpus.sql) | **APPLIED** | `54073d1e4378973d6d6bd4fa9cb1428964866e4522bfe2fcb86a5f33381d56b6` | `2026-12-03T07:26:15.173667+00:00` |
| `006` | [006_schema_parity_and_operational_sync.sql](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/006_schema_parity_and_operational_sync.sql) | **APPLIED** | `89bd7c159c5273b464f701ca9927d44e1337fa4c869d88e578d220ec6410adfa` | `2026-12-03T07:26:15.294620+00:00` |
| `007` | [007_storage_and_atomic_transactions.sql](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/007_storage_and_atomic_transactions.sql) | **APPLIED** | `1e0dccafafd48caa6c70782026091201dcd9385f891164129c8a475fb2371667` | `2026-12-03T07:26:15.430079+00:00` |

---

## 3. Post-Execution Read-Only Verification

### 3.1 Tables, RLS & Policy Coverage (`19/19` Public Tables)
All 19 `public` tables exist, have `relrowsecurity = True`, and have active RLS policies:
- `profiles` (2 policies, 5 indexes) — `UUID` PK (`auth.users(id)`), `email`, `role`, `status`, `active`.
- `cases` (4 policies, 10 indexes) — `UUID` PK, `owner_id UUID`, `notes`, `is_archived`, `is_deleted`, `patient_name`.
- `case_findings` (4 policies, 2 indexes)
- `case_measurements` (4 policies, 3 indexes)
- `case_timeline_events` (4 policies, 2 indexes)
- `case_files` (3 policies, 4 indexes)
- `case_audit_logs` (2 policies: SELECT & append-only INSERT; 3 indexes)
- `raw_clinical_examinations` (2 policies, 2 indexes)
- `raw_patient_questionnaires` (2 policies, 2 indexes)
- `raw_radiological_observations` (3 policies, 3 indexes)
- `knowledge_documents` (2 policies, 2 indexes)
- `rubric_criteria` (2 policies, 4 indexes)
- `rubric_versions` (2 policies, 1 index)
- `copilot_conversations` (1 policy, 3 indexes)
- `copilot_messages` (1 policy, 3 indexes)
- `research_documents` (2 policies, 5 indexes)
- `research_document_chunks` (2 policies, 2 indexes)
- `research_inquiry_logs` (2 policies, 2 indexes)
- `file_upload_sessions` (3 policies, 5 indexes) — `id TEXT`, `case_id UUID -> cases(id)`, `uploader_id UUID -> profiles(id)`.

### 3.2 Foreign Keys & PostgreSQL Functions
- **24 Foreign Keys** verified across `public` tables (all `cases`/`profiles`/`case_files`/`copilot_conversations` FKs are `UUID`; `research_document_chunks.document_id` is `TEXT -> research_documents(id)`).
- **4 PostgreSQL Functions / RPCs** verified in `public`:
  - `confirm_file_upload_atomic(p_session_id text, p_actual_size_bytes bigint, p_sha256_hash text, p_checksum_status text, p_actor_id uuid)`
  - `current_user_role()`
  - `is_data_admin()`
  - `is_surgical_staff()`

### 3.3 Warnings / Failures
- **0 warnings, 0 failures.** No synthetic or clinical records were inserted, `.env` was not modified, no secrets were printed, and no files under `src/` were modified.


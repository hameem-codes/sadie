# PHASE 02A STEP 06 — Migration 008 Staging Deployment Report

**Date:** 2026-12-20  
**Repository:** `C:\adrab\sadie1`  
**Branch:** `recovery/phase1-phase2a-integration`  
**Target Project:** `sadie-staging1` (`uwbxalyhjroizaenjzcn`, **staging only**)  
**Current Phase:** **Stage A Complete — Stopped at Stage B (Awaiting Explicit User Approval; Migration `008` NOT Applied)**

---

## Stage A — Pre-Deployment Checks (Completed Read-Only)

1. **`DATABASE_URL` Target Project Verification (`npm.cmd run db:check`):**
   - `Status: CONNECTED` (`195–203ms`, PostgreSQL `17.12`, database `postgres`, user `postgres.uwbxalyhjroizaenjzcn`, `Project Ref Match: true`, encrypted TLS `sslmode=require` over `aws-0-ap-south-1.pooler.supabase.com:5432`).
2. **Existing Migration History (`adrab_meta.migration_history`):**
   - Migrations `001`–`007` are recorded as applied (`2026-12-03`) with matching SHA-256 checksums:
     - `001_initial_schema.sql`: `4f42072101bad7c05aa61f2912aaaec49d876b2464be8d0568e61ce01ab4dbf9`
     - `002_rls_security_policies.sql`: `34b705f51068f88f4a764a1007a2c5d2edd9fb446114befcf94106cc049928a0`
     - `003_raw_clinical_records.sql`: `29b16c4db7a7bc3367fe25d2eae0a50da7ce08fd0b99e6623095a7fdc579a484`
     - `004_users_knowledge_copilot.sql`: `c7adddeeb2f5ee157fa1e03089b35dcd259e88fec3e044d31a0673fc0416f205`
     - `005_research_ai_corpus.sql`: `54073d1e4378973d6d6bd4fa9cb1428964866e4522bfe2fcb86a5f33381d56b6`
     - `006_schema_parity_and_operational_sync.sql`: `89bd7c159c5273b464f701ca9927d44e1337fa4c869d88e578d220ec6410adfa`
     - `007_storage_and_atomic_transactions.sql`: `1e0dccafafd48caa6c70782026091201dcd9385f891164129c8a475fb2371667`
3. **Migration `008` Status Check:**
   - `has_008 = false` — Migration `008` is **NOT applied** on `sadie-staging1`.
4. **Backup Verification:**
   - **Continuous PostgreSQL WAL Archiving (`pg_stat_archiver`):** Active (`archived_count = 51`, `last_archived_wal = 0000000100000000000000AE`, `last_archived_time = 2026-12-20 14:45:03.906834+00 UTC`, `failed_count = 0`).
   - **Local Logical Pre-`008` Snapshot Captured:** Exported all current `47` `pg_policies`, `4` `pg_proc` function definitions/ACLs, triggers, `migration_history`, and research-corpus counts (`30` total: `14` `in_review`, `16` `approved`) to [staging_pre_008_snapshot.json](file:///c:/adrab/sadie1/reports/backups/staging_pre_008_snapshot.json).
   - **Disclosure:** `SUPABASE_ACCESS_TOKEN` is absent locally, so Supabase Dashboard daily scheduled snapshot timestamps via Management API could not be queried from CLI; continuous WAL archiving + full local policy/function snapshot are verified.
5. **Final SQL & Checksum Verification:**
   - File: [backend/db/migrations/008_rls_security_hardening.sql](file:///c:/adrab/sadie1/backend/db/migrations/008_rls_security_hardening.sql)
   - Byte size: `26703` bytes
   - SHA-256 checksum: `043425e3e540fbd5a157f8d536ca60a47bef44e909f4506d90efa19e262c7230`
   - Tested dry-run in [apply-migration-008.ts](file:///c:/adrab/sadie1/backend/scripts/apply-migration-008.ts) (`DRYRUN_EXIT=0`), `oxlint` (`0` errors, `0` warnings), and `migrations.test.ts` (`8/8` passed).
6. **Transactional Execution Safety:**
   - [apply-migration-008.ts](file:///c:/adrab/sadie1/backend/scripts/apply-migration-008.ts) validates project ref `uwbxalyhjroizaenjzcn`, checks `001`–`007` presence and `008` absence, and executes `008_rls_security_hardening.sql` + `INSERT INTO adrab_meta.migration_history` inside an explicit `BEGIN; ... COMMIT;` transaction with automatic `ROLLBACK` on any error.

---

## Stage B — Deployment Authorization Summary (STOPPED — Pending User Approval)

- **Exact Migration File & Checksum:** [008_rls_security_hardening.sql](file:///c:/adrab/sadie1/backend/db/migrations/008_rls_security_hardening.sql) (`26,703` bytes, SHA-256: `043425e3e540fbd5a157f8d536ca60a47bef44e909f4506d90efa19e262c7230`).
- **Target Project Confirmation:** `sadie-staging1` (`uwbxalyhjroizaenjzcn`, `aws-0-ap-south-1.pooler.supabase.com:5432`, PostgreSQL `17.12`). Production untouched.
- **Backup Status:** Active Supabase WAL archiving (`51` archived WALs, `0` failures, latest `2026-12-20 14:45:03+00`) + local pre-`008` policy/function snapshot at [staging_pre_008_snapshot.json](file:///c:/adrab/sadie1/reports/backups/staging_pre_008_snapshot.json).
- **Exact Execution Method (Post-Approval):**
  ```powershell
  .\node_modules\.bin\tsx.cmd backend/scripts/apply-migration-008.ts --execute-staging-008
  ```
- **Rollback Procedure:** Execute an explicit `BEGIN; ... COMMIT;` transaction that drops `trg_profiles_prevent_escalation`, `008` helper functions/policies, and `public.case_members`, restores the pre-`008` `002`/`003`/`007` policy & function definitions saved in [staging_pre_008_snapshot.json](file:///c:/adrab/sadie1/reports/backups/staging_pre_008_snapshot.json), and runs `DELETE FROM adrab_meta.migration_history WHERE version = '008';`.

---

## Stage C — Live Deployment & Verification

*Not yet executed — awaiting explicit user approval.*

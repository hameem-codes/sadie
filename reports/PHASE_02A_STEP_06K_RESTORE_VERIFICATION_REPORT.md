# SADIE / ADRAB — Phase 02A Step 06K: Isolated Local Restore Verification Report

- **Date (UTC):** `2026-12-26T17:37:27Z`
- **Repository:** `C:\adrab\sadie1` (`recovery/phase1-phase2a-integration`)
- **Backup Archive Verified:** `reports/backups/sadie_staging_pre008_20261226_173410Z.dump` (`122,782` bytes, untouched)
- **Checksum Sidecar:** `reports/backups/sadie_staging_pre008_20261226_173410Z.dump.sha256` (`1dfd9887854db0663468cbe8624226e95cc46ce473f3e808412534c7ae17155e`)
- **Reference Pre-008 Snapshot:** [staging_pre_008_snapshot.json](file:///c:/adrab/sadie1/reports/backups/staging_pre_008_snapshot.json)
- **Target Restore Environment:** Ephemeral local Docker `postgres:17` (`PostgreSQL 17.12 (Debian 17.12-1.pgdg13+1)`), isolated with `--network none`
- **Final Result:** **`RESTORE VERIFIED WITH DOCUMENTED LIMITATIONS`**

---

## 1. Isolated Restore Environment & Pre-Restore Integrity

| Control | Observed Value / Outcome | Notes |
| --- | --- | --- |
| **PostgreSQL Version** | `PostgreSQL 17.12 (Debian 17.12-1.pgdg13+1)` | Exact major/minor parity with `sadie-staging1` (`17.12`) |
| **Container & Network Isolation** | `sadie_restore_verify_20261226_173727`, DB `sadie_restore_test`, `--network none` | Zero outbound network access; impossible to connect to Supabase staging/production |
| **Pre-Restore SHA-256 Check** | `match=True` (`1dfd9887854db0663468cbe8624226e95cc46ce473f3e808412534c7ae17155e`) | Verified before starting restoration |
| **Backup & Staging Preservation** | Backup files preserved intact; zero staging/production SQL or migrations run | No `.env` credentials loaded into the restore container; `docker rm -f` removed container (`0` remaining) |

---

## 2. `pg_restore --exit-on-error` Execution & Captured Errors

Restoration ran strictly with `--exit-on-error --no-owner` without ignoring or masking failed objects. Initial isolated runs uncovered two real prerequisites before achieving a zero-error restore:

1. **Run 1 (`PRE_DATA_EXIT=1`) — Default `public` Schema Collision:**
   - **Captured error:**
     ```text
     pg_restore: error: could not execute query: ERROR:  schema "public" already exists
     Command was: CREATE SCHEMA public;
     ```
   - **Cause:** Fresh `postgres:17` database creation pre-creates an empty `public` schema, while the custom dump exports `CREATE SCHEMA public`.
   - **Resolution:** Dropped empty default `public` (`DROP SCHEMA IF EXISTS public;`) immediately after installing extensions in `extensions` schema (`ALTER DATABASE sadie_restore_test SET search_path TO public, extensions;`).
2. **Run 2 (`POST_DATA_EXIT=1`) — Missing `supabase_admin` Role in `DEFAULT PRIVILEGES`:**
   - **Captured error:**
     ```text
     pg_restore: error: could not execute query: ERROR:  role "supabase_admin" does not exist
     Command was: ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres;
     ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO anon;
     ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated;
     ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;
     ```
   - **Cause:** `sadie-staging1` retains Supabase default privileges defined for role `supabase_admin`.
   - **Resolution:** Added non-login stub role `supabase_admin` alongside `anon`, `authenticated`, `service_role`, and `authenticator`.
3. **Final Verified Run (`sadie_restore_verify_20261226_173727`) — Clean Zero-Error Restore:**
   - **Stub setup (`STUBS_EXIT=0`):** Created `extensions` (`uuid-ossp`, `pgcrypto`), `auth` schema, roles (`anon`, `authenticated`, `service_role`, `authenticator`, `supabase_admin`), `auth.users`, and `auth.uid()` / `auth.role()` / `auth.jwt()` stubs.
   - **`pg_restore --exit-on-error --no-owner --section=pre-data`:** **`PRE_DATA_EXIT=0`**
   - **`pg_restore --exit-on-error --no-owner --section=data --disable-triggers`:** **`DATA_EXIT=0`**
   - **Cross-schema FK seed (`auth.users`):** **`SEED_USERS_EXIT=0`** (`INSERT 0 1` stub UUID matching `public.profiles` row, preserving referential integrity without exporting staging `auth.users` secrets)
   - **`pg_restore --exit-on-error --no-owner --section=post-data`:** **`POST_DATA_EXIT=0`** (created all `25` FK constraints including `profiles -> auth.users`, `23` constraints, `41` indexes, `47` RLS policies, and `24` ACL entries)

---

## 3. Restored Database Comparison vs. Pre-008 Snapshot

| Verification Target | Expected (`staging_pre_008_snapshot.json`) | Observed Restored (`sadie_restore_test`) | Parity |
| --- | --- | --- | --- |
| **Migration History** | Versions `001`–`007` with exact filenames & SHA-256 checksums (`008` absent) | `001` through `007` present with matching filenames & SHA-256 checksums (`008` absent) | **MATCH (`7/7`)** |
| **Public Table Inventory** | `19` tables (`case_audit_logs`, `case_files`, `case_findings`, `case_measurements`, `case_timeline_events`, `cases`, `copilot_conversations`, `copilot_messages`, `file_upload_sessions`, `knowledge_documents`, `profiles`, `raw_clinical_examinations`, `raw_patient_questionnaires`, `raw_radiological_observations`, `research_document_chunks`, `research_documents`, `research_inquiry_logs`, `rubric_criteria`, `rubric_versions`) | Exact `19` tables restored (`+1` `adrab_meta.migration_history`) | **MATCH (`19/19`)** |
| **RLS Policy Inventory** | `47` policies across `public` tables | `47` policies (`audit_logs_insert_append_only` ... `rubric_versions_select_all`) with matching `tablename`, `policyname`, `cmd`, and `roles` (`{authenticated}`) | **MATCH (`47/47`)** |
| **Functions & ACLs** | `4` `SECURITY DEFINER` functions (`confirm_file_upload_atomic`, `current_user_role`, `is_data_admin`, `is_surgical_staff`), matching `proconfig` & `proacl` | Exact `4` functions restored with `prosecdef=true`, matching `proconfig` (`search_path=public` on 3 helpers, `null` on `confirm_file_upload_atomic`), and exact `proacl` (`{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}`) | **MATCH (`4/4`)** |
| **Triggers** | `0` non-internal triggers in `public` | `[]` (`0` non-internal triggers) | **MATCH (`0/0`)** |
| **Sequences** | `0` standalone sequences (tables use `UUID` PKs with `gen_random_uuid()` or `TEXT` PKs) | `[]` (`0` standalone sequences in `public` and `adrab_meta`) | **MATCH (`0/0`)** |
| **Research Document Counts** | `total_docs=30`, `in_review_excluded=14`, `approved_count=16` | `total_docs=30`, `in_review_excluded=14`, `approved_count=16` (`35` `research_document_chunks`) | **MATCH (`30/14/16`)** |
| **PAP-001 through PAP-014** | All `14` in `in_review` and `approved_for_ai=0` | `count=14`, `all_in_review=true`, `all_not_approved_for_ai=true` | **MATCH (`14/14`)** |
| **Cross-Schema `profiles` FK** | Zero orphaned rows | `orphan_profiles_fk=0` (`profiles=1`, `cases=0`, `case_files=0`, `case_audit_logs=0`) | **VERIFIED** |

---

## 4. Documented Limitations (Excluded Supabase-Managed Dependencies)

Because the backup intentionally excludes Supabase system schemas (`auth`, `storage`, `vault`, `realtime`, `pgbouncer`, `extensions`, `graphql`, `graphql_public`, `pgsodium`) and cluster globals (`pg_roles`):

1. **Local Supabase Stubs Required for Clean Restore:** Restoring onto stock PostgreSQL `17.12` requires pre-creating `anon`, `authenticated`, `service_role`, `authenticator`, `supabase_admin` roles, `extensions` (`uuid-ossp`, `pgcrypto`) with database `search_path` set to `public, extensions`, `auth` schema, and `auth.uid()` / `auth.role()` / `auth.jwt()` stubs (plus dropping empty initial `public` schema first).
2. **`auth.users` Credential Exclusion & Synthetic FK Stubbing:** `auth.users` password hashes, MFA factors, and OAuth tokens are excluded from the logical backup; restoring `public.profiles` (`1` row referencing `auth.users(id)`) requires phased data load (`--section=data --disable-triggers`) plus seeding synthetic `auth.users(id)` rows prior to `--section=post-data` FK constraint creation. Restored `auth.uid()` stubs do not verify Supabase GoTrue JWTs in isolation.
3. **External Storage Blobs Excluded:** `public.case_files` and `public.file_upload_sessions` metadata restore cleanly, whereas binary objects inside Supabase Storage's private `case-files` bucket reside outside PostgreSQL.
4. **Object Ownership:** `--no-owner` assigns restored objects to the restoring role (`postgres`) rather than Supabase internal roles, while retaining all object and default `ACL` grants.

---

## 5. Final Verdict & Safety Confirmation

- **Final Verdict:** **`RESTORE VERIFIED WITH DOCUMENTED LIMITATIONS`**
- **Safety:** Staging and production were never touched; Migration `008` and rollback scripts were never executed; `reports/backups/sadie_staging_pre008_20261226_173410Z.dump` remains preserved; no credentials were exposed; temporary container `sadie_restore_verify_20261226_173727` was destroyed (`docker ps -a --filter "name=sadie_restore_verify"` returned empty).

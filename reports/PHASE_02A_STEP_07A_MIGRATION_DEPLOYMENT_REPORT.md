# SADIE / ADRAB — Phase 02A Step 07A: Migration 008 Staging Deployment & Verification Report

- **Date (UTC):** `2026-12-26T17:41:51Z`
- **Repository:** `C:\adrab\sadie1` (`recovery/phase1-phase2a-integration`)
- **Target Project:** `sadie-staging1` (project ref: `uwbxalyhjroizaenjzcn`, `aws-0-ap-south-1.pooler.supabase.com:5432`, PostgreSQL `17.12`)
- **Migration Applied:** [008_rls_security_hardening.sql](file:///c:/adrab/sadie1/backend/db/migrations/008_rls_security_hardening.sql) (`26,703` bytes, SHA-256: `043425e3e540fbd5a157f8d536ca60a47bef44e909f4506d90efa19e262c7230`)
- **Pre-008 Backup Reference:** `reports/backups/sadie_staging_pre008_20261226_173410Z.dump` (`122,782` bytes, SHA-256: `1dfd9887854db0663468cbe8624226e95cc46ce473f3e808412534c7ae17155e`)
- **Deployment Status:** **`EXECUTED & VERIFIED ON STAGING (sadie-staging1)`** *(Production untouched; no clinical scoring or rubric behavior modified.)*

---

## 1. Pre-Execution Gate Results

All six pre-execution checks passed immediately before running Migration `008`:

| Check | Outcome | Observed Evidence |
| --- | --- | --- |
| **Exact Project Reference** | **PASS** | `uwbxalyhjroizaenjzcn` matched across `DATABASE_URL`, `SUPABASE_URL`, and runner target guard |
| **Migration SHA-256** | **PASS** | `043425e3e540fbd5a157f8d536ca60a47bef44e909f4506d90efa19e262c7230` (`matchExpected=True`); runner dry-run exited `0` |
| **Strict TLS Validation** | **PASS** | `npm.cmd run db:check` -> `Status: CONNECTED`, `TLS Handshake: OK (strict CA verified; source=PGSSLROOTCERT, certs=1)`, `Latency: 259ms` |
| **Prior Migration History** | **PASS** | `001`–`007` present (`versions=["001","002","003","004","005","006","007"]`), `has008=false` |
| **Pre-008 Backup Integrity** | **PASS** | `sadie_staging_pre008_20261226_173410Z.dump` present (`bakExists=True`, `bakShaMatch=True`) |
| **Advisory Lock & Transaction Protections** | **PASS** | Runner advisory lock key `847291008` and explicit `BEGIN; ... COMMIT;` / `ROLLBACK` active |

---

## 2. Migration 008 Execution Command & Exact Output

**Command Executed:**

```powershell
.\node_modules\.bin\tsx.cmd backend/scripts/apply-migration-008.ts --execute-staging-008
```

**Observed Output:**

```text
Target Project Ref : uwbxalyhjroizaenjzcn (sadie-staging1)
Migration File     : 008_rls_security_hardening.sql
Size (bytes)       : 26703
SHA-256 Checksum   : 043425e3e540fbd5a157f8d536ca60a47bef44e909f4506d90efa19e262c7230
TLS Configuration  : strict (rejectUnauthorized=true, source=PGSSLROOTCERT, certs=1)
RESULT             : EXECUTED & COMMITTED (advisoryLock=true)
EXEC_EXIT=0
```

---

## 3. Post-Execution Verification on `sadie-staging1`

### 3.1 Migration History (`adrab_meta.migration_history`)
Confirmed all `8` migrations (`001` through `008`) are recorded, with `001`–`007` preserved at their original `2026-12-03` timestamps/checksums and `008` added cleanly:
- **`008`:** `008_rls_security_hardening.sql` | Checksum `043425e3e540fbd5a157f8d536ca60a47bef44e909f4506d90efa19e262c7230` | Applied `2026-12-26 17:41:51.577641+00`

### 3.2 Policy Inventory (`51` Total Live Policies in `public`)
- **Migration `008` policies verified:** **`37/37`** present (`missing008: []`), replacing all `33` dropped pre-`008` permissive policies (`profiles`, `cases`, `case_findings`, `case_measurements`, `case_timeline_events`, `case_files`, `case_audit_logs`, `raw_clinical_examinations`, `raw_patient_questionnaires`, `raw_radiological_observations`, `file_upload_sessions`) and adding `2` policies on `public.case_members`.
- **Untouched policies verified:** **`14/14`** intact (`missingUntouched: []`, `extraPolicies: []`) across `knowledge_documents` (`2`), `rubric_criteria` (`2`), `copilot_conversations` (`1`), `copilot_messages` (`1`), `rubric_versions` (`2`), `research_documents` (`2`), `research_document_chunks` (`2`), and `research_inquiry_logs` (`2`).

### 3.3 Functions, Permissions (`proacl`), Schema Additions & Triggers
All `9` functions in `public` are `SECURITY DEFINER` with `search_path=public` enforced (`proconfig=["search_path=public"]`), and `PUBLIC` / `anon` execute grants (`=X`, `anon=X`) have been revoked:

| Function | `prosecdef` | `proconfig` | `proacl` |
| --- | :-: | --- | --- |
| `can_access_case` | `true` | `search_path=public` | `{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}` |
| `can_edit_case` | `true` | `search_path=public` | `{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}` |
| `confirm_file_upload_atomic` | `true` | `search_path=public` | `{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}` |
| `current_user_role` | `true` | `search_path=public` | `{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}` |
| `is_active_user` | `true` | `search_path=public` | `{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}` |
| `is_chief_surgeon` | `true` | `search_path=public` | `{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}` |
| `is_data_admin` | `true` | `search_path=public` | `{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}` |
| `is_surgical_staff` | `true` | `search_path=public` | `{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}` |
| `prevent_profile_privilege_escalation` | `true` | `search_path=public` | `{postgres=X/postgres,service_role=X/postgres}` |

- **New Schema Objects:** `public.case_members` exists with RLS enabled (`case_members_exists: true`, `case_members_rls: true`, total `public` tables = `20`); `public.cases.primary_surgeon_id` exists (`cases_primary_surgeon_col: true`).
- **Trigger:** `trg_profiles_prevent_escalation` verified active on `public.profiles`.

### 3.4 Research Governance Unchanged
- `public.research_documents`: **`30`** total documents (`16` `approved`, `14` `PAP-001`–`PAP-014` in `verification_status='in_review'` with `approved_for_ai=0`).
- `public.research_document_chunks`: **`35`** rows intact.

### 3.5 PostgREST Access & Case Authorization Checks
- **`anon` RPC Protection:** `anonClient.rpc('confirm_file_upload_atomic', ...)` rejected cleanly with PostgreSQL SQLSTATE **`42501`** (`permission denied for function confirm_file_upload_atomic`).
- **`anon` Table Isolation:** `anonClient.from('cases' | 'profiles' | 'file_upload_sessions').select('id')` returned **`0` rows** (`error: null`).
- **Authenticated Clinician (`TEST_LIVE_USER_EMAIL`, UID `6af4a0d7-95d6-447e-960d-fd71b362b931`):**
  - Signed in (`signedIn: true`, profile `role='Chief Surgeon'`, `active=true`) and signed out cleanly.
  - Queried `cases` (`casesQueryError: null`, `casesVisible: 0`) and `case_members` (`caseMembersQueryError: null`) with zero RLS recursion errors.
  - Queried `research_documents` -> returned **`16`** approved documents with **`0` `PAP-*` documents visible** (`papVisibleToAuth: 0`).
- **`service_role` Access:** `serviceClient.from('cases').select('id')` (`casesError: null`, `casesCount: 0`) and `profiles` (`profilesCount: 1`) confirmed operational.

---

## 4. Remaining Follow-Up (Outside Deployment Scope)

- Cross-user live PostgREST isolation testing (`Surgeon A` vs. `Surgeon B` vs. `Administrator`, creating and cleaning up synthetic cases across two distinct clinician accounts under `LIVE_RLS_TESTS=true`) remains to be run cleanly in a dedicated follow-up verification step using synthetic multi-user staging accounts.

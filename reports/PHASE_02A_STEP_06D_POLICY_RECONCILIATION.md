# PHASE 02A STEP 06D — Policy Inventory Reconciliation Report

**Date:** 2026-12-21  
**Repository:** `C:\adrab\sadie1`  
**Branch:** `recovery/phase1-phase2a-integration`  
**Verified Offline Against:**
- [backend/db/migrations/002_rls_security_policies.sql](file:///c:/adrab/sadie1/backend/db/migrations/002_rls_security_policies.sql), [003](file:///c:/adrab/sadie1/backend/db/migrations/003_raw_clinical_records.sql), [004](file:///c:/adrab/sadie1/backend/db/migrations/004_users_knowledge_copilot.sql), [005](file:///c:/adrab/sadie1/backend/db/migrations/005_research_ai_corpus.sql), [007](file:///c:/adrab/sadie1/backend/db/migrations/007_storage_and_atomic_transactions.sql)
- [backend/db/migrations/008_rls_security_hardening.sql](file:///c:/adrab/sadie1/backend/db/migrations/008_rls_security_hardening.sql)
- [backend/db/rollback/008_rls_security_hardening_rollback.sql](file:///c:/adrab/sadie1/backend/db/rollback/008_rls_security_hardening_rollback.sql)
- [reports/backups/staging_pre_008_snapshot.json](file:///c:/adrab/sadie1/reports/backups/staging_pre_008_snapshot.json)

**Safety Status:** Strictly offline static reconciliation and local unit testing. Migration `008` and rollback SQL were NOT executed; no connection was opened to staging or production.

---

## 1. Root Cause of Step 06B vs. Step 06C Count Discrepancy

- Step 06B ([PHASE_02A_STEP_06B_BACKUP_ROLLBACK_REVIEW.md](file:///c:/adrab/sadie1/reports/PHASE_02A_STEP_06B_BACKUP_ROLLBACK_REVIEW.md)) manually estimated `34` new policies and `29` replaced policies from an earlier remediation count before adding full hardening for `public.profiles` (`4` created, `2` replaced) and `audit_logs_select_authorized` (`1` created, `1` replaced).
- Step 06C ([PHASE_02A_STEP_06C_IMPLEMENTATION_REPORT.md](file:///c:/adrab/sadie1/reports/PHASE_02A_STEP_06C_IMPLEMENTATION_REPORT.md)) accurately counted **`37`** policies created/dropped by `008` and **`33`** replaced original policies (`+4` created for `profiles`, `+1` for `audit_logs_select_authorized`, reconciling against the actual `.sql` AST and staging snapshot).
- Notice also that `008_rls_security_hardening.sql` executes `38` `DROP POLICY IF EXISTS` statements total: **`33`** drop existing pre-`008` policies, and **`5`** are defensive self-idempotency drops (`profiles_insert_admin_only`, `profiles_delete_admin_only`, `case_members_select_authorized`, `case_members_manage_authorized`, `audit_logs_select_authorized`).

---

## 2. Exact Source & Pre-`008` Snapshot Inventory (`47` Total Policies)

Programmatic extraction of all `CREATE POLICY` statements across Migrations `002`–`007` matches `staging_pre_008_snapshot.json` (`47 === 47`, zero missing or extra policies):

| Migration File | Policies Defined | Replaced by `008` | Untouched by `008` |
| --- | :-: | :-: | :-: |
| [002_rls_security_policies.sql](file:///c:/adrab/sadie1/backend/db/migrations/002_rls_security_policies.sql) | `29` | **`23`** (`profiles` 2, `cases` 4, `case_findings` 4, `case_measurements` 4, `case_timeline_events` 4, `case_files` 3, `case_audit_logs` 2) | **`6`** (`knowledge_documents` 2, `rubric_criteria` 2, `copilot_conversations` 1, `copilot_messages` 1) |
| [003_raw_clinical_records.sql](file:///c:/adrab/sadie1/backend/db/migrations/003_raw_clinical_records.sql) | `7` | **`7`** (`raw_clinical_examinations` 2, `raw_patient_questionnaires` 2, `raw_radiological_observations` 3) | `0` |
| [004_users_knowledge_copilot.sql](file:///c:/adrab/sadie1/backend/db/migrations/004_users_knowledge_copilot.sql) | `2` | `0` | **`2`** (`rubric_versions` 2) |
| [005_research_ai_corpus.sql](file:///c:/adrab/sadie1/backend/db/migrations/005_research_ai_corpus.sql) | `6` | `0` | **`6`** (`research_documents` 2, `research_document_chunks` 2, `research_inquiry_logs` 2) |
| [007_storage_and_atomic_transactions.sql](file:///c:/adrab/sadie1/backend/db/migrations/007_storage_and_atomic_transactions.sql) | `3` | **`3`** (`file_upload_sessions` 3) | `0` |
| **Total Pre-`008` Snapshot** | **`47`** | **`33`** | **`14`** |

*(Check: `33 replaced + 14 untouched = 47` exact match with `staging_pre_008_snapshot.json`.)*

---

## 3. Per-Table Inventory: Migration `008` vs. Rollback SQL

| Table | `008` `CREATE POLICY` (`37`) | Rollback `DROP POLICY` (`37`) | Pre-`008` Replaced (`33`) | Rollback `CREATE POLICY` (`33`) |
| --- | :-: | :-: | :-: | :-: |
| `public.profiles` | `4` (`select_authenticated`, `update_self_or_admin`, `insert_admin_only`, `delete_admin_only`) | `4` | `2` (`profiles_select_authenticated`, `profiles_update_self_or_admin`) | `2` |
| `public.cases` | `4` (`cases_select_authorized`, `cases_insert_surgical_staff`, `cases_update_authorized`, `cases_delete_authorized`) | `4` | `4` (`cases_select_clinical_staff`, `cases_insert_surgical_staff`, `cases_update_authorized_staff`, `cases_delete_leadership_only`) | `4` |
| `public.case_members` | `2` (`case_members_select_authorized`, `case_members_manage_authorized`) | `2` | `0` *(new table; preserved on rollback)* | `0` |
| `public.case_findings` | `4` (`select_authorized`, `insert_authorized`, `update_authorized`, `delete_authorized`) | `4` | `4` (`select`, `insert`, `update`, `delete`) | `4` |
| `public.case_measurements` | `4` (`select_authorized`, `insert_authorized`, `update_authorized`, `delete_authorized`) | `4` | `4` (`select`, `insert`, `update`, `delete`) | `4` |
| `public.case_timeline_events` | `4` (`select_authorized`, `insert_authorized`, `update_authorized`, `delete_authorized`) | `4` | `4` (`select`, `insert`, `update`, `delete`) | `4` |
| `public.case_files` | `3` (`select_authorized`, `insert_authorized`, `delete_authorized`) | `3` | `3` (`select`, `insert`, `delete`) | `3` |
| `public.case_audit_logs` | `2` (`audit_logs_select_authorized`, `audit_logs_insert_append_only`) | `2` | `2` (`audit_logs_select_leadership`, `audit_logs_insert_append_only`) | `2` |
| `public.raw_clinical_examinations` | `2` (`raw_exams_select_authorized`, `raw_exams_insert_authorized`) | `2` | `2` (`raw_exams_select`, `raw_exams_insert`) | `2` |
| `public.raw_patient_questionnaires` | `2` (`raw_quest_select_authorized`, `raw_quest_insert_authorized`) | `2` | `2` (`raw_quest_select`, `raw_quest_insert`) | `2` |
| `public.raw_radiological_observations` | `3` (`raw_rad_select_authorized`, `raw_rad_insert_authorized`, `raw_rad_verify_authorized`) | `3` | `3` (`raw_rad_select`, `raw_rad_insert`, `raw_rad_verify_authorized`) | `3` |
| `public.file_upload_sessions` | `3` (`upload_sessions_select_authorized`, `upload_sessions_insert_authorized`, `upload_sessions_update_authorized`) | `3` | `3` (`upload_sessions_authenticated_select`, `..._insert`, `..._update`) | `3` |
| **Total Affected** | **`37`** | **`37`** | **`33`** | **`33`** |

- **Exact Policy Definition, Command & Role Check:** Programmatic normalization across all `33` recreated policies in [008_rls_security_hardening_rollback.sql](file:///c:/adrab/sadie1/backend/db/rollback/008_rls_security_hardening_rollback.sql) against `002`, `003`, `007`, and `staging_pre_008_snapshot.json` confirmed **`0` SQL definition differences, `0` command differences (`SELECT`/`INSERT`/`UPDATE`/`DELETE`), and `0` role differences (`{authenticated}`)**.
- **Rollback SQL Modifications Needed:** None — [008_rls_security_hardening_rollback.sql](file:///c:/adrab/sadie1/backend/db/rollback/008_rls_security_hardening_rollback.sql) already matched 100%.

---

## 4. Automated Test Updates & Observed Results

Updated [backend/tests/migration-runner-and-rollback.test.ts](file:///c:/adrab/sadie1/backend/tests/migration-runner-and-rollback.test.ts) to enforce `assert.deepStrictEqual` across the full `47`-policy pre-`008` snapshot/SQL set, the `37` `008` creates vs. rollback drops, the `33` replaced pre-`008` policies vs. rollback recreates (plus word-for-word SQL definition, command, and role equality), and `14` untouched policies.

- `.\node_modules\.bin\tsx.cmd --test backend/tests/migration-runner-and-rollback.test.ts backend/tests/migrations.test.ts`: **12 passed, 0 failed, 0 skipped** (`TEST_EXIT=0`).
- `.\node_modules\.bin\oxlint.cmd backend/tests/migration-runner-and-rollback.test.ts backend/scripts/apply-migration-008.ts`: **0 errors, 0 warnings** (`LINT_EXIT=0`).

---

## Conclusion

- **Migration policy count:** `37`
- **Original policy count:** `33` replaced by Migration `008` (`47` total pre-`008` policies in staging = `33` replaced + `14` untouched)
- **Rollback inventory:** `MATCH`
- **Tests:** `PASS`

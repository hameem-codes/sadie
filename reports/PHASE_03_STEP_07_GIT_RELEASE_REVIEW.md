# SADI (ADRAB) — Phase 03 Step 07: Git Release Review (Pre-Commit Gate)

**Date:** 2026-12-28  
**Repository:** `C:\adrab\sadie1`  
**Current Branch:** `recovery/phase1-phase2a-integration` (branched at `b9255b0`, aligned with `main` / `origin/main`)  
**Release State:** **READY FOR EXPLICIT COMMIT & PUSH APPROVAL** (zero commits, pushes, merges, resets, cleans, or file discards executed)

---

## 1. Branch & Working Tree Inventory

- **HEAD / Base:** `b9255b0` (`Clarify surgeon review questions for overlapping rubric thresholds`)
- **Total working tree entries (`git status -uall --porcelain`):** `244` (`27` modified `M`, `217` untracked `??`)
  - **Included across the 5 proposed commits:** `242` files (`27` modified tracked files, `215` untracked files)
  - **Explicitly excluded untracked operational/log files (`2 ??`):** `reports/backups/staging_pre_008_snapshot.json`, `reports/supabase-live-test-output.txt`
  - **Already ignored by `.gitignore`:** `.env`, `reports/backups/*.dump`, `reports/backups/*.sha256`, `reports/backups/*.meta.json`, `node_modules/`, `.venv/`, `dist/`
  - **Duplicates across commits:** `0`
  - **Unmatched candidate files:** `0`

### Reconciled Five-Commit Count Table (Verified via `git status -uall --porcelain -- <pathspecs>`)

| Commit | Group | Modified (`M`) | Untracked (`??`) | Total |
| :--- | :--- | :---: | :---: | :---: |
| Commit 1 | Backend APIs, Services, DB Adapter, Migrations `001`–`009` & Runners | `0` | `73` | **`73`** |
| Commit 2 | Containerized Headless 3D Slicer Worker, Pipeline & Rubric/Delphi Data | `6` | `11` | **`17`** |
| Commit 3 | Frontend Authentication, Imaging Workspace, Security & Build Config | `19` | `6` | **`25`** |
| Commit 4 | Automated Backend, Security, Migration & Python Test Suites | `1` | `34` | **`35`** |
| Commit 5 | Documentation, Recovery Provenance, Security & Readiness Reports | `1` | `91` | **`92`** |
| **Total Candidate Commits** | **Commits 1–5 Union (Disjoint)** | **`27`** | **`215`** | **`242`** |
| Excluded Untracked Files | `reports/backups/staging_pre_008_snapshot.json`, `reports/supabase-live-test-output.txt` | `0` | `2` | **`2`** |
| **Full Working Tree** | **`git status -uall --porcelain`** | **`27`** | **`217`** | **`244`** |

> **Count Reconciliation Note (`241` vs `242` / `91` vs `92`):** The initial pre-report pathspec check ran **before** `reports/PHASE_03_STEP_07_GIT_RELEASE_REVIEW.md` was written and therefore counted `91` files in Commit 5 (`241` candidate files total). Adding `reports/PHASE_03_STEP_07_GIT_RELEASE_REVIEW.md` (which matches `reports/PHASE_*.md` in Commit 5) brings Commit 5 to **`92`** files and total candidate files to **`242`** (`73 + 17 + 25 + 35 + 92 = 242`, plus `2` excluded untracked files = `244`).

---

## 2. Security, Privacy & Exclusion Verification

| Check | Outcome | Evidence & Findings |
| :--- | :--- | :--- |
| **Secret & Key Scan** | **PASS** | Automated regex scan across all candidate files (`AIza*`, JWT `eyJhbGciOi*`, PEM `-----BEGIN *PRIVATE KEY-----`, DB URIs with non-template passwords, `sbp_*`, `sb_publishable_*`, `sb_secret_*`, `ghp_*`, `github_pat_*`) returned **zero real secrets**. Every match was inspected and confirmed to be synthetic test fixtures (`env.test.ts`, `error-handler.test.ts`, `frontend-auth.test.ts`, `llm-integration.test.ts`, `db-connection-diagnostic.test.ts`, `migration-009-runner.test.ts`, `postgres-tls.test.ts`) or redacted `[PASSWORD]` templates in Markdown docs. |
| **`.env` Exclusion** | **PASS** | Verified via `git check-ignore -v`: `.env` matched `.gitignore:28`. `.env` is excluded from every commit. |
| **`reports/backups/*` Exclusion** | **PASS** | Verified `.dump`, `.dump.sha256`, and `.meta.json` match `.gitignore:78-80`. Untracked `reports/backups/staging_pre_008_snapshot.json` is excluded from Commit 5 staging paths. |
| **`reports/supabase-live-test-output.txt` Exclusion** | **PASS** | Verified excluded from all 5 commit path lists. |
| **Patient Information (PHI)** | **PASS** | Zero real patient records present. Synthetic/seed records use fictional/pseudonymous IDs (`MRN-884129` / `CASE-SYN01`–`CASE-SYN06` / `CASE-SC01`–`CASE-SC12`). |
| **Generated / Temporary Artifacts** | **PASS** | Zero candidate files exceed `512 KB`; zero `.tmp`, `.log`, `.bak`, `.sqlite`, `.dump`, `.pem`, `.crt`, or `.zip` files appear in candidate paths (`dist/`, `node_modules/`, `.venv/` remain gitignored). |
| **Subsystem Completeness** | **PASS** | All required API handlers (`api/**`), backend services/migrations `001`–`009`/runners (`backend/**`), 3D Slicer worker & Python pipeline (`worker/**`, `scripts/slicer/**`, `src/*.py`), frontend UI/routing/SW/Vercel config (`src/**`, `public/sw.js`, `vercel.json`), backend & Python tests (`backend/tests/**`, `tests/**`), and phase reports are accounted for. |

---

## 3. Final Pre-Commit Verification Results

Executed cleanly in `C:\adrab\sadie1` before preparing this review (nothing modified in code after verification):

| Check | Result | Exact Summary |
| :--- | :--- | :--- |
| `npm run test:backend` | **PASS** | `199` tests: `195` passed, `0` failed, `4` skipped (`LIVE_GEMINI_TESTS`, `LIVE_RLS_TESTS`, `LIVE_STAGING_TESTS`, `LIVE_CLOUD_STORAGE_TESTS` intentionally `false` offline) |
| `.\.venv\Scripts\python.exe -m unittest discover -s tests -v` | **PASS** | `Ran 102 tests in 1.468s` (`OK`, `0` failed, `0` skipped) |
| `.\node_modules\.bin\tsx.cmd backend/scripts/apply-migration-009.ts` (dry-run) | **PASS** | Exit `0`; SHA-256 `070697b6bb62ea6862ba2ff38d15ae12955a80916ced69ed817ea92d9d07aeec`, target `uwbxalyhjroizaenjzcn`, strict TLS verified |
| `npm run lint` | **PASS** | Exit `0` (0 ESLint errors; React Compiler informational notes only) |
| `npm run build` | **PASS** | Exit `0` (`dist/assets/index-be35wWvy.js` built in `3.78s`) |

---

## 4. Exact Five Proposed Commits

### Commit 1 (`73` files) — Backend API Routes, Services, DB Adapter, Migrations `001`–`009` & Runners
- **Purpose:** Restore and harden the complete Phase 1 / Phase 2A / Phase 03 backend runtime: Vercel serverless `api/` endpoints, core services (cases, clinical records, copilot, research AI, Gemini LLM provider, signed/TUS storage, users, imaging jobs), PostgreSQL/SQLite persistence adapters, strict TLS config, migrations `001`–`009`, Migration `008` rollback SQL, and controlled staging migration scripts (`apply-migration-008.ts`, `apply-migration-009.ts`, `check-db-connection.ts`).
- **File List (`73` untracked `??`):**
  - `api/cases/[id].ts`
  - `api/cases/[id]/analyze.ts`
  - `api/cases/[id]/clinical/examinations.ts`
  - `api/cases/[id]/clinical/questionnaires.ts`
  - `api/cases/[id]/clinical/radiology/[obsId]/verify.ts`
  - `api/cases/[id]/clinical/radiology/index.ts`
  - `api/cases/[id]/duplicate.ts`
  - `api/cases/[id]/files/[fileId]/download.ts`
  - `api/cases/[id]/files/[fileId]/index.ts`
  - `api/cases/[id]/files/[fileId]/sign.ts`
  - `api/cases/[id]/files/confirm.ts`
  - `api/cases/[id]/files/index.ts`
  - `api/cases/[id]/files/upload-url.ts`
  - `api/cases/[id]/imaging/jobs/[jobId]/complete.ts`
  - `api/cases/[id]/imaging/jobs/[jobId]/fail.ts`
  - `api/cases/[id]/imaging/jobs/[jobId]/index.ts`
  - `api/cases/[id]/imaging/jobs/[jobId]/retry.ts`
  - `api/cases/[id]/imaging/jobs/index.ts`
  - `api/cases/index.ts`
  - `api/copilot/conversations/[id]/index.ts`
  - `api/copilot/conversations/[id]/messages.ts`
  - `api/copilot/conversations/index.ts`
  - `api/health.ts`
  - `api/imaging/worker/claim.ts`
  - `api/knowledge/documents.ts`
  - `api/research/health.ts`
  - `api/research/query.ts`
  - `api/research/sources.ts`
  - `api/rubrics/criteria.ts`
  - `api/rubrics/versions.ts`
  - `api/users/[id].ts`
  - `api/users/index.ts`
  - `backend/README.md`
  - `backend/config/env.ts`
  - `backend/config/postgres-tls.ts`
  - `backend/data/seed-cases.json`
  - `backend/data/seed-reference.json`
  - `backend/data/seed-research-corpus.json`
  - `backend/db/cases-db.ts`
  - `backend/db/client.ts`
  - `backend/db/index.ts`
  - `backend/db/migrations/001_initial_schema.sql`
  - `backend/db/migrations/002_rls_security_policies.sql`
  - `backend/db/migrations/003_raw_clinical_records.sql`
  - `backend/db/migrations/004_users_knowledge_copilot.sql`
  - `backend/db/migrations/005_research_ai_corpus.sql`
  - `backend/db/migrations/006_schema_parity_and_operational_sync.sql`
  - `backend/db/migrations/007_storage_and_atomic_transactions.sql`
  - `backend/db/migrations/008_rls_security_hardening.sql`
  - `backend/db/migrations/009_imaging_jobs.sql`
  - `backend/db/postgres-adapter.ts`
  - `backend/db/rollback/008_rls_security_hardening_rollback.sql`
  - `backend/db/seed-clinical-papers-review.ts`
  - `backend/db/seed-research-corpus.ts`
  - `backend/dev-server.ts`
  - `backend/middleware/auth.ts`
  - `backend/middleware/error-handler.ts`
  - `backend/scripts/apply-migration-008.ts`
  - `backend/scripts/apply-migration-009.ts`
  - `backend/scripts/check-db-connection.ts`
  - `backend/services/cases-service.ts`
  - `backend/services/clinical-records-service.ts`
  - `backend/services/copilot-service.ts`
  - `backend/services/imaging-jobs-service.ts`
  - `backend/services/knowledge-rubric-service.ts`
  - `backend/services/llm-provider.ts`
  - `backend/services/research-ai-service.ts`
  - `backend/services/storage-service.ts`
  - `backend/services/users-service.ts`
  - `backend/types/api.ts`
  - `backend/types/clinical-records.ts`
  - `backend/types/database.ts`
  - `backend/types/research-ai.ts`

---

### Commit 2 (`17` files) — Containerized Headless 3D Slicer Worker, Imaging Pipeline & Rubric/Delphi Data
- **Purpose:** Add the headless 3D Slicer `5.12.4` Docker worker (`worker/`), `.dockerignore`, surface-mirror distance and CT inspection scripts, Python imaging pipeline adapter, surgical complexity evaluator updates, Python dependency alignment, and Delphi Round 1 survey/rubric reference data.
- **File List (`11` untracked `??`, `6` modified `M`):**
  - `?? .dockerignore`
  - `?? data/surveys/delphi_round_1_audit.md`
  - `?? data/surveys/delphi_round_1_items.json`
  - `?? data/surveys/delphi_round_1_review_log.csv`
  - `?? data/surveys/phase_11_methodology_reference_log.csv`
  - `?? data/surveys/surgeon_eligibility_criteria.md`
  - `?? scripts/slicer/surface_mirror_distance.py`
  - `?? src/slicer_scripts/adrab_surface_mirror_distance.py`
  - `?? worker/Dockerfile`
  - `?? worker/entrypoint.sh`
  - `?? worker/run_scan_job.py`
  - `M data/surgical_complexity_rubric_v1.csv`
  - `M requirements.txt`
  - `M scripts/slicer/export_bone_surface.py`
  - `M scripts/slicer/inspect_ct_volume.py`
  - `M src/imaging_pipeline_adapter.py`
  - `M src/surgical_complexity_evaluator.py`

---

### Commit 3 (`25` files) — Frontend Authentication, Imaging/Case Integration, Security & Build Config
- **Purpose:** Integrate Supabase Auth (`AuthContext`, `Login`, `ProtectedRoute`), asynchronous 3D imaging job workflow + binary STL mesh viewer (`CaseWorkspace`, `ImagingViewer`, `BinaryStlCanvas`, `ClinicalRecordsPanel`), updated API client and types, service worker security hardening (`public/sw.js` preventing API/auth/signed-URL caching), Vercel/Vite build config, cleaned `.env.example`, and `.gitignore` backup protections.
- **File List (`6` untracked `??`, `19` modified `M`):**
  - `?? src/components/auth/ProtectedRoute.tsx`
  - `?? src/components/workspace/BinaryStlCanvas.tsx`
  - `?? src/components/workspace/ClinicalRecordsPanel.tsx`
  - `?? src/context/AuthContext.tsx`
  - `?? src/lib/supabase.ts`
  - `?? src/pages/Login.tsx`
  - `M .env.example`
  - `M .gitignore`
  - `M package.json`
  - `M package-lock.json`
  - `M public/sw.js`
  - `M src/App.tsx`
  - `M src/components/cases/RunAnalysisModal.tsx`
  - `M src/components/copilot/ContextSourcesPanel.tsx`
  - `M src/components/layout/AppLayout.tsx`
  - `M src/components/ui/ClinicalMessageView.tsx`
  - `M src/components/workspace/ImagingViewer.tsx`
  - `M src/pages/Cases.tsx`
  - `M src/pages/CaseWorkspace.tsx`
  - `M src/pages/Copilot.tsx`
  - `M src/pages/Home.tsx`
  - `M src/services/api.ts`
  - `M src/types/index.ts`
  - `M vercel.json`
  - `M vite.config.ts`

---

### Commit 4 (`35` files) — Backend, Security, Migration & Python Test Suites
- **Purpose:** Add the complete automated verification suite covering API contracts, auth/case isolation, clinical records, RLS hardening & rollback verification, Migration `009` runner checks, CORS & Service Worker security, TLS diagnostics, storage & imaging job lifecycle, Slicer surface-mirror distance, Delphi survey validation, and surgical complexity evaluator tests.
- **File List (`34` untracked `??`, `1` modified `M`):**
  - `?? backend/tests/api-contracts.test.ts`
  - `?? backend/tests/auth.test.ts`
  - `?? backend/tests/cases-auth.test.ts`
  - `?? backend/tests/cases-crud.test.ts`
  - `?? backend/tests/clinical-records.test.ts`
  - `?? backend/tests/db-connection-diagnostic.test.ts`
  - `?? backend/tests/dev-server.test.ts`
  - `?? backend/tests/env.test.ts`
  - `?? backend/tests/error-handler.test.ts`
  - `?? backend/tests/frontend-auth.test.ts`
  - `?? backend/tests/frontend-case-files.test.ts`
  - `?? backend/tests/frontend-case-management.test.ts`
  - `?? backend/tests/frontend-clinical-records.test.ts`
  - `?? backend/tests/frontend-contract.test.ts`
  - `?? backend/tests/frontend-copilot-routing.test.ts`
  - `?? backend/tests/guardrails.test.ts`
  - `?? backend/tests/health.test.ts`
  - `?? backend/tests/imaging-jobs-integration.test.ts`
  - `?? backend/tests/llm-integration.test.ts`
  - `?? backend/tests/migration-009-runner.test.ts`
  - `?? backend/tests/migration-runner-and-rollback.test.ts`
  - `?? backend/tests/migrations.test.ts`
  - `?? backend/tests/postgres-adapter.test.ts`
  - `?? backend/tests/postgres-tls.test.ts`
  - `?? backend/tests/research-ai.test.ts`
  - `?? backend/tests/rls-security.test.ts`
  - `?? backend/tests/scanner-foundation.test.ts`
  - `?? backend/tests/service-worker-security.test.ts`
  - `?? backend/tests/staging-live-integration.test.ts`
  - `?? backend/tests/storage.test.ts`
  - `?? backend/tests/storage-api.test.ts`
  - `?? backend/tests/storage-cloud-integration.test.ts`
  - `?? tests/test_delphi_round_1_survey.py`
  - `?? tests/test_surface_mirror_distance.py`
  - `M tests/test_surgical_complexity_evaluator.py`

---

### Commit 5 (`92` files) — Documentation, Recovery Provenance, Security Audits & Deployment Readiness Reports
- **Purpose:** Update `README.md` and preserve the complete audit trail across recovery integration, Phase 02A security/TLS/backup/migration reports, Phase 03 scanner/worker/deployment readiness reports, Delphi/methodology records, and this release review — explicitly **excluding** `reports/backups/*` and `reports/supabase-live-test-output.txt`.
- **File List (`91` untracked `??`, `1` modified `M`):**
  - `M README.md`
  - `?? reports/PHASE_02A_SECURITY_REMEDIATION_PLAN.md`
  - `?? reports/PHASE_02A_STEP_01_IMPLEMENTATION_REPORT.md`
  - `?? reports/PHASE_02A_STEP_01_RLS_FIX_REPORT.md`
  - `?? reports/PHASE_02A_STEP_02_IMPLEMENTATION_REPORT.md`
  - `?? reports/PHASE_02A_STEP_03_DATABASE_CONNECTION_REPORT.md`
  - `?? reports/PHASE_02A_STEP_04_MIGRATION_REVIEW.md`
  - `?? reports/PHASE_02A_STEP_05_IMPLEMENTATION_REPORT.md`
  - `?? reports/PHASE_02A_STEP_06_DEPLOYMENT_REPORT.md`
  - `?? reports/PHASE_02A_STEP_06B_BACKUP_ROLLBACK_REVIEW.md`
  - `?? reports/PHASE_02A_STEP_06C_IMPLEMENTATION_REPORT.md`
  - `?? reports/PHASE_02A_STEP_06D_POLICY_RECONCILIATION.md`
  - `?? reports/PHASE_02A_STEP_06E_BACKUP_REPORT.md`
  - `?? reports/PHASE_02A_STEP_06F_TLS_REPORT.md`
  - `?? reports/PHASE_02A_STEP_06I_BACKUP_PROCEDURE.md`
  - `?? reports/PHASE_02A_STEP_06J_BACKUP_EXECUTION_REPORT.md`
  - `?? reports/PHASE_02A_STEP_06K_RESTORE_VERIFICATION_REPORT.md`
  - `?? reports/PHASE_02A_STEP_06L_FINAL_DEPLOYMENT_READINESS.md`
  - `?? reports/PHASE_02A_STEP_07A_MIGRATION_DEPLOYMENT_REPORT.md`
  - `?? reports/PHASE_03_STEP_01_SCANNER_AUDIT.md`
  - `?? reports/PHASE_03_STEP_02_WORKER_IMPLEMENTATION_REPORT.md`
  - `?? reports/PHASE_03_STEP_03_INTEGRATION_REPORT.md`
  - `?? reports/PHASE_03_STEP_04_CLOUD_DEPLOYMENT_PREPARATION.md`
  - `?? reports/PHASE_03_STEP_05_FINAL_STAGING_READINESS.md`
  - `?? reports/PHASE_03_STEP_06_DEPLOYMENT_BLOCKER_REMEDIATION.md`
  - `?? reports/PHASE_03_STEP_07_GIT_RELEASE_REVIEW.md`
  - `?? reports/adrab_backend_integration_report.md`
  - `?? reports/adrab_backend_production_readiness.md`
  - `?? reports/adrab_backend_verification_report.md`
  - `?? reports/adrab_browser_staging_smoke_test.md`
  - `?? reports/adrab_clinical_research_corpus_audit.md`
  - `?? reports/adrab_clinical_research_source_reconciliation.md`
  - `?? reports/adrab_ct_dataset_acquisition_protocol.md`
  - `?? reports/adrab_database_migration_parity.md`
  - `?? reports/adrab_decision_review_sheet.md`
  - `?? reports/adrab_delphi_invitation_draft.md`
  - `?? reports/adrab_delphi_study_protocol_draft.md`
  - `?? reports/adrab_development_environment_setup.md`
  - `?? reports/adrab_frontend_api_integration_guide.md`
  - `?? reports/adrab_frontend_backend_contract_matrix.md`
  - `?? reports/adrab_frontend_integration_handoff.md`
  - `?? reports/adrab_frontend_phase_1_acceptance.md`
  - `?? reports/adrab_frontend_phase_1_integration.md`
  - `?? reports/adrab_frontend_phase_2_integration.md`
  - `?? reports/adrab_frontend_phase_3_integration.md`
  - `?? reports/adrab_frontend_phase_4_integration.md`
  - `?? reports/adrab_governance_correction_report.md`
  - `?? reports/adrab_integrated_phase_tracker.md`
  - `?? reports/adrab_integrated_progress_tracker.xlsx`
  - `?? reports/adrab_integrated_project_audit.md`
  - `?? reports/adrab_large_file_upload_api_contract.md`
  - `?? reports/adrab_live_gemini_verification.md`
  - `?? reports/adrab_master_project_prd.md`
  - `?? reports/adrab_migration_execution_checklist.md`
  - `?? reports/adrab_persistent_storage_implementation.md`
  - `?? reports/adrab_phase_2a_llm_integration.md`
  - `?? reports/adrab_phase_5_authentication_readiness.md`
  - `?? reports/adrab_phase_acceptance_log.md`
  - `?? reports/adrab_phase_one_final_acceptance.md`
  - `?? reports/adrab_phase_two_engineering_blueprint.md`
  - `?? reports/adrab_postgres_adapter_implementation.md`
  - `?? reports/adrab_postgres_schema_reconciliation.md`
  - `?? reports/adrab_production_readiness.md`
  - `?? reports/adrab_project_lead_verification_audit.md`
  - `?? reports/adrab_project_recovery_report.md`
  - `?? reports/adrab_recovered_project_verification.md`
  - `?? reports/adrab_recovery_integration_execution.md`
  - `?? reports/adrab_recovery_integration_plan.md`
  - `?? reports/adrab_risk_and_issue_register.md`
  - `?? reports/adrab_solo_execution_model.md`
  - `?? reports/adrab_solo_project_transition_report.md`
  - `?? reports/adrab_staging_clinical_papers_import.md`
  - `?? reports/adrab_staging_connection_preflight.md`
  - `?? reports/adrab_staging_e2e_demo.md`
  - `?? reports/adrab_staging_live_integration.md`
  - `?? reports/adrab_staging_migration_execution.md`
  - `?? reports/adrab_staging_research_corpus.md`
  - `?? reports/adrab_supabase_integration_fixes.md`
  - `?? reports/adrab_supabase_staging_setup.md`
  - `?? reports/adrab_two_workstream_decision_log.md`
  - `?? reports/archive/adrab_person_a_execution_checklist.md`
  - `?? reports/archive/adrab_person_a_next_assignments.md`
  - `?? reports/archive/adrab_person_b_execution_checklist.md`
  - `?? reports/archive/adrab_person_b_next_assignments.md`
  - `?? reports/archive/adrab_project_lead_next_stage_report.md`
  - `?? reports/archive/adrab_week_02_execution_kickoff.md`
  - `?? reports/archive/adrab_workstream_acknowledgement_register.md`
  - `?? reports/phase_10_scoring_logic_validation.md`
  - `?? reports/phase_11_delphi_methodology_evidence_audit.md`
  - `?? reports/phase_11_final_decision_brief.md`
  - `?? reports/phase_11_project_lead_decisions.md`
  - `?? reports/phase_11_protocol_decision_review.md`

---

## 5. Exact Staging & Commit Commands (Pending Explicit User Approval)

Verified against `git status -uall --porcelain -- <pathspecs>` (`73 + 17 + 25 + 35 + 92 = 242`, `0` overlaps, `0` excluded files matched):

```powershell
# Commit 1 (73 files)
git add -- api/ backend/config/ backend/data/ backend/db/ backend/dev-server.ts backend/middleware/ backend/scripts/ backend/services/ backend/types/ backend/README.md
git commit -m "feat(backend): restore Phase 1/2A APIs, services, migrations 001-009, and hardened runners"

# Commit 2 (17 files)
git add -- worker/ .dockerignore requirements.txt scripts/slicer/ src/imaging_pipeline_adapter.py src/slicer_scripts/ src/surgical_complexity_evaluator.py data/surgical_complexity_rubric_v1.csv data/surveys/
git commit -m "feat(worker): add headless 3D Slicer 5.12.4 Docker worker, mirror-distance pipeline, and Delphi rubric data"

# Commit 3 (25 files)
git add -- src/App.tsx src/pages/ src/components/ src/context/ src/lib/ src/services/ src/types/ public/sw.js vercel.json vite.config.ts package.json package-lock.json .env.example .gitignore
git commit -m "feat(frontend): integrate Supabase auth, 3D imaging workspace, SW/CORS hardening, and build config"

# Commit 4 (35 files)
git add -- backend/tests/ tests/
git commit -m "test: add backend, RLS security, migration 009 runner, imaging workflow, and Python test suites"

# Commit 5 (92 files — explicitly excludes reports/backups/* and reports/supabase-live-test-output.txt)
git add -- README.md 'reports/PHASE_*.md' 'reports/adrab_*.md' 'reports/phase_10_*.md' 'reports/phase_11_*.md' reports/adrab_integrated_progress_tracker.xlsx reports/archive/
git commit -m "docs: add Phase 02A/03 recovery, security remediation, and staging readiness reports"

# Verify only excluded untracked files remain before pushing
git status --short
git push -u origin recovery/phase1-phase2a-integration
```

**Awaiting explicit user approval before running any `git add`, `git commit`, or `git push`.**

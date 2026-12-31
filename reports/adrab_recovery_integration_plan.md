# ADRAB / SADIE — Recovery Integration & Reconciliation Plan

**Prepared:** 2026-12-18  
**Recovered Project (Source):** `C:\adrab\SADIE_TRANSFER\sadie1`  
**Newer Project (Baseline):** `C:\adrab\sadie1`  
**Scope:** Backup, audit, file-by-file comparison, conflict analysis, environment variable inventory, and integration plan only. No source files, migrations, dependencies, or `.env` files were modified or created.

---

## 1. Backup Verification

Verified backup copies were created under `C:\adrab\recovery_backups\` excluding regenerable `node_modules`, `dist`, `.pytest_cache`, and `__pycache__`, while preserving `.git`, tracked/modified/deleted files, untracked files, reports, and database migrations:

| Repository | Backup Path | Non-`.git` Files (Src / Dst) | `.git` Files (Src / Dst) | Backup `HEAD` | `git status --porcelain` Lines | `git fsck --no-dangling` |
|---|---|---:|---:|---|---:|---|
| Recovered (`C:\adrab\SADIE_TRANSFER\sadie1`) | `C:\adrab\recovery_backups\SADIE_TRANSFER_sadie1` | `464 / 464` | `148 / 148` | `46d28a0fb4ffde18e2189572f6c9245924f5a724` | `83` | Clean (no errors) |
| Newer (`C:\adrab\sadie1`) | `C:\adrab\recovery_backups\sadie1` | `188 / 188` | `29 / 29` | `b9255b044d4c28cce284e55658022d93718b17cb` | `2` | Clean (no errors) |

Both original repositories remain untouched.

---

## 2. Repository Versions & Commit Histories

### A. Recovered Project (`C:\adrab\SADIE_TRANSFER\sadie1`)
- **Remote:** `origin` → `https://github.com/sadiyasyed28/sadie1.git`
- **Branches:** `* main`, `workstream/clinical-rubric`, `workstream/postop-engine`, `remotes/origin/main` — all at `46d28a0` (*"Merge pull request #1 from sadiyasyed28/main"*).
- **Commit count:** `13` commits (`46cb55c` through `46d28a0`).
- **Working tree state:** All Phase One and Phase 2A engineering work exists as uncommitted changes on top of `46d28a0`:
  - `20` modified tracked files
  - `1` deleted tracked file (`.env.example`)
  - `296` untracked files (`62` directory/file entries in `git status --porcelain` across `api/`, `backend/`, `data/surveys/`, `reports/`, `src/components/auth/`, `src/components/workspace/ClinicalRecordsPanel.tsx`, `src/context/`, `src/lib/`, `src/pages/Login.tsx`, `tests/test_delphi_round_1_survey.py`)

### B. Newer Project (`C:\adrab\sadie1`)
- **Remote:** `origin` → `https://github.com/sadiyasyed28/sadie1.git`
- **Branches:** `* main` → `b9255b0` (*"Clarify surgeon review questions for overlapping rubric thresholds"*); remote branches also include `feature/backend-foundation` (`14e54c6`), `feature/backend-foundation-and-safe-copilot` (`9589f60`), `feature/backend-integration-foundation` (`6decc64`), and `feature/immediate-postop-assessment-capture` (`892c288`).
- **Commit count:** `65` commits across fetched `origin` refs (`31` commits on `main` ahead of `46d28a0`, touching `18` files: `README.md` + `17` new documentation/rubric/schema files).
- **Working tree state:** Clean except for the two read-only investigation reports generated during recovery (`reports/adrab_project_recovery_report.md` and `reports/adrab_recovered_project_verification.md`).

---

## 3. Recovered Phase One & Phase 2A Components

All required Phase One and Phase 2A artifacts were verified present in `C:\adrab\SADIE_TRANSFER\sadie1`:

- **Phase One Backend & API:**
  - `backend/dev-server.ts`, `backend/README.md`
  - `api/` (`26` Vercel handler files: `health.ts`, `cases/*`, `copilot/conversations/*`, `knowledge/documents.ts`, `research/*`, `rubrics/*`, `users/*`)
  - **Persistence & Postgres Adapter:** `backend/db/cases-db.ts`, `backend/db/client.ts`, `backend/db/index.ts`, `backend/db/postgres-adapter.ts`, `backend/db/seed-clinical-papers-review.ts`, `backend/db/seed-research-corpus.ts`, `backend/data/seed-{cases,reference,research-corpus}.json`
  - **Migrations (`backend/db/migrations/`):** all `7` SQL files (`001_initial_schema.sql` through `007_storage_and_atomic_transactions.sql`)
  - **Middleware & Types:** `backend/middleware/{auth.ts,error-handler.ts}`, `backend/types/{api.ts,clinical-records.ts,database.ts,research-ai.ts}`
  - **Services:** `cases-service.ts`, `clinical-records-service.ts`, `knowledge-rubric-service.ts`, `storage-service.ts`, `users-service.ts`
  - **Frontend Integration:** `src/context/AuthContext.tsx`, `src/lib/supabase.ts`, `src/components/auth/ProtectedRoute.tsx`, `src/pages/Login.tsx`, `src/components/workspace/ClinicalRecordsPanel.tsx`, plus updates to `src/App.tsx`, `src/services/api.ts`, `src/types/index.ts`, `src/pages/{Cases,CaseWorkspace,Copilot,Home}.tsx`, `src/components/cases/RunAnalysisModal.tsx`, `src/components/copilot/ContextSourcesPanel.tsx`, `src/components/layout/AppLayout.tsx`, `src/components/ui/ClinicalMessageView.tsx`, `vite.config.ts`, `vercel.json`, `.gitignore`, `package.json`, `package-lock.json`
  - **Delphi / Complexity Pipeline Updates:** `data/surveys/`, `data/surgical_complexity_rubric_v1.csv`, `src/surgical_complexity_evaluator.py`, `tests/test_surgical_complexity_evaluator.py`, `tests/test_delphi_round_1_survey.py`
  - **Backend Tests (`24` total `.test.ts` files in `backend/tests/`):** `api-contracts`, `auth`, `cases-auth`, `cases-crud`, `clinical-records`, `dev-server`, `env`, `error-handler`, `frontend-auth`, `frontend-case-files`, `frontend-case-management`, `frontend-clinical-records`, `frontend-contract`, `frontend-copilot-routing`, `guardrails`, `health`, `llm-integration`, `migrations`, `postgres-adapter`, `research-ai`, `staging-live-integration`, `storage-api`, `storage-cloud-integration`, `storage`.
- **Phase 2A Gemini Integration:**
  - `backend/config/env.ts` (`265` lines; strict server/client env separation)
  - `backend/services/llm-provider.ts` (`488` lines; `@google/genai` `^3.8.0`, `GeminiLlmProvider`, `gemini-3.8-flash` default, structured errors, retries/timeouts, citation validator)
  - `backend/services/copilot-service.ts` (`746` lines; deterministic intent routing, pre-LLM guardrails, case-isolation checks, `LlmProvider` integration)
  - `backend/services/research-ai-service.ts` (`445` lines; `approved_for_ai` + `verification_status === 'approved'` gating, `[Full-Text]` / `[Abstract-Only]` attribution, rate limiting)
  - `backend/tests/llm-integration.test.ts` (`461` lines; 14 tests including gated `LIVE_GEMINI_TESTS=true` smoke test)
  - `package.json` (`@google/genai: ^3.8.0`, `dev:api`, `test:backend`)
- **Reports:** `reports/adrab_phase_one_final_acceptance.md`, `reports/adrab_phase_2a_llm_integration.md`, plus `46` additional `adrab_*` and `phase_10_*`/`phase_11_*` reports (and `reports/archive/`).

---

## 4. Newer Files to Preserve (`C:\adrab\sadie1`)

All `20` files present only in `C:\adrab\sadie1` must be preserved intact:

1. **Surgeon Source Pack (`references/Books/`, `13` files):**
   - `references/Books/README_Surgeon_Source_Pack.md`
   - `references/Books/PDF_Files_Not_Included.md`
   - `references/Books/Book_and_Chapter_References.csv`
   - `references/Books/Research_Paper_Bibliography.csv`
   - `references/Books/01_Book_Evidence/{Fonseca_Chapter_12_Evidence_Audit.md,Fonseca_Chapter_12_Summary.md,Perry_Aftercare_Chapter_Summary.md,Perry_Aftercare_Chapter_Validation.md}`
   - `references/Books/02_Research_Papers/{Research_Batch_01_Summary.md,Research_Papers_For_Surgeon.md,Research_Search_Strategy.md,Research_Verification_Audit.md,Research_Verification_Log.md}`
2. **Immediate Post-Op Draft Rubric & Non-Scoring Schemas (`4` files):**
   - `references/Rubrics/Immediate_PostOp_Maxillofacial_Trauma_Rubric.md`
   - `schemas/immediate_postop_assessment_record.schema.json`
   - `schemas/immediate_postop_observation.schema.json`
   - `reports/immediate_postop_backend_integration_plan.md`
3. **Environment Template & Recovery Reports (`3` files):**
   - `.env.example` (deleted in recovered working tree; preserve and update to document all variables without secrets)
   - `reports/adrab_project_recovery_report.md`
   - `reports/adrab_recovered_project_verification.md` (plus this `reports/adrab_recovery_integration_plan.md`)

**Dependency check on the newer files:** None of the `17` `46d28a0..b9255b0` files import or modify `src/`, `backend/`, `api/`, or `package.json`. They are standalone markdown/CSV/JSON-schema artifacts linked only from `README.md`.

---

## 5. File-by-File Comparison & Shared-File Conflicts

Normalized byte-level and 3-way Git comparison (`46d28a0` common ancestor vs `C:\adrab\SADIE_TRANSFER\sadie1` vs `C:\adrab\sadie1`) across all files (excluding `.git/`, `node_modules/`, `.pytest_cache/`, `__pycache__/`):

| Category | Count | Details & Resolution |
|---|---:|---|
| Byte-identical shared files | `91` | Retain unchanged. |
| Line-ending-only diffs (`CRLF` vs `LF`) | `57` | Content is identical; normalize via Git `.gitattributes`/checkout rules rather than overwriting. |
| Present only in recovered | `296` | Copy/port all (`backend/`, `api/`, `data/surveys/`, `src/` auth & clinical-records modules, `reports/`, `tests/test_delphi_round_1_survey.py`). |
| Present only in newer (`C:\adrab\sadie1`) | `20` | Retain all (`references/Books/*`, `references/Rubrics/*`, `schemas/immediate_postop_*.schema.json`, `reports/immediate_postop_backend_integration_plan.md`, `.env.example`, recovery reports). |
| Changed **only** in recovered vs `46d28a0` | `19` | Port from recovered (no edits in newer): `.gitignore`, `package.json`, `package-lock.json`, `vercel.json`, `vite.config.ts`, `data/surgical_complexity_rubric_v1.csv`, `src/App.tsx`, `src/surgical_complexity_evaluator.py`, `tests/test_surgical_complexity_evaluator.py`, `src/components/cases/RunAnalysisModal.tsx`, `src/components/copilot/ContextSourcesPanel.tsx`, `src/components/layout/AppLayout.tsx`, `src/components/ui/ClinicalMessageView.tsx`, `src/pages/{Cases,CaseWorkspace,Copilot,Home}.tsx`, `src/services/api.ts`, `src/types/index.ts`. |
| Changed **in both** (3-way conflict) | `1` | **`README.md` only** — Non-overlapping edits: newer added *"Immediate Post-Operative Trauma Rubric (Surgeon Review Pending)"* + updated repo tree; recovered appended Section *"3. Full-Stack Web Application & API Development"*. **Merge both sections.** |
| Deleted in recovered, kept in newer | `1` | **`.env.example`** — Retain from newer and expand with placeholder-only keys from `backend/config/env.ts` (never secrets). |

---

## 6. Integration Risks

1. **API Contract Naming Divergence (Low immediate runtime risk, high future confusion risk):**
   - `reports/immediate_postop_backend_integration_plan.md` proposes `/api/v1/*` endpoints (e.g., `/api/v1/rubrics/immediate-postop`, `/api/v1/cases/{case_id}/postop-observations`), explicitly noting they are *"proposed contracts, not claims that these routes already exist"*.
   - The implemented Phase One backend and `src/services/api.ts` use `/api/health`, `/api/cases/*`, `/api/cases/:id/clinical/*`, `/api/copilot/*`, `/api/research/*`, `/api/rubrics/*`, `/api/users/*`, with `vite.config.ts` proxying `/api` and `vercel.json` rewriting `/((?!api/).*)`.
   - **Mitigation:** Keep all implemented `/api/*` routes intact; do not mix `/api/v1/*` into `src/services/api.ts` during recovery.
2. **Database Migration & Schema Boundary:**
   - `backend/db/migrations/003_raw_clinical_records.sql` defines `raw_clinical_examinations`, `raw_patient_questionnaires`, and `raw_radiological_observations`. The newer `schemas/immediate_postop_*.schema.json` define a separate draft non-scoring immediate post-op capture contract pending surgeon sign-off.
   - **Mitigation:** Preserve `backend/db/migrations/001`–`007` verbatim without altering them. Defer any immediate post-op table/endpoint additions to a separate post-recovery milestone after surgeon approval.
3. **Unmerged `origin/feature/*` PR Branches:**
   - `origin/feature/backend-foundation` (`14e54c6`) and `origin/feature/backend-foundation-and-safe-copilot` (`9589f60`) are earlier partial scaffolding branches (e.g., `supabase/migrations/202611240001_initial_backend.sql`, `api/v1/health.ts`, `api/copilot.js` 503 stub) that are superseded by the recovered Phase 1 + Phase 2A implementation. Merging those PRs would conflict destructively with the recovered codebase.
4. **Routing & Build Config Sensitivity:**
   - `vercel.json` (`"/((?!api/).*)"`) and `vite.config.ts` (`/api` proxy to `http://localhost:3000`) are essential for both local `dev:api` + `dev` and Vercel deployment; losing them breaks all frontend-to-backend requests.
5. **Missing `.env` and `node_modules`:**
   - Neither directory currently has `node_modules` or `.env`. Tests cannot execute until `npm install` is run, and live Gemini / Supabase tests remain skipped/blocked until `.env` is reconstructed.
6. **CRLF vs LF Churn:**
   - `57` shared files differ only in line endings; ensure integration does not introduce noisy line-ending-only diffs across unrelated files.

---

## 7. Recommended Canonical Directory

**Recommended Canonical Directory:** **`C:\adrab\sadie1`**

**Rationale:**
- `C:\adrab\sadie1` already holds the complete, up-to-date `65`-commit Git history (`origin/main` at `b9255b0`), clean `origin` remote tracking, and all `17` newer surgeon source pack / immediate post-op rubric files (`46d28a0..b9255b0`).
- `C:\adrab\SADIE_TRANSFER\sadie1` stops at commit `46d28a0` with `296` untracked files and `20` unstaged edits. Overlaying those verified Phase One + Phase 2A files onto a dedicated integration branch in `C:\adrab\sadie1` preserves full Git provenance (`46cb55c` → `b9255b0`) and both workstreams cleanly without losing any commit history.
- Keep `C:\adrab\SADIE_TRANSFER\sadie1` and `C:\adrab\recovery_backups\` untouched until integration and all offline + live verification suites pass.

---

## 8. Exact Integration Sequence (For Approval & Execution Later)

> **Note:** Not executed in this task. Execute only after explicit user go-ahead.

1. **Create an integration branch in `C:\adrab\sadie1`** from `main` (`b9255b0`), e.g. `git checkout -b recovery/phase1-phase2a-integration`, keeping `main` clean as a fallback.
2. **Copy recovered-only directories & files** (`296` files) from `C:\adrab\SADIE_TRANSFER\sadie1` into `C:\adrab\sadie1`: `api/`, `backend/` (including `backend/db/migrations/001`–`007` verbatim), `data/surveys/`, `src/components/auth/`, `src/components/workspace/ClinicalRecordsPanel.tsx`, `src/context/`, `src/lib/`, `src/pages/Login.tsx`, `tests/test_delphi_round_1_survey.py`, and all `reports/adrab_*` / `reports/phase_10_*` / `reports/phase_11_*` / `reports/archive/` files.
3. **Copy the `19` recovered-only modified shared files** from `C:\adrab\SADIE_TRANSFER\sadie1` into `C:\adrab\sadie1`: `.gitignore`, `package.json`, `package-lock.json`, `vercel.json`, `vite.config.ts`, `data/surgical_complexity_rubric_v1.csv`, `src/App.tsx`, `src/surgical_complexity_evaluator.py`, `tests/test_surgical_complexity_evaluator.py`, and the `10` frontend `.ts/.tsx` files.
4. **Manually merge `README.md`** to retain both the newer *"Immediate Post-Operative Trauma Rubric (Surgeon Review Pending)"* documentation + directory tree and the recovered *"3. Full-Stack Web Application & API Development"* section.
5. **Preserve all `17` newer `references/` and `schemas/` and `immediate_postop_backend_integration_plan.md` files** unchanged.
6. **Restore and update `.env.example`** (placeholder keys only, zero secrets) covering all variables listed in Section 9.
7. **Install dependencies (`npm install`)** in `C:\adrab\sadie1` and verify `git diff --stat` shows zero unintended deletions of newer files.
8. **Run offline regression suites** (Section 10) before reconstructing `.env` or running live Gemini verification.

---

## 9. Environment Reconstruction Requirements (No Secrets Printed, `.env` Not Created)

Derived from `backend/config/env.ts`, `backend/db/index.ts`, `backend/services/storage-service.ts`, `backend/services/llm-provider.ts`, `backend/tests/staging-live-integration.test.ts`, `backend/tests/storage-cloud-integration.test.ts`, `src/lib/supabase.ts`, `src/services/api.ts`, and `.env.example`:

### 9.1 Supabase Credentials
| Variable | Scope | Required When | Notes / Default |
|---|---|---|---|
| `SUPABASE_URL` | Server-only | Production / Supabase Auth & DB | Must be valid `http(s)` URL |
| `SUPABASE_ANON_KEY` | Server-only | Production / Supabase Auth | Minimum length 16; distinct from service key |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only (Secret) | Production / Postgres adapter / seed scripts | Never expose in `VITE_*` or client bundles |
| `SUPABASE_STORAGE_BUCKET` | Server-only | Supabase storage | Default: `case-files` |
| `SUPABASE_TUS_ENDPOINT` | Server-only | Optional resumable uploads | Derived from `SUPABASE_URL` if unset |

### 9.2 Gemini Credentials & LLM Config
| Variable | Scope | Required When | Notes / Default |
|---|---|---|---|
| `GEMINI_API_KEY` | Server-only (Secret) | Live Gemini inference | Absence triggers `503 LLM_PROVIDER_UNAVAILABLE` |
| `GEMINI_MODEL` | Server-only | Optional override | Default: `gemini-3.8-flash` |
| `GEMINI_TIMEOUT_MS` | Server-only | Optional override | Default: `30000` |
| `GEMINI_MAX_OUTPUT_TOKENS` | Server-only | Optional override | Default: `1024` |
| `GEMINI_MAX_RETRIES` | Server-only | Optional override | Default: `2` (clamped `0..5`) |

### 9.3 Database Connection
| Variable | Scope | Required When | Notes / Default |
|---|---|---|---|
| `DB_DRIVER` | Server-only | Selecting persistence driver | `sqlite` (default in dev) or `postgres` (required in production) |
| `DATABASE_URL` | Server-only (Secret) | Optional direct Postgres connection string | Blocked from `getClientSafeEnv()` |

### 9.4 Storage Configuration & Signing Secrets
| Variable | Scope | Required When | Notes / Default |
|---|---|---|---|
| `STORAGE_SIGNING_SECRET` | Server-only (Secret) | Local signed URL generation (`LocalStorageService`) | Never expose to browser |
| `STORAGE_PROVIDER` | Server-only | Storage backend selection | `local` or `supabase` |
| `STORAGE_PLAN_TIER` | Server-only | Size-limit enforcement | `free` (default, 50 MB) / `pro` / `team` / `enterprise` |
| `STORAGE_MAX_FILE_SIZE_BYTES` | Server-only | Optional byte override | Positive integer |
| `STORAGE_RESUMABLE_THRESHOLD_BYTES` | Server-only | Optional TUS threshold override | Positive integer |

### 9.5 Server, Development & Test Flags
| Variable | Scope | Default / Safe Value | Purpose |
|---|---|---|---|
| `NODE_ENV` | Server / Node | `development` | `development` \| `production` \| `test` |
| `PORT` | Server | `3000` | `backend/dev-server.ts` listening port |
| `APP_VERSION` | Server / Client-safe | `1.0.0` | Reported by health endpoint |
| `LIVE_GEMINI_TESTS` | Test flag | **`false`** | Must remain `false` outside explicit live Gemini verification |
| `LIVE_STAGING_TESTS` | Test flag | **`false`** | Gates `staging-live-integration.test.ts` |
| `LIVE_CLOUD_STORAGE_TESTS` | Test flag | **`false`** | Gates `storage-cloud-integration.test.ts` |
| `TEST_LIVE_SUPABASE_URL` | Test-only | `(unset)` | Staging override URL for live tests |
| `TEST_LIVE_SUPABASE_ANON_KEY` | Test-only | `(unset)` | Staging override anon key for live tests |
| `TEST_LIVE_SUPABASE_SERVICE_KEY` | Test-only (Secret) | `(unset)` | Staging override service key for live tests |
| `TEST_LIVE_STORAGE_BUCKET` | Test-only | `(unset)` | Staging override bucket for live tests |
| `TEST_LIVE_USER_EMAIL` | Test-only | `(unset)` | Staging test user email |
| `TEST_LIVE_USER_PASSWORD` | Test-only (Secret) | `(unset)` | Staging test user password |

### 9.6 Frontend-Safe Variables (`VITE_*`)
| Variable | Scope | Notes / Default |
|---|---|---|
| `VITE_APP_TITLE` | Browser-safe | `SADIE` (from `.env.example`) |
| `VITE_SUPABASE_URL` | Browser-safe | Public Supabase project URL (must match `SUPABASE_URL` when staging/prod enabled) |
| `VITE_SUPABASE_ANON_KEY` | Browser-safe | Public Supabase anon key only (never service-role key) |
| `VITE_API_BASE_URL` | Browser-safe | Optional API base URL; defaults to `/api` |
| `VITE_DEV_AUTH_TOKEN` | Dev/Test-only | Optional local dev auth token (`src/services/api.ts` only reads outside `PROD`) |

---

## 10. Tests Required After Integration

1. **Dependency & Static Verification (Offline):**
   - `npm run lint` (`oxlint`, verify `0` errors)
   - `npx oxlint backend/ api/`
   - `npm run build` (`tsc -b && vite build`)
2. **Backend & LLM Mocked/Unit Regression Suite (Offline, `LIVE_*_TESTS=false`):**
   - `npm run test:backend` (`tsx --test backend/tests/*.test.ts` — verify all offline/mocked tests pass; live staging/cloud/Gemini tests remain cleanly skipped when `false`)
   - `npx tsx --test backend/tests/llm-integration.test.ts`
3. **Python Clinical & Delphi Suite (Offline):**
   - `python -m pytest tests/` (verify `test_surgical_complexity_evaluator.py`, `test_delphi_round_1_survey.py`, and all Phase 04–07 tests pass)
4. **Live Phase 2A Gemini Verification (Only after `.env` reconstruction with `GEMINI_API_KEY`):**
   - Restart backend (`npm run dev:api`) after populating `.env` (`LIVE_GEMINI_TESTS=false` initially).
   - Run live verification with temporary `LIVE_GEMINI_TESTS=true`, exercise the Copilot API workflow, and restore `LIVE_GEMINI_TESTS=false` afterward.
5. **Security & Hygiene Checks:**
   - Confirm `git ls-files .env*` lists only `.env.example` (never `.env`).
   - Confirm `GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, and `STORAGE_SIGNING_SECRET` never appear in `src/` or `dist/`.

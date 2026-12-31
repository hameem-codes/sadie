# SADI (ADRAB) — Phase 03 Step 06: Staging Deployment Blocker Remediation

**Date:** 2026-12-28  
**Branch:** `recovery/phase1-phase2a-integration` (HEAD `b9255b0`)  
**Scope:** Remediate every actionable blocker identified in [PHASE_03_STEP_05_FINAL_STAGING_READINESS.md](file:///C:/adrab/sadie1/reports/PHASE_03_STEP_05_FINAL_STAGING_READINESS.md) without deploying, committing/pushing, executing Migration `009`, changing Supabase plan/bucket limits, or modifying Migration `008`.

---

## Summary Matrix (`PASS` / `FAIL` / `BLOCKED`)

| Item | Area | Status | Evidence & Notes |
| :--- | :--- | :--- | :--- |
| 1 | Migration `009` Tooling (`apply-migration-009.ts`) | **PASS** | Created transactional runner following [apply-migration-008.ts](file:///C:/adrab/sadie1/backend/scripts/apply-migration-008.ts) conventions; pinned SHA-256 `070697b6bb62ea6862ba2ff38d15ae12955a80916ced69ed817ea92d9d07aeec`; dry-run exited `0`; `migration-009-runner.test.ts` passed (`3/3` tests). |
| 2 | Environment Audit & Cleanup | **PASS** | Removed unused `VITE_APP_TITLE` and `IMAGING_WORKER_WEBHOOK_URL` from [backend/config/env.ts](file:///C:/adrab/sadie1/backend/config/env.ts), [.env.example](file:///C:/adrab/sadie1/.env.example), and [PHASE_03_STEP_04_CLOUD_DEPLOYMENT_PREPARATION.md](file:///C:/adrab/sadie1/reports/PHASE_03_STEP_04_CLOUD_DEPLOYMENT_PREPARATION.md). Required vs optional Vercel/Render variables separated; no secrets in `VITE_*`; local CA paths kept out of Vercel. |
| 3 | Supabase Storage Alignment (`50 MB`) | **PASS** | Confirmed live staging bucket `case-files` (`uwbxalyhjroizaenjzcn`) has `public: false`, `file_size_limit: 52428800` (`50 MB`). `STORAGE_PLAN_TIER=free` aligned in deployment docs & `.env.example`. Documented separate future Pro upgrade plan for CT uploads `> 50 MB`. |
| 4 | Git Readiness & Commit Plan | **PASS** | Inspected all `242` expanded (`git status -uall --short`) uncommitted entries (`27` modified, `215` untracked). Verified `.env` and `*.dump`/`*.sha256`/`*.meta.json` are excluded via [.gitignore](file:///C:/adrab/sadie1/.gitignore). Prepared logically grouped staging commit plan excluding scratch/snapshot files. No commits or pushes performed. |
| 5 | Worker Registry & Image Commands | **PASS** | Verified local `sadie-slicer-worker:5.12.4` (`linux/amd64`, `2,846,577,056` bytes / `2.85 GB`, non-root user `sadie`, `--check-environment` default CMD). Prepared exact registry publish commands without pushing. |
| 6 | Automated Offline Verification Suite | **PASS** | Targeted suites (`14/14`), full backend suite (`195` passed, `0` failed, `4` skipped live-flag tests), Python suite (`102/102`), ESLint (`exit 0`), and Vite build (`exit 0`) all passed after final edits. |
| 7 | Live Staging Deployment Execution | **BLOCKED (Manual)** | Intentionally held per constraints: requires explicit operator approval to commit/push branch, publish Docker image, run `apply-migration-009.ts --execute-staging-009`, configure Vercel/Render secrets, and execute cloud smoke + `LIVE_RLS_TESTS`. |

---

## 1. Migration Tooling (`009_imaging_jobs.sql`)

### Implementation
- **Runner:** [backend/scripts/apply-migration-009.ts](file:///C:/adrab/sadie1/backend/scripts/apply-migration-009.ts)
- **Migration SQL (unchanged):** [backend/db/migrations/009_imaging_jobs.sql](file:///C:/adrab/sadie1/backend/db/migrations/009_imaging_jobs.sql) (`8,084` bytes; Migration `008` untouched)
- **Reviewed Checksum (verified via PowerShell `Get-FileHash` & Node tests):**
  `070697b6bb62ea6862ba2ff38d15ae12955a80916ced69ed817ea92d9d07aeec`
- **Tests Added/Updated:**
  - [backend/tests/migration-009-runner.test.ts](file:///C:/adrab/sadie1/backend/tests/migration-009-runner.test.ts) (mock PostgreSQL wire protocol verification)
  - [backend/tests/scanner-foundation.test.ts](file:///C:/adrab/sadie1/backend/tests/scanner-foundation.test.ts) (pins exact `EXPECTED_MIGRATION_009_SHA256` match)

### Safety Controls Enforced in `apply-migration-009.ts`
1. **Default Dry-Run Guard:** Live execution requires `--execute-staging-009`; running without it performs preflight verification only without opening a database socket.
2. **Project Target Pinning:** Confirms both `SUPABASE_URL` and `DATABASE_URL` target staging project reference `uwbxalyhjroizaenjzcn` (`sadie-staging1`).
3. **Strict Checksum Pinning:** Rejects execution if `009_imaging_jobs.sql` SHA-256 differs from `070697b6bb62ea6862ba2ff38d15ae12955a80916ced69ed817ea92d9d07aeec`.
4. **Strict TLS:** Reuses `openPostgresSession()` and `loadStrictPostgresTlsConfig()` from [apply-migration-008.ts](file:///C:/adrab/sadie1/backend/scripts/apply-migration-008.ts) and [postgres-tls.ts](file:///C:/adrab/sadie1/backend/config/postgres-tls.ts) (`rejectUnauthorized: true`).
5. **Advisory Lock (`847291009`) & Prerequisite Guards:** Rejects duplicate `'009'` application and requires versions `'001'`–`'008'` (`cnt = 8`) in `adrab_meta.migration_history`.
6. **Transactional Execution & Post-Apply Verification:** Wraps `009_imaging_jobs.sql` + `adrab_meta.migration_history` insert in `BEGIN; ... COMMIT;` (issuing `ROLLBACK;` on error) and verifies `public.imaging_processing_jobs` existence, RLS enabled, all `4` policies, `trg_imaging_jobs_prevent_tampering`, `idx_imaging_jobs_case_idempotency`, zero `anon` table privileges, and `9` migration history rows (`001`–`009`).

### Dry-Run Verification Output
```text
Command: .\node_modules\.bin\tsx.cmd backend/scripts/apply-migration-009.ts
Target Project Ref : uwbxalyhjroizaenjzcn (sadie-staging1)
Migration File     : 009_imaging_jobs.sql
Size (bytes)       : 8084
SHA-256 Checksum   : 070697b6bb62ea6862ba2ff38d15ae12955a80916ced69ed817ea92d9d07aeec
TLS Configuration  : strict (rejectUnauthorized=true, source=PGSSLROOTCERT, certs=1)
MODE               : DRY-RUN VERIFIED (pass --execute-staging-009 after explicit approval to execute)
```

---

## 2. Environment Configuration Audit & Cleanup

### Unused Variables Removed
Source-code audit across `api/`, `backend/`, `src/`, and `worker/` confirmed two unused variables:
1. **`VITE_APP_TITLE`** — zero usages in `src/` or `index.html`. Removed from [.env.example](file:///C:/adrab/sadie1/.env.example).
2. **`IMAGING_WORKER_WEBHOOK_URL`** — defined in [env.ts](file:///C:/adrab/sadie1/backend/config/env.ts) and commented in [.env.example](file:///C:/adrab/sadie1/.env.example), with zero runtime callers (`worker/run_scan_job.py` uses pull-polling via `/api/imaging/worker/claim`). Removed from [env.ts](file:///C:/adrab/sadie1/backend/config/env.ts), [.env.example](file:///C:/adrab/sadie1/.env.example), and [PHASE_03_STEP_04_CLOUD_DEPLOYMENT_PREPARATION.md](file:///C:/adrab/sadie1/reports/PHASE_03_STEP_04_CLOUD_DEPLOYMENT_PREPARATION.md).

### Verified Environment Variable Inventory

#### A. Vercel Serverless Backend — Required
- `NODE_ENV=production`
- `DB_DRIVER=postgres`
- `STORAGE_PROVIDER=supabase`
- `STORAGE_PLAN_TIER=free` *(matches live `50 MB` staging ceiling)*
- `CORS_ALLOWED_ORIGINS` *(exact Vercel staging origin URL)*
- `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET=case-files`
- `IMAGING_WORKER_SECRET` *(shared server-only secret matching Render worker)*
- `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-3.8-flash`
- `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` *(browser-safe public config only)*

#### B. Vercel Serverless Backend — Optional / Explicitly Unset
- **Optional:** `SUPABASE_TUS_ENDPOINT`, `STORAGE_MAX_FILE_SIZE_BYTES`, `STORAGE_RESUMABLE_THRESHOLD_BYTES`, `GEMINI_TIMEOUT_MS`, `GEMINI_MAX_OUTPUT_TOKENS`, `GEMINI_MAX_RETRIES`, `SIGNED_URL_EXPIRES_IN`, `LIVE_GEMINI_TESTS=false`, `LIVE_STAGING_TESTS=false`, `LIVE_CLOUD_STORAGE_TESTS=false`, `LIVE_RLS_TESTS=false`
- **Must remain UNSET on Vercel:** `PGSSLROOTCERT`, `DATABASE_SSL_CA_PATH` *(local `.crt` paths do not exist inside Vercel serverless bundles; `apply-migration-008/009.ts` and `db:check` run from operator workstation/CI only)*

#### C. Render Background Worker — Required & Optional
- **Required:** `SADIE_API_BASE_URL`, `IMAGING_WORKER_SECRET`, `SADIE_WORKER_ID`, `SLICER_PATH=/opt/slicer/Slicer`
- **Optional:** `SADIE_XVFB_DISPLAY=:99`, `SADIE_WORK_ROOT=/tmp/sadie-worker`, `SADIE_POLL_INTERVAL_SECONDS=5`, `SADIE_HEARTBEAT_INTERVAL_SECONDS=30`, `SADIE_SLICER_TIMEOUT_SECONDS=600`
- **Secret isolation confirmed:** `VITE_*` variables remain restricted to `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in [src/lib/supabase.ts](file:///C:/adrab/sadie1/src/lib/supabase.ts). Server secrets (`SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `IMAGING_WORKER_SECRET`, `GEMINI_API_KEY`) are stripped in `getClientSafeEnv()`.

---

## 3. Supabase Storage Alignment & Future Large-CT Plan

- **Live Staging Inspection (`uwbxalyhjroizaenjzcn`):** Verified read-only against Supabase Storage API that `case-files` has `public: false`, `file_size_limit: 52428800` (`50 MB`), and `allowed_mime_types: null`.
- **Action Taken:** Kept staging bucket and subscription completely unchanged; documented `STORAGE_PLAN_TIER=free` across [PHASE_03_STEP_04_CLOUD_DEPLOYMENT_PREPARATION.md](file:///C:/adrab/sadie1/reports/PHASE_03_STEP_04_CLOUD_DEPLOYMENT_PREPARATION.md) (`env.ts` already defaults staging/non-overridden free tier behavior accurately when `STORAGE_PLAN_TIER=free`).
- **Separate Future Upgrade Plan (for large `> 50 MB` CBCT/DICOM `.nrrd` volumes):** Documented in Section `3.4` of [PHASE_03_STEP_04_CLOUD_DEPLOYMENT_PREPARATION.md](file:///C:/adrab/sadie1/reports/PHASE_03_STEP_04_CLOUD_DEPLOYMENT_PREPARATION.md):
  1. Upgrade Supabase project plan (`Pro`) when staging budget/capacity is approved.
  2. Update `case-files` bucket `file_size_limit` in Supabase Storage Dashboard without modifying client-side upload security or RLS.
  3. Set `STORAGE_PLAN_TIER=pro` (and optionally `STORAGE_MAX_FILE_SIZE_BYTES` / `STORAGE_RESUMABLE_THRESHOLD_BYTES=52428800`) on Vercel so TUS `6 MB` chunked resumable uploads handle large volumes (`> 50 MB`).

---

## 4. Git Readiness Audit & Grouped Staging Commit Plan

### Working Tree & Ignore Verification
- Expanded `git status -uall --short` reported **`242` uncommitted entries** (`27` modified tracked files, `215` untracked files; note that default unexpanded `git status` shows fewer entries when untracked directories like `api/`, `backend/`, and `reports/` are collapsed).
- Confirmed via `git ls-files .env .env.* "*.pem" "*.crt" "*.dump"` that only [.env.example](file:///C:/adrab/sadie1/.env.example) is tracked.
- Confirmed via `git check-ignore -v`:
  - `.env` -> ignored by `.gitignore:28`
  - `reports/backups/sadie_staging_pre008_20261226_173410Z.dump` -> ignored by `.gitignore:78`
  - `reports/backups/sadie_staging_pre008_20261226_173410Z.dump.sha256` -> ignored by `.gitignore:79`
  - `reports/backups/sadie_staging_pre008_20261226_173410Z.meta.json` -> ignored by `.gitignore:80`
- **Explicit Exclusions (Do NOT Stage / Commit):**
  - `.env` (gitignored, contains secrets)
  - `reports/backups/sadie_staging_pre008_20261226_173410Z.*` (gitignored DB backup artifacts)
  - `reports/backups/staging_pre_008_snapshot.json` (untracked pre-008 operational schema snapshot — keep local or add to `.gitignore` if desired; note existing tests reference/ignore carefully before ignoring)
  - `reports/supabase-live-test-output.txt` (untracked scratch test capture log — omit from commits)
- **Pending Commit Policy:** Zero `git commit`, `git push`, `git reset`, or destructive cleanup commands were executed.

### Recommended Logically Grouped Commit Sequence (After User Approval)
1. **Commit 1 — Backend API, Migrations (`001`–`009`), Rollback & Services:**
   - `api/**`, `backend/config/**`, `backend/data/**`, `backend/db/**`, `backend/dev-server.ts`, `backend/middleware/**`, `backend/scripts/**`, `backend/services/**`, `backend/types/**`, `backend/README.md`
2. **Commit 2 — Containerized 3D Slicer Worker & Imaging Pipeline:**
   - `worker/**`, `.dockerignore`, `requirements.txt`, `scripts/slicer/**`, `src/imaging_pipeline_adapter.py`, `src/slicer_scripts/**`, `src/surgical_complexity_evaluator.py`, `data/surgical_complexity_rubric_v1.csv`, `data/surveys/**`
3. **Commit 3 — Frontend Integration, CORS/SW Security & Build Config:**
   - `src/App.tsx`, `src/pages/**`, `src/components/**`, `src/context/AuthContext.tsx`, `src/lib/supabase.ts`, `src/services/api.ts`, `src/types/index.ts`, `public/sw.js`, `vercel.json`, `vite.config.ts`, `package.json`, `package-lock.json`, `.env.example`, `.gitignore`
4. **Commit 4 — Automated Backend & Python Test Suites:**
   - `backend/tests/**`, `tests/**`
5. **Commit 5 — Audit, Recovery, Security & Deployment Documentation:**
   - `README.md`, `reports/PHASE_*.md`, `reports/adrab_*.md`, `reports/phase_10_*.md`, `reports/phase_11_*.md`, `reports/adrab_integrated_progress_tracker.xlsx`, `reports/archive/**` *(explicitly excluding `reports/backups/**` and `reports/supabase-live-test-output.txt`)*

---

## 5. Worker Image & Container Registry Preparation

### Verified Local Docker Artifact
- **Image:** `sadie-slicer-worker:5.12.4`
- **Architecture / OS:** `amd64` / `linux`
- **Size:** `2,846,577,056` bytes (`~2.85 GB`)
- **User:** `sadie` (non-root)
- **Entrypoint / Default CMD:** `["/app/worker/entrypoint.sh"]` / `["python3", "/app/worker/run_scan_job.py", "--check-environment"]`
- **Inbound Ports:** None (`0` inbound listeners; worker only issues outbound HTTPS requests to `SADIE_API_BASE_URL` and Supabase Storage signed URLs).

### Exact Publishing Commands (GHCR Example — NOT Executed)
```powershell
# 1. Authenticate to GitHub Container Registry using a PAT with write:packages
$env:CR_PAT = "<GHCR_PAT>"
$env:CR_PAT | docker login ghcr.io -u <github-username> --password-stdin

# 2. Tag verified linux/amd64 image for your registry namespace
docker tag sadie-slicer-worker:5.12.4 ghcr.io/<org>/sadie-slicer-worker:5.12.4

# 3. Push immutable release tag
docker push ghcr.io/<org>/sadie-slicer-worker:5.12.4
```
*(After pushing to a private GHCR package, configure Render Background Worker with GHCR pull credentials and override Render **Docker Command** to `python3 /app/worker/run_scan_job.py --poll-loop --poll-interval 5`.)*

---

## 6. Final Post-Fix Verification Results

All checks below ran cleanly after the final edits on `C:\adrab\sadie1`:

| Suite / Command | Result | Details |
| :--- | :--- | :--- |
| Migration `009` SHA-256 (`Get-FileHash`) | **PASS** | `070697b6bb62ea6862ba2ff38d15ae12955a80916ced69ed817ea92d9d07aeec` |
| `.\node_modules\.bin\tsx.cmd backend/scripts/apply-migration-009.ts` | **PASS** | Exit `0`; dry-run verified project `uwbxalyhjroizaenjzcn` + strict TLS + pinned SHA-256 (`--execute-staging-009` omitted) |
| Targeted Node tests (`migration-009-runner`, `scanner-foundation`, `env`, `imaging-jobs-integration`) | **PASS** | `14` passed, `0` failed, `0` skipped (`tsx --test`) |
| `npm run test:backend` | **PASS** | `199` total: `195` passed, `0` failed, `4` skipped (`LIVE_GEMINI_TESTS`, `LIVE_RLS_TESTS`, `LIVE_STAGING_TESTS`, `LIVE_CLOUD_STORAGE_TESTS` remain `false` offline) |
| `.\.venv\Scripts\python.exe -m unittest discover -s tests -v` | **PASS** | `Ran 102 tests in 1.893s` (`OK`, `0` failed, `0` skipped) |
| `npm run lint` | **PASS** | Exit `0` (`0` ESLint errors; React Compiler informational notes only) |
| `npm run build` | **PASS** | Exit `0` (`dist/assets/index-be35wWvy.js` built in `3.80s`) |

---

## Remaining Manual Operator Actions

1. **Review & Commit Staging Changes:** Approve and run the 5 grouped `git add` / `git commit` steps above (keeping `.env`, `reports/backups/*`, and `reports/supabase-live-test-output.txt` excluded), then push `recovery/phase1-phase2a-integration` to GitHub.
2. **Publish Worker Image:** Authenticate Docker to GHCR (or preferred private registry), tag `sadie-slicer-worker:5.12.4`, and run `docker push`.
3. **Execute Migration `009` on Staging (Explicit Approval Required):**
   ```powershell
   .\node_modules\.bin\tsx.cmd backend/scripts/apply-migration-009.ts --execute-staging-009
   ```
4. **Configure Cloud Dashboards & Verify Smoke Test:** Apply Vercel env vars, Render Background Worker service settings + `IMAGING_WORKER_SECRET` + `SADIE_API_BASE_URL`, confirm Supabase `case-files` & Auth redirect URLs, then run controlled cloud smoke verification and `LIVE_RLS_TESTS`.

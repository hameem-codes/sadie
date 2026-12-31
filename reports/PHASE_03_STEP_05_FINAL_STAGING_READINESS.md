# SADIE / ADRAB — Phase 03 Step 05: Final Pre-Deployment Staging Readiness Verification

**Date:** 2026-12-28
**Branch:** `recovery/phase1-phase2a-integration` (HEAD `b9255b0`)
**Target Staging Project:** `sadie-staging1` (Supabase ref `uwbxalyhjroizaenjzcn`)
**Verification Policy:** Strictly non-deploying, non-migrating audit based on verified repository files, local tool output, and read-only Supabase bucket metadata inspection.

---

## Overall Staging Deployment Verdict: **NOT YET READY — ACTIONABLE PREREQUISITES REMAINING**

The application code, Docker worker image, Vercel routing config, security guardrails, and unapplied Migration `009` SQL pass local verification (`192` TS backend tests pass, `4` live external tests skipped; `102` Python tests pass; `0` lint errors; `npm run build` passes; live Docker `sadie-slicer-worker:5.12.4` E2E run passes on synthetic phantom). However, **4 blockers / mismatches must be resolved before executing staging deployment**:
1. Repository changes (**126 uncommitted `M`/`??` entries** on `recovery/phase1-phase2a-integration`) are not yet committed or pushed.
2. Live staging Supabase bucket `case-files` has `file_size_limit = 52428800` (`50 MB`, matching Free tier), so Vercel **must** set `STORAGE_PLAN_TIER=free` (not `pro` as written in Step 04) unless the Supabase account/bucket is upgraded first.
3. No dedicated `apply-migration-009.ts` checksum-enforcing script exists in `backend/scripts/` (`apply-migration-008.ts` is hardcoded to `008`), so either a dedicated script should be added or Migration `009` must be applied manually after verifying its SHA-256 and pre-009 backup.
4. `sadie-slicer-worker:5.12.4` is built locally only and not yet pushed to a remote container registry.

---

## Summary Matrix of All 11 Pre-Deployment Checks

| # | Verification Check | Verdict | Summary Finding |
| :-: | :--- | :-: | :--- |
| 1 | Migration `009` checksum vs repository migration tooling | **FAIL (Tooling Gap)** | Local SHA-256 verified (`070697b6bb62ea6862ba2ff38d15ae12955a80916ced69ed817ea92d9d07aeec`), matching [PHASE_03_STEP_04_CLOUD_DEPLOYMENT_PREPARATION.md](file:///C:/adrab/sadie1/reports/PHASE_03_STEP_04_CLOUD_DEPLOYMENT_PREPARATION.md); however [apply-migration-008.ts](file:///C:/adrab/sadie1/backend/scripts/apply-migration-008.ts) only covers `008` and no automated `009` runner script exists in [backend/scripts/](file:///C:/adrab/sadie1/backend/scripts/). |
| 2 | Migration `009` SQL, trigger, grants, RLS policies & worker permissions | **PASS (Static)** / **BLOCKED (Live DB)** | Reviewed [009_imaging_jobs.sql](file:///C:/adrab/sadie1/backend/db/migrations/009_imaging_jobs.sql) line by line: valid DDL, 4 case-scoped RLS policies, `REVOKE ALL ... FROM PUBLIC, anon`, and `prevent_direct_imaging_job_tampering()` `BEFORE INSERT OR UPDATE` trigger. Live PostgreSQL execution not run (prohibited in this task). |
| 3 | Migration `009` compatibility with deployed Migration `008` | **PASS** | Additive only; reuses `can_access_case(UUID)`, `can_edit_case(UUID)`, `is_data_admin()`, `cases`, `case_files`, `profiles`; leaves `001`–`008` untouched. |
| 4 | Backend operation after Migration `009` is applied | **PASS (Local E2E)** / **BLOCKED (Live Postgres)** | Verified schema alignment in [postgres-adapter.ts](file:///C:/adrab/sadie1/backend/db/postgres-adapter.ts) & [imaging-jobs-service.ts](file:///C:/adrab/sadie1/backend/services/imaging-jobs-service.ts); live `PostgresDatabaseAdapter` runtime test blocked until `009` is applied to staging. |
| 5 | Vercel & Render environment-variable names vs source code | **FAIL (Minor Docs/Config Cleanup)** | Found unused variables (`VITE_APP_TITLE`, `IMAGING_WORKER_WEBHOOK_URL`), omitted Vercel env docs (`SUPABASE_TUS_ENDPOINT`, `STORAGE_MAX_FILE_SIZE_BYTES`, `STORAGE_RESUMABLE_THRESHOLD_BYTES`, `GEMINI_*`), and a Vercel hazard if `PGSSLROOTCERT`/`DATABASE_SSL_CA_PATH` is set to a local path. |
| 6 | Docker image ref, startup command, polling & API base URL | **PASS (Local)** / **BLOCKED (Registry)** | Inspected local image `sadie-slicer-worker:5.12.4` (`linux/amd64`, `2.85 GB` / `2,846,577,056` B, `sadie` user, `entrypoint.sh`). Registry push (`ghcr.io/<org>/...`) not executed. |
| 7 | Worker operation without public inbound ports | **PASS** | Verified [entrypoint.sh](file:///C:/adrab/sadie1/worker/entrypoint.sh) (`Xvfb -nolisten tcp`) & [run_scan_job.py](file:///C:/adrab/sadie1/worker/run_scan_job.py) (`--poll-loop` outbound HTTPS only); zero listening ports. |
| 8 | Render resource limits (RAM, disk, timeout) | **PASS (Config)** / **RISK DOCUMENTED** | `2.85 GB` image fits Render's `10 GB` ceiling cleanly; no HTTP timeout on Background Workers. However `Starter` (`512 MB`) & `Standard` (`2 GB`) risk OOM on real 512x512 CT volumes -> **Pro (`4 GB / 2 CPU`) minimum** required; `180s` subprocess timeout should be watched on dense full-skull ICP. |
| 9 | Supabase storage limits vs actual staging account plan | **FAIL (Mismatch in Step 04 Plan)** | Live read-only check on `sadie-staging1` `case-files` returned `public: false`, `file_size_limit: 52428800` (`50 MB`). Step 04 recommended `STORAGE_PLAN_TIER=pro`, which conflicts with the actual `50 MB` bucket ceiling. |
| 10 | Secrets isolation & frontend `VITE_*` safety | **PASS** | `.env` is untracked (`git ls-files` excludes it) and backups/dumps are gitignored; `src/` & `index.html` contain zero server secrets; `getClientSafeEnv()` explicitly guards against leaking secrets. |
| 11 | Current branch & uncommitted changes deployment suitability | **FAIL** | Branch `recovery/phase1-phase2a-integration` has **126 uncommitted changes** (including `api/`, `backend/`, `worker/`, and UI fixes) and has not been committed or merged to `main`. |

---

## Detailed Verification Evidence

### 1. Migration `009` Checksum vs Repository Tooling — **FAIL (Tooling Gap)**
- **File:** [backend/db/migrations/009_imaging_jobs.sql](file:///C:/adrab/sadie1/backend/db/migrations/009_imaging_jobs.sql)
- **Verified Final SHA-256:** `070697b6bb62ea6862ba2ff38d15ae12955a80916ced69ed817ea92d9d07aeec`
- **Comparison Result:** Matches the SHA-256 documented in [PHASE_03_STEP_04_CLOUD_DEPLOYMENT_PREPARATION.md](file:///C:/adrab/sadie1/reports/PHASE_03_STEP_04_CLOUD_DEPLOYMENT_PREPARATION.md). However, inspecting [backend/scripts/](file:///C:/adrab/sadie1/backend/scripts/) shows only [apply-migration-008.ts](file:///C:/adrab/sadie1/backend/scripts/apply-migration-008.ts) (`EXPECTED_MIGRATION_008_SHA256`) and [check-db-connection.ts](file:///C:/adrab/sadie1/backend/scripts/check-db-connection.ts). No `apply-migration-009.ts` exists in code, and [scanner-foundation.test.ts](file:///C:/adrab/sadie1/backend/tests/scanner-foundation.test.ts) checks SQL invariants rather than asserting the final SHA-256 string.
- **Required Correction:** Either add a checksum-pinned `backend/scripts/apply-migration-009.ts` (before staging apply) or verify `(Get-FileHash -Algorithm SHA256 -Path backend\db\migrations\009_imaging_jobs.sql).Hash.ToLower()` == `070697b6bb62ea6862ba2ff38d15ae12955a80916ced69ed817ea92d9d07aeec` immediately before manual execution in Supabase SQL Editor.

### 2. Migration `009` SQL, Trigger, Grants, RLS & Worker Permissions — **PASS (Static)** / **BLOCKED (Live DB)**
- **Table & Constraints:** `public.imaging_processing_jobs` with foreign keys to `public.cases(id)` (`ON DELETE CASCADE`), `public.case_files(id)` (`source_file_id` `CASCADE`, `secondary_file_id`/`output_mesh_file_id`/`mirrored_mesh_file_id` `SET NULL`), and `public.profiles(id)`.
- **Indexes & Idempotency:** `idx_imaging_jobs_case_id`, `idx_imaging_jobs_source_file`, `idx_imaging_jobs_secondary_file`, `idx_imaging_jobs_status`, `idx_imaging_jobs_created_at`, plus partial unique index `idx_imaging_jobs_case_idempotency` on `(case_id, idempotency_key) WHERE idempotency_key IS NOT NULL`.
- **RLS Policies (`TO authenticated`):**
  - `imaging_jobs_select_authorized` (`SELECT`): `public.can_access_case(case_id) OR public.is_data_admin()`
  - `imaging_jobs_insert_authorized` (`INSERT`): `public.can_edit_case(case_id) AND (requested_by IS NULL OR requested_by = auth.uid())`
  - `imaging_jobs_update_authorized` (`UPDATE`): `public.can_edit_case(case_id) OR public.is_data_admin()`
  - `imaging_jobs_delete_admin_only` (`DELETE`): `public.is_data_admin()`
- **Grants & Anti-Tampering Trigger:**
  - `REVOKE ALL ON public.imaging_processing_jobs FROM PUBLIC, anon;`
  - `GRANT SELECT, INSERT, UPDATE, DELETE ON public.imaging_processing_jobs TO authenticated;`
  - `GRANT ALL ON public.imaging_processing_jobs TO service_role;`
  - `trg_imaging_jobs_prevent_tampering` -> `public.prevent_direct_imaging_job_tampering()` (`SECURITY DEFINER`, `SET search_path = public`): blocks non-`service_role` inserts outside initial `queued` state and blocks non-`service_role` updates to `completion_token_hash`, `lease_expires_at`, `worker_id`, `attempt_count`, `result_contract_json`, `human_review_status`, `result_persisted_at`, derived mesh FKs, and `status = 'succeeded'`.

### 3. Compatibility With Deployed Migration `008` — **PASS**
- Reuses `public.can_access_case(UUID)`, `public.can_edit_case(UUID)`, and `public.is_data_admin()` created in [008_rls_security_hardening.sql](file:///C:/adrab/sadie1/backend/db/migrations/008_rls_security_hardening.sql).
- Additive only: zero `ALTER TABLE` or `DROP POLICY` touching `001`–`008` tables or policies.
- Derived `.stl` meshes confirmed by [storage-service.ts](file:///C:/adrab/sadie1/backend/services/storage-service.ts) satisfy `public.case_files.file_type` CHECK (`001` / `008`).

### 4. Backend Operation After Migration `009` Is Applied — **PASS (Local E2E)** / **BLOCKED (Live Postgres)**
- Verified [postgres-adapter.ts](file:///C:/adrab/sadie1/backend/db/postgres-adapter.ts#L1458-L1670) maps all columns (`secondary_file_id`, `scan_epoch`, `worker_id`, `attempt_count`, `max_attempts`, `idempotency_key`, `completion_token_hash`, `lease_expires_at`, `result_persisted_at`, `error_code`, `error_message`, `requested_by`, `created_at`, `started_at`, `completed_at`).
- Because backend routes connect using `getSupabaseAdminClient()` (`SUPABASE_SERVICE_ROLE_KEY`), claim/complete/fail/retry mutations satisfy `v_jwt_role = 'service_role'` inside `prevent_direct_imaging_job_tampering()`, while `CasesService.canViewCase` / `canUpdateCase`, `authenticateWorkerRequest()`, and `verifyCallbackTokenHash()` enforce endpoint authorization.
- **Note:** `npm.cmd run db:check` confirmed live staging PostgreSQL connectivity (`aws-0-ap-south-1.pooler.supabase.com:5432`, `TLS Handshake: OK (strict CA verified; source=PGSSLROOTCERT, certs=1)`, `SCRAM-SHA-256`). Full Postgres adapter runtime verification against `imaging_processing_jobs` remains **BLOCKED** until Migration `009` is executed on staging.

### 5. Environment Variable Verification vs Source Code — **FAIL (Corrections Needed in Docs/Config)**
Scanned all source references in [env.ts](file:///C:/adrab/sadie1/backend/config/env.ts), [storage-service.ts](file:///C:/adrab/sadie1/backend/services/storage-service.ts), [auth.ts](file:///C:/adrab/sadie1/backend/middleware/auth.ts), [error-handler.ts](file:///C:/adrab/sadie1/backend/middleware/error-handler.ts), [llm-provider.ts](file:///C:/adrab/sadie1/backend/services/llm-provider.ts), [supabase.ts](file:///C:/adrab/sadie1/src/lib/supabase.ts), [api.ts](file:///C:/adrab/sadie1/src/services/api.ts), and [run_scan_job.py](file:///C:/adrab/sadie1/worker/run_scan_job.py):

- **Unused variables currently declared:**
  - `VITE_APP_TITLE` (in `.env.example` and Step 04 doc, never referenced in `src/` or [index.html](file:///C:/adrab/sadie1/index.html)).
  - `IMAGING_WORKER_WEBHOOK_URL` (in `.env.example` and `env.ts`, never referenced outside `env.ts` because worker uses pull-polling).
- **Code-active variables omitted from Step 04 Vercel table:**
  - `SUPABASE_TUS_ENDPOINT` (optional override; auto-derived for standard `*.supabase.co` hosts), `STORAGE_MAX_FILE_SIZE_BYTES`, `STORAGE_RESUMABLE_THRESHOLD_BYTES`, `GEMINI_TIMEOUT_MS`, `GEMINI_MAX_OUTPUT_TOKENS`, `GEMINI_MAX_RETRIES`.
- **Critical Vercel runtime corrections required:**
  1. **Do NOT set `PGSSLROOTCERT` or `DATABASE_SSL_CA_PATH` in Vercel** to a local path — [env.ts](file:///C:/adrab/sadie1/backend/config/env.ts#L168-L184) calls `loadStrictPostgresTlsConfig()` on startup and fails validation if a configured CA path does not exist inside the Vercel bundle (Vercel API handlers use HTTPS PostgREST, not direct TCP).
  2. **Always set `CORS_ALLOWED_ORIGINS` in Vercel to the exact `https://<domain>.vercel.app` origin(s)** — same-origin `POST`/`PUT`/`PATCH`/`DELETE` requests include `Origin`, and [error-handler.ts](file:///C:/adrab/sadie1/backend/middleware/error-handler.ts) rejects unlisted origins with `403` when `NODE_ENV=production`.
  3. **Ensure `IMAGING_WORKER_SECRET` (`>= 24` chars) is set identically on BOTH Vercel and Render** — [auth.ts](file:///C:/adrab/sadie1/backend/middleware/auth.ts#L189-L202) rejects dev fallback secrets and returns `401` when `NODE_ENV=production`.

### 6. Docker Image Ref, Startup Command, Polling & API Base URL — **PASS (Local)** / **BLOCKED (Registry)**
- Inspected local image `sadie-slicer-worker:5.12.4`: `Arch=amd64`, `OS=linux`, `SizeBytes=2846577056` (`2.85 GB`), `User=sadie`, `Entrypoint=["/app/worker/entrypoint.sh"]`, `Cmd=["python3","/app/worker/run_scan_job.py","--check-environment"]`, `SLICER_PATH=/opt/slicer/Slicer`, `PYTHONPATH=/app`.
- Startup command `python3 /app/worker/run_scan_job.py --poll-loop --poll-interval 5` matches CLI args in [run_scan_job.py](file:///C:/adrab/sadie1/worker/run_scan_job.py#L483-L491).
- `SADIE_API_BASE_URL` = `https://<your-vercel-domain>/api` constructs `POST <api>/imaging/worker/claim` correctly.
- **Pending:** Pushing image to a container registry reachable by Render (`ghcr.io/<org>/sadie-slicer-worker:5.12.4`).

### 7. Worker Operation Without Public Inbound Ports — **PASS**
- [worker/entrypoint.sh](file:///C:/adrab/sadie1/worker/entrypoint.sh) starts `Xvfb` with `-nolisten tcp`.
- [worker/run_scan_job.py](file:///C:/adrab/sadie1/worker/run_scan_job.py) performs outbound HTTPS calls only via `urllib.request`; no HTTP server or exposed container port exists.

### 8. Render Resource Limits & Runtime Constraints — **PASS (Config)** / **RISK DOCUMENTED**
- Container image (`2.85 GB` / `654 MB` compressed) fits within Render's `10 GB` compressed image ceiling.
- Background Worker type avoids HTTP gateway request timeouts during multi-second Slicer runs.
- **Identified constraints:**
  - **RAM:** Use **Pro (`4 GB RAM / 2 CPU`)** minimum (`Pro Plus 8 GB` recommended for dense clinical CT/CBCT studies). `Starter` (`512 MB`) and `Standard` (`2 GB`) risk OOM kills (`exit 137`) during VTK surface generation and ICP registration.
  - **Subprocess Timeout:** `execute_worker_job(..., timeout_sec=180)` defaults to `180s`; dense multi-slice full-skull CT series on 2 vCPUs could approach 180s (lease expires at 900s).

### 9. Supabase Storage Limits vs Actual Staging Plan — **FAIL (Mismatch Caught)**
- Read-only `supabase.storage.getBucket('case-files')` check on `sadie-staging1` returned:
  - `name`: `"case-files"`
  - `public`: `false`
  - `file_size_limit`: `52428800` (`50 MB`)
- Local `.env` sets `STORAGE_PLAN_TIER=free`, matching this `50 MB` bucket cap.
- **Required Correction vs Step 04 Doc:** Set **`STORAGE_PLAN_TIER=free`** in Vercel Staging until Supabase is upgraded and `case-files.file_size_limit` is raised above `50 MB`. Do **not** set `STORAGE_PLAN_TIER=pro` against a `50 MB` bucket.

### 10. Secrets Isolation & Frontend `VITE_*` Safety — **PASS**
- `git ls-files .env .env.*` lists **only** `.env.example`. `.env` (`!! .env`) and `reports/backups/*.dump*` are confirmed ignored by [\.gitignore](file:///C:/adrab/sadie1/.gitignore).
- Searching `src/` and `index.html` returned **zero** occurrences of `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `GEMINI_API_KEY`, `IMAGING_WORKER_SECRET`, `STORAGE_SIGNING_SECRET`, or `PGSSLROOTCERT`.
- `getClientSafeEnv()` in [backend/config/env.ts](file:///C:/adrab/sadie1/backend/config/env.ts) explicitly blocks leaking all server credentials.
- `VITE_DEV_AUTH_TOKEN` is referenced only in [api.ts](file:///C:/adrab/sadie1/src/services/api.ts) and must stay **unset** on Vercel (`test-token-*` is rejected by backend in `NODE_ENV=production`).

### 11. Branch & Uncommitted Changes Readiness — **FAIL (Uncommitted Workspace)**
- Current branch: `recovery/phase1-phase2a-integration` (HEAD `b9255b0`), with **126 uncommitted entries** (`27` modified tracked files plus untracked `api/`, `backend/`, `worker/`, `src/slicer_scripts/`, UI auth/records/STL components, and reports).
- Git CI ([ci.yml](file:///C:/adrab/sadie1/.github/workflows/ci.yml)) triggers on `main` only and runs `lint` + `build` only (not `test:backend` or Python unit tests).
- **Conclusion:** Workspace changes are **not yet committed**; deploying directly from remote Git branches right now would omit the integrated backend, worker, and frontend changes.

---

## Exact Manual Actions Needed Before Staging Deployment

1. **Review & Commit Code (Git Hygiene):**
   - Review `git status` on `recovery/phase1-phase2a-integration`, ensure no unintended local artifacts are staged (`.env` and dumps are already gitignored), commit the integrated files cleanly, and push `recovery/phase1-phase2a-integration` (or merge to `main` per project workflow).
2. **Push Worker Image to Registry:**
   - Tag and push `sadie-slicer-worker:5.12.4` (`docker push ghcr.io/<org>/sadie-slicer-worker:5.12.4`).
3. **Database Backup & Controlled Migration `009` on `sadie-staging1` (`uwbxalyhjroizaenjzcn`):**
   - Capture fresh pre-009 logical backup, confirm local SHA-256 of [009_imaging_jobs.sql](file:///C:/adrab/sadie1/backend/db/migrations/009_imaging_jobs.sql) equals `070697b6bb62ea6862ba2ff38d15ae12955a80916ced69ed817ea92d9d07aeec`, and execute `009_imaging_jobs.sql` inside `BEGIN; ... COMMIT;` in Supabase SQL Editor (do **not** alter `001`–`008`).
4. **Configure Vercel Environment Variables & Supabase Auth URLs:**
   - Set **only** `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_API_BASE_URL=/api` as `VITE_*` variables (leave `VITE_DEV_AUTH_TOKEN` unset).
   - Set `STORAGE_PLAN_TIER=free` (matching actual `52428800`-byte bucket limit; upgrade to `pro` only after upgrading Supabase & raising bucket limit).
   - Set `CORS_ALLOWED_ORIGINS=https://<exact-vercel-domain>` (include preview URL if testing previews).
   - Leave `PGSSLROOTCERT` and `DATABASE_SSL_CA_PATH` **unset** in Vercel.
   - Set `IMAGING_WORKER_SECRET` identically in Vercel and Render (`>= 24` chars, 64-char random hex recommended).
   - Add deployed Vercel `https://<domain>` to Supabase `Authentication -> URL Configuration`.
5. **Provision & Verify Render Background Worker (`Pro` 4 GB / 2 CPU):**
   - Deploy `ghcr.io/<org>/sadie-slicer-worker:5.12.4` with Docker Command `python3 /app/worker/run_scan_job.py --poll-loop --poll-interval 5`, `SADIE_API_BASE_URL=https://<vercel-domain>/api`, `IMAGING_WORKER_SECRET`, and `SADIE_WORKER_ID`.
   - Confirm Render logs poll cleanly without `401` and run the staging synthetic `.nrrd` end-to-end smoke test (`<= 50 MB`).

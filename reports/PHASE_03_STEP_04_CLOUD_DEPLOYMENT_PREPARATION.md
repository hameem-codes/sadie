# SADIE / ADRAB — Phase 03 Step 04: Cloud Deployment Preparation & Readiness Plan

**Date:** 2026-12-28
**Branch:** `recovery/phase1-phase2a-integration`
**Predecessors:**
- [PHASE_03_STEP_01_SCANNER_AUDIT.md](file:///C:/adrab/sadie1/reports/PHASE_03_STEP_01_SCANNER_AUDIT.md)
- [PHASE_03_STEP_02_WORKER_IMPLEMENTATION_REPORT.md](file:///C:/adrab/sadie1/reports/PHASE_03_STEP_02_WORKER_IMPLEMENTATION_REPORT.md)
- [PHASE_03_STEP_03_INTEGRATION_REPORT.md](file:///C:/adrab/sadie1/reports/PHASE_03_STEP_03_INTEGRATION_REPORT.md)

> **Deployment Status Guardrail:** No cloud deployment has been executed, Migration `009` has **NOT** been applied, Migration `008` and existing RLS policies were **NOT** modified, and no secrets or environment values appear in this document.

---

## Task 1 — Worker Container Hosting Evaluation & Recommendation

### 1.1 Observed Worker Runtime Profile (`sadie-slicer-worker:5.12.4`)
Based on [worker/Dockerfile](file:///C:/adrab/sadie1/worker/Dockerfile), [worker/entrypoint.sh](file:///C:/adrab/sadie1/worker/entrypoint.sh), and [worker/run_scan_job.py](file:///C:/adrab/sadie1/worker/run_scan_job.py):
- **Image Size:** `2.85 GB` local unpacked disk footprint; `654 MB` compressed layer content size (`sadie-slicer-worker:5.12.4`).
- **Base OS & Process Model:** `ubuntu:24.04` (`linux/amd64`), non-root user `sadie` (`uid 10001`), direct `Xvfb` virtual X11 display lifecycle + `Slicer 5.12.4` + `VTK 9.6.2`.
- **Compute Requirements:** Minimum `2 vCPU` / `4 GB RAM` recommended for volumetric CT/CBCT marching cubes thresholding and ICP surface registration (`8 GB RAM / 4 vCPU` recommended for multi-slice 512x512 MDCT datasets).
- **Disk Requirements:** Ephemeral scratch only (`tempfile.mkdtemp(prefix="sadie_worker_")` cleaned in `finally` blocks after every job). No persistent host volume is needed.
- **Network Surface:** Zero public inbound HTTP ports required. Uses **outbound HTTPS only** (`POST /api/imaging/worker/claim`, signed storage GET, signed `.stl` PUT, `POST .../complete` or `.../fail`).
- **Polling Modes Already Implemented:**
  - `--poll-loop --poll-interval 5`: Always-on daemon polling `/api/imaging/worker/claim`.
  - `--poll-once`: Single-shot execution exiting `0` when idle or finished.

### 1.2 Cloud Container Platform Comparison

| Criterion | **Render Background Workers** | **Google Cloud Run Jobs** | **Cloud Run Services (`min-instances=1`)** | **Fly.io Machines** |
| :--- | :--- | :--- | :--- | :--- |
| **Image Size Ceiling** | `10 GB` compressed (Docker Hub / GHCR / GAR / ECR) | `32 GiB` compressed (Artifact Registry) | `32 GiB` compressed (Artifact Registry) | `8 GB` **uncompressed** rootfs |
| **Fits `654 MB` / `2.85 GB` Image?** | **Yes** (comfortable margin) | **Yes** (largest growth margin) | **Yes** | **Yes** (tighter margin if Slicer extensions added later) |
| **RAM / CPU Tiers** | Standard (`2 GB / 1 CPU`, \$25/mo), **Pro (`4 GB / 2 CPU`, \$85/mo)**, Pro Plus (`8 GB / 4 CPU`, \$175/mo) | `512 MiB`–`32 GiB` RAM, `1`–`8 vCPU` | `128/512 MiB`–`32 GiB` RAM, `0.08`–`8 vCPU` | Shared & Performance presets (`2–16+ GB RAM`) |
| **Timeout / Runtime Model** | Unlimited continuous `--poll-loop` background daemon | Batch-to-completion (`10m` default, up to `168h` max) | Continuous with **"CPU always allocated"** (`min-instances >= 1`) | Usage-billed microVM per-second |
| **Public Inbound Port Required?** | **No** (Background Worker has no public URL) | **No** | **Yes** (requires HTTP `/healthz` listener on `PORT` for startup/liveness probes) | Optional (can omit HTTP services, CLI-driven) |
| **Fit With Current Worker Code** | **Immediate (`--poll-loop` works as-is)** | Requires event-driven trigger webhook from Vercel (or `Cloud Scheduler` + `--poll-once` cron delay) | Requires adding an HTTP `/healthz` server thread inside `run_scan_job.py` | Immediate (`--poll-loop` or Machines API) |
| **Idle Cost Profile** | Flat monthly (`$85/mo` Pro; `$25/mo` Standard) | **`$0` when idle** (Always Free tier: `240k vCPU-s`, `450k GiB-s` / mo, 1-min min billing) | Continuous compute billing (`min-instances=1`) | Billed per second running + `$0.15/GB/mo` rootfs when stopped |

### 1.3 Platform Recommendation
1. **Primary Recommendation for Staging & Initial Production: Render Background Worker (`Pro` plan — `4 GB RAM / 2 CPUs`, `$85/month`)**
   - Matches SADIE's actual pull-polling architecture (`--poll-loop --poll-interval 5`) with **zero worker code modifications**, **zero exposed public endpoints**, automated encrypted secrets management, built-in process supervision/restart, and zero cold-start latency when clinicians trigger a scan.
2. **Scale-Out / Cost-Optimization Upgrade Path: Google Cloud Run Jobs**
   - If clinical scan volume is sporadic and zero idle cost or `16–32 GiB` RAM per large CT scan is required, migrate to **Google Cloud Run Jobs** (`4–8 GiB RAM`, `--poll-once`) paired with a Cloud Scheduler cron or future authenticated Cloud Run Jobs dispatcher.

---

## Task 2 — Worker Deployment Configuration

### 2.1 Docker Build & Registry Configuration
- **Dockerfile:** [worker/Dockerfile](file:///C:/adrab/sadie1/worker/Dockerfile) (`FROM ubuntu:24.04`, SHA-512 verified Slicer `5.12.4` tarball, `ldd` verified, non-root `sadie`).
- **Context Exclusions:** [.dockerignore](file:///C:/adrab/sadie1/.dockerignore) excludes `.env*`, `node_modules/`, `.venv/`, `dist/`, `.git/`, `reports/backups/`, and local `data/`.
- **Image Build Command:**
  ```bash
  docker build --platform linux/amd64 -t ghcr.io/<org>/sadie-slicer-worker:5.12.4 -f worker/Dockerfile .
  ```
- **Registry Push (GHCR Example — keep package private or token-scoped for Render):**
  ```bash
  docker push ghcr.io/<org>/sadie-slicer-worker:5.12.4
  ```

### 2.2 Worker Startup & Polling Configuration
- **Container Entrypoint (Built-In):** `["/app/worker/entrypoint.sh"]` (configures `XDG_RUNTIME_DIR`, launches `Xvfb :99 -screen 0 1280x1024x24 -nolisten tcp`, waits for X11 socket, tears down cleanly on `EXIT`).
- **Production Startup Command Override (Render Background Worker -> Docker Command):**
  ```bash
  python3 /app/worker/run_scan_job.py --poll-loop --poll-interval 5
  ```
  *(For **Google Cloud Run Jobs**, override command instead to: `python3 /app/worker/run_scan_job.py --poll-once`.)*

### 2.3 Worker Environment Variables (Server/Worker Only)

| Variable Name | Required | Example / Format | Purpose |
| :--- | :-: | :--- | :--- |
| `SADIE_API_BASE_URL` | **Yes** | `https://<staging-or-prod-domain>/api` | HTTPS API origin queried for `/imaging/worker/claim`, `/complete`, `/fail`. |
| `IMAGING_WORKER_SECRET` | **Yes** | `<32+ char random secret>` | Shared Bearer credential matching Vercel's `IMAGING_WORKER_SECRET` (`POST /api/imaging/worker/claim`). Mark as Secret. |
| `SADIE_WORKER_ID` | Recommended | `render-slicer-staging-01` | Non-secret worker identifier recorded on claimed jobs (`worker_id`). Defaults to container hostname if omitted. |
| `SLICER_PATH` | Preset in image | `/opt/slicer/Slicer` | Explicit binary path set in Dockerfile `ENV`; no override needed unless image changes. |
| `SADIE_XVFB_DISPLAY` | Optional | `99` | Virtual X11 display number used by `entrypoint.sh`. Defaults to `99`. |

> **Security Rule:** Do **NOT** pass `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `GEMINI_API_KEY`, or user credentials to the worker container. The worker receives only short-lived signed Storage URLs per job claim.

### 2.4 Readiness Probe, Logging & Failure Monitoring
- **Pre-Deploy Container Readiness Command (Image Verification):**
  ```bash
  docker run --rm --entrypoint /app/worker/entrypoint.sh ghcr.io/<org>/sadie-slicer-worker:5.12.4 python3 /app/worker/run_scan_job.py --check-environment
  ```
  - Expect exit code `0` and JSON output `"status": "READY"`, `"has_full_slicer_api": true`, `"slicer_version": "5.12.4"`, `"vtk_version": "9.6.2"`.
- **Runtime Heartbeat / Monitoring:** Background workers emit single-line JSON records per claimed job to stdout (`status: SUCCEEDED | FAILED`, `jobId`, `apiResponse` / redacted `error`), captured by Render Logs.
- **Alert Conditions to Configure:**
  - Non-zero worker container crash / OOM (`exit 137`) -> increase Render plan to `Pro Plus (8 GB)`.
  - Persistent `HTTP 401` / `HTTP 500` on `/api/imaging/worker/claim` -> verify `IMAGING_WORKER_SECRET` parity between Render and Vercel.
  - Queued jobs stuck `running` beyond 15 minutes (`lease_expires_at`) -> automatically reclaimable up to `max_attempts = 3`.

---

## Task 3 — Vercel Frontend & API Deployment Configuration

Inspecting [package.json](file:///C:/adrab/sadie1/package.json), [vite.config.ts](file:///C:/adrab/sadie1/vite.config.ts), [vercel.json](file:///C:/adrab/sadie1/vercel.json), and [env.ts](file:///C:/adrab/sadie1/backend/config/env.ts):

### 3.1 Build, Output & Routing Settings
| Vercel Setting | Exact Value | Source Verified |
| :--- | :--- | :--- |
| **Framework Preset** | Vite | [vite.config.ts](file:///C:/adrab/sadie1/vite.config.ts) |
| **Install Command** | `npm ci` | Lockfile [package-lock.json](file:///C:/adrab/sadie1/package-lock.json) present |
| **Build Command** | `npm run build` (`tsc -b && vite build`) | [package.json](file:///C:/adrab/sadie1/package.json) |
| **Output Directory** | `dist` | Observed `vite build` output (`dist/assets/...`) |
| **Node.js Runtime** | `20.x` (matches CI `.github/workflows/ci.yml`) or `24.x` (`@types/node ^24`) | [package.json](file:///C:/adrab/sadie1/package.json) |
| **SPA & API Routing** | `/api/*` routed to Serverless Functions in `api/`; `/((?!api/).*)` rewritten to `/index.html`; `cleanUrls: true` | [vercel.json](file:///C:/adrab/sadie1/vercel.json) |

### 3.2 Browser-Safe (`VITE_*`) vs Server-Only Environment Variables

#### Required Browser-Safe Variables (`VITE_*` Build/Client Scope — Zero Secrets)
| Variable | Value / Guidance | Scope |
| :--- | :--- | :--- |
| `VITE_SUPABASE_URL` | `https://uwbxalyhjroizaenjzcn.supabase.co` (staging) | Browser Auth client ([supabase.ts](file:///C:/adrab/sadie1/src/lib/supabase.ts)) |
| `VITE_SUPABASE_ANON_KEY` | Staging project Supabase anon/publishable key | Browser Auth client ([supabase.ts](file:///C:/adrab/sadie1/src/lib/supabase.ts)) |
| `VITE_API_BASE_URL` | `/api` | Frontend same-origin API prefix ([api.ts](file:///C:/adrab/sadie1/src/services/api.ts)) |

> **Never set in Vercel:** Keep `VITE_DEV_AUTH_TOKEN` **unset** (local dev only; `test-token-*` is rejected whenever `NODE_ENV=production`). Never put service-role keys, database URLs, worker secrets, or Gemini API keys into `VITE_*`.

#### Required Server-Only Variables (Mark Encrypted / Server-Only in Vercel)
| Variable | Required Value / Guidance | Security & Validation Role |
| :--- | :--- | :--- |
| `NODE_ENV` | `production` | Enforces fail-closed auth, strict CORS allowlist, Supabase Storage requirement, and Postgres mode. |
| `CORS_ALLOWED_ORIGINS` | Explicit comma-separated origin(s), e.g. `https://<app-domain>.vercel.app` (never `*`) | Required because browsers send `Origin` on same-origin `POST`/`PUT`/`PATCH`/`DELETE` calls ([error-handler.ts](file:///C:/adrab/sadie1/backend/middleware/error-handler.ts)). |
| `DB_DRIVER` | `postgres` | Routes API handlers to `PostgresDatabaseAdapter` over HTTPS PostgREST. |
| `SUPABASE_URL` | `https://uwbxalyhjroizaenjzcn.supabase.co` | Server-side Supabase Auth, PostgREST & Storage endpoint. |
| `SUPABASE_ANON_KEY` | Staging anon key | User-scoped Supabase Auth verification. |
| `SUPABASE_SERVICE_ROLE_KEY` | Staging service-role secret | Server-only Admin PostgREST & signed Storage URL generation ([client.ts](file:///C:/adrab/sadie1/backend/db/client.ts)). |
| `SUPABASE_STORAGE_BUCKET` | `case-files` | Private bucket holding clinical volumes & derived `.stl` meshes. |
| `STORAGE_PROVIDER` | `supabase` | Enforces private Supabase Storage (local disk forbidden in prod). |
| `STORAGE_PLAN_TIER` | `free` *(matches live `50 MB` / `52,428,800`-byte staging bucket ceiling)* | Aligns `getStorageLimits()` with the actual Supabase plan cap ([storage-service.ts](file:///C:/adrab/sadie1/backend/services/storage-service.ts)). |
| `STORAGE_SIGNING_SECRET` | Random 32+ char secret | Secondary internal token signing secret. |
| `IMAGING_WORKER_SECRET` | Exact match to Render worker `IMAGING_WORKER_SECRET` (`>= 24` chars) | Validates `POST /api/imaging/worker/claim` ([auth.ts](file:///C:/adrab/sadie1/backend/middleware/auth.ts)). |
| `GEMINI_API_KEY` | Server Gemini API key | Read only server-side by Copilot / LLM provider. |

#### Optional Server-Only Variables (Vercel Defaults Apply When Omitted)
| Variable | Default in Code | When to Set |
| :--- | :--- | :--- |
| `APP_VERSION` | `1.0.0` | Optional release version string surfaced in `meta.version` and `/api/health`. |
| `DATABASE_URL` | Unset (not used by PostgREST adapter at runtime) | Required only for CLI DB diagnostics (`db:check`) & migrations; leave local CA file paths (`PGSSLROOTCERT`, `DATABASE_SSL_CA_PATH`) **unset** in Vercel because local `.crt` paths do not exist inside Vercel serverless bundles. |
| `SUPABASE_TUS_ENDPOINT` | Auto-derived `https://<ref>.storage.supabase.co/storage/v1/upload/resumable` | Set only if using a Supabase custom domain or vanity URL. |
| `STORAGE_MAX_FILE_SIZE_BYTES` | `52428800` on `free` / `2147483648` on `pro` | Optional explicit ceiling (clamped to plan limit). |
| `STORAGE_RESUMABLE_THRESHOLD_BYTES` | `6291456` (`6 MB`) on `free` / `52428800` (`50 MB`) on `pro` | Controls when client switches from Signed PUT to TUS resumable chunks. |
| `GEMINI_MODEL` | `gemini-3.8-flash` | Override LLM model string if needed. |
| `GEMINI_TIMEOUT_MS` / `GEMINI_MAX_OUTPUT_TOKENS` / `GEMINI_MAX_RETRIES` | `90000` / `1024` / `2` | Optional server-side Gemini tuning ([env.ts](file:///C:/adrab/sadie1/backend/config/env.ts)). |
| `LIVE_GEMINI_TESTS` / `LIVE_STAGING_TESTS` / `LIVE_CLOUD_STORAGE_TESTS` | `false` | Always keep `false` in deployed environments. |

### 3.3 Supabase Dashboard & Gemini Verification Items
- **Supabase Authentication -> URL Configuration:** Add the exact deployed Vercel `https://<your-app>.vercel.app` URL to **Site URL** and **Redirect URLs**.
- **Supabase Storage (`case-files`):** Confirm `case-files` remains **Private** (`Public = false`, current `file_size_limit = 52428800` bytes / `50 MB`), CORS allows PUT/GET from the Vercel origin & Supabase TUS domain `https://uwbxalyhjroizaenjzcn.storage.supabase.co/storage/v1/upload/resumable`.
- **Service Worker ([public/sw.js](file:///C:/adrab/sadie1/public/sw.js)):** Already configured never to cache `/api/`, authenticated requests, or signed storage downloads, while caching built static `dist/` assets.

### 3.4 Future Plan for Large Volumetric CT Uploads (`> 50 MB`)
1. Upgrade the target Supabase project from Free (`50 MB` global bucket cap) to **Supabase Pro** (supports up to `500 GB` per object).
2. Raise `case-files` bucket `file_size_limit` in Supabase Storage to at least `2147483648` (`2 GB`) while keeping `public = false`.
3. Update Vercel `STORAGE_PLAN_TIER=pro` (optionally configuring `STORAGE_MAX_FILE_SIZE_BYTES=2147483648` and `STORAGE_RESUMABLE_THRESHOLD_BYTES=52428800` for TUS `6 MB` chunked uploads) and re-verify a synthetic `> 50 MB` TUS upload + signed worker download.
4. Ensure the Render worker is scaled to **Pro Plus (`8 GB RAM / 4 CPUs`)** or higher before enabling multi-hundred-megabyte full-skull datasets.

---

## Task 4 — Migration `009` Security & Architecture Review (`UNAPPLIED`)

Reviewed [backend/db/migrations/009_imaging_jobs.sql](file:///C:/adrab/sadie1/backend/db/migrations/009_imaging_jobs.sql) (SHA-256: `070697b6bb62ea6862ba2ff38d15ae12955a80916ced69ed817ea92d9d07aeec`) against [008_rls_security_hardening.sql](file:///C:/adrab/sadie1/backend/db/migrations/008_rls_security_hardening.sql) and [postgres-adapter.ts](file:///C:/adrab/sadie1/backend/db/postgres-adapter.ts):

| Security / Reliability Dimension | Review Verification & Hardening Applied in Unapplied `009` |
| :--- | :--- |
| **RLS Policies** | Row-level security enabled (`ALTER TABLE ... ENABLE ROW LEVEL SECURITY`). Reuses non-recursive helpers `public.can_access_case(case_id)`, `public.can_edit_case(case_id)`, and `public.is_data_admin()` from Migration `008`. No existing tables (`001`–`008`) are modified. |
| **Case Ownership & Shared Access** | Read (`SELECT`) allows owners, assigned `primary_surgeon_id`, `case_members`, Chief Surgeons, Data Admins, or `is_shared = TRUE`. Write (`INSERT`/`UPDATE`) requires `can_edit_case(case_id)` (`is_shared = TRUE` grants read-only visibility, never write access). Delete (`DELETE`) restricted to `is_data_admin()`. |
| **Worker & `anon` Permissions** | Explicit `REVOKE ALL ON public.imaging_processing_jobs FROM PUBLIC, anon;` prevents any unauthenticated PostgREST access. Server-side `service_role` routes execute claim, completion, and failure mutations after API-layer validation. |
| **Direct PostgREST Tampering & Completion-Token Protection** | During Task 4 review, identified that an `authenticated` case editor connecting directly through Supabase PostgREST (`VITE_SUPABASE_ANON_KEY`) could otherwise attempt to `INSERT` pre-succeeded jobs or `UPDATE` `completion_token_hash`, `result_contract_json`, `human_review_status`, or `result_persisted_at`, bypassing backend `501` clinical-score guardrails. Hardened unapplied `009` with `prevent_direct_imaging_job_tampering()` (`BEFORE INSERT OR UPDATE` `SECURITY DEFINER` trigger with `SET search_path = public`), blocking non-`service_role` direct PostgREST inserts outside initial `status = 'queued'` / `AUTOMATED_EXTRACTION_UNCONFIRMED` and blocking non-`service_role` updates to worker execution fields, token hashes, derived mesh FKs, and contracts. Additionally, API responses strip `completionTokenHash` in `ImagingJobsService.sanitizeJob()`. |
| **Job Claiming Concurrency** | `PostgresDatabaseAdapter.claimNextImagingJob()` selects queued or lease-expired (`lease_expires_at < now()`, `attempt_count < max_attempts`) candidates and uses optimistic conditional `UPDATE ... WHERE id = ... AND attempt_count = ... AND status IN ('queued', 'running')`, preventing two workers from claiming the same job attempt. |
| **Idempotency** | Enforced at DB level by `idx_imaging_jobs_case_idempotency` (`UNIQUE (case_id, idempotency_key) WHERE idempotency_key IS NOT NULL`) and at service level by `result_persisted_at` guard preventing duplicate `raw_radiological_observations` or `case_files` entries on callback replay. |
| **Retry Safety** | Bounded by `attempt_count < max_attempts` (default `3`), rejects retrying `succeeded` jobs (`409 Conflict`), clears stale `completion_token_hash` and `lease_expires_at` on failure/cancellation/retry (`'field' in patch` SQL nullification), and rotates a fresh 256-bit random `callbackToken` on each new claim. |

### Observed Verification After Final Migration `009` Hardening
- `npm.cmd run test:backend`: **196** tests — **192 passed**, **0 failed**, **4 skipped** (existing live cloud/Gemini/staging/RLS opt-in suites).
- `npm.cmd run lint`: **0 errors** (158 warnings).
- `npm.cmd run build`: **Passed** (`built in 2.68s`).

---

## Task 5 — Manual Deployment Checklist, Expected Outputs, Rollback & Blockers

> Execute steps in this exact order on **Staging (`sadie-staging1` / `uwbxalyhjroizaenjzcn`)** first, verify end-to-end, and only then promote to Production.

### Step 1 — Pre-Migration Logical Backup & Staging Connectivity Check
1. Verify local PostgreSQL TLS connectivity without printing credentials:
   ```powershell
   npm.cmd run db:check
   ```
   - **Expected Output:** `TLS Handshake: ENCRYPTED (verify-full)` and staging project ref `uwbxalyhjroizaenjzcn`.
2. Capture a fresh pre-009 logical dump using the verified Docker `postgres:17` `pg_dump` procedure documented in [PHASE_02A_STEP_06I_BACKUP_PROCEDURE.md](file:///C:/adrab/sadie1/reports/PHASE_02A_STEP_06I_BACKUP_PROCEDURE.md) before applying `009_imaging_jobs.sql`.

### Step 2 — Apply Unapplied Migration `009` to Staging (`uwbxalyhjroizaenjzcn` Only)
1. Run the controlled dry-run check first (verifies staging ref `uwbxalyhjroizaenjzcn`, strict TLS CA, and exact SHA-256 `070697b6bb62ea6862ba2ff38d15ae12955a80916ced69ed817ea92d9d07aeec`):
   ```powershell
   .\node_modules\.bin\tsx.cmd backend/scripts/apply-migration-009.ts
   ```
   - **Expected Output:** `MODE : DRY-RUN VERIFIED` with `SHA-256 Checksum : 070697b6bb62ea6862ba2ff38d15ae12955a80916ced69ed817ea92d9d07aeec`.
2. After explicit approval, execute the transactional staging runner (acquires advisory lock `847291009`, verifies `001`–`008` exist, runs inside `BEGIN; ... COMMIT;`, records `009` in `adrab_meta.migration_history`, and runs post-apply RLS/trigger/`anon` checks):
   ```powershell
   .\node_modules\.bin\tsx.cmd backend/scripts/apply-migration-009.ts --execute-staging-009
   ```
   - **Expected Output:** `RESULT : EXECUTED & COMMITTED (advisoryLock=true)` and `POST VERIFICATION` with `rlsEnabled: true`, `policyCount: 4`, `tamperingTriggerPresent: true`, `anonZeroPrivileges: true`, `historyRecordedCount: 9`.

### Step 3 — Build & Push Verified Container Image
1. Generate a strong worker shared secret locally (do not commit it):
   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
2. Build and verify readiness locally, then push `linux/amd64` image to your container registry (e.g., GHCR):
   ```powershell
   docker build --platform linux/amd64 -t ghcr.io/<org>/sadie-slicer-worker:5.12.4 -f worker/Dockerfile .
   docker run --rm ghcr.io/<org>/sadie-slicer-worker:5.12.4
   docker push ghcr.io/<org>/sadie-slicer-worker:5.12.4
   ```
   - **Expected Output:** Container readiness prints `"status": "READY"`, `"has_full_slicer_api": true`, `"slicer_version": "5.12.4"`.

### Step 4 — Deploy Frontend + API Backend on Vercel
1. Open **Vercel Dashboard -> Project Settings -> Build & Development Settings**:
   - Framework Preset: `Vite`
   - Build Command: `npm run build`
   - Output Directory: `dist`
   - Install Command: `npm ci`
2. Open **Vercel Dashboard -> Settings -> Environment Variables** and add all **Browser-Safe `VITE_*`** and **Server-Only** variables listed in Task 3 (using the exact `IMAGING_WORKER_SECRET` generated in Step 3, setting `CORS_ALLOWED_ORIGINS` to the exact Vercel origin, and keeping `VITE_DEV_AUTH_TOKEN` **unset**).
3. Update **Supabase Dashboard (`sadie-staging1`) -> Authentication -> URL Configuration** with the deployed Vercel `https://<domain>` URL.
4. Trigger Vercel Deployment (CLI `vercel --prod` or Git branch deploy).
5. Verify API health endpoint:
   ```powershell
   Invoke-RestMethod -Uri "https://<your-vercel-domain>/api/health"
   ```
   - **Expected Output:** `"status": "healthy"`, `database.connected: true`, `guardrails.clinicalEvaluation: "disabled_by_policy"`.

### Step 5 — Deploy Render Background Worker
1. Open **Render Dashboard -> New -> Background Worker -> Existing Image**:
   - Image URL: `ghcr.io/<org>/sadie-slicer-worker:5.12.4` (add registry credentials if private).
   - Instance Type: **Pro (`4 GB RAM / 2 CPU`)** (or `Pro Plus 8 GB` for large clinical MDCT datasets).
   - Docker Command: `python3 /app/worker/run_scan_job.py --poll-loop --poll-interval 5`
   - Environment Variables:
     - `SADIE_API_BASE_URL = https://<your-vercel-domain>/api`
     - `IMAGING_WORKER_SECRET = <exact matching 64-char secret>` (Secret)
     - `SADIE_WORKER_ID = render-slicer-staging-01`
2. Create service and inspect **Render Logs**:
   - **Expected Output:** Startup succeeds cleanly without `ERROR: Environment variable IMAGING_WORKER_SECRET must be set` or `HTTP 401`. No unhandled crashes while polling empty queue every 5s.

### Step 6 — Controlled Cloud Smoke Verification
1. Sign in via Supabase Auth (`https://<your-vercel-domain>/login`) with the synthetic staging clinician account.
2. Open a synthetic staging case -> upload a small de-identified synthetic `.nrrd` phantom -> click **Process 3D** (`surface_mirror_distance`).
3. Verify:
   - Status transitions `queued -> running -> succeeded`.
   - [ImagingViewer.tsx](file:///C:/adrab/sadie1/src/components/workspace/ImagingViewer.tsx) renders the extracted signed `.stl` bone surface and contralateral mirrored mesh + `AUTOMATED_EXTRACTION_UNCONFIRMED` metrics.
   - `Clinical Records` shows `pending_review` radiological observations for radiologist/surgeon verification.
   - Clicking `Run Analysis` confirms `HTTP 501 CLINICAL_GUARDRAIL_BLOCKED` (no clinical score synthesized).
   - Remove the synthetic smoke test files & case afterwards.

### Step 7 — Rollback Instructions
1. **Pause Worker First (Instant):** In Render Dashboard, **Suspend** the `sadie-slicer-worker` Background Worker to halt claiming/polling.
2. **Rollback Web/API (Instant):** In Vercel Dashboard -> **Deployments**, click **Promote to Production** on the previous healthy deployment.
3. **Rollback Migration `009` ONLY If Required (Database Additive Safe):** Because Migration `009` only adds `public.imaging_processing_jobs` and touches zero `001`–`008` tables/policies, leaving the table empty/unused has zero impact on existing functionality. To remove it completely only after confirming no needed records exist:
   ```sql
   BEGIN;
   DROP TRIGGER IF EXISTS trg_imaging_jobs_prevent_tampering ON public.imaging_processing_jobs;
   DROP FUNCTION IF EXISTS public.prevent_direct_imaging_job_tampering();
   DROP TABLE IF EXISTS public.imaging_processing_jobs;
   DELETE FROM adrab_meta.migration_history WHERE version = '009';
   COMMIT;
   ```

### Remaining Deployment Blockers
1. Operator approval & execution of Migration `009` on staging (`sadie-staging1`).
2. Operator pushing `sadie-slicer-worker:5.12.4` to an accessible container registry (GHCR / Docker Hub / GAR).
3. Manual configuration of Vercel, Render, and Supabase dashboard settings/secrets below.
4. Cloud staging smoke verification + post-009 multi-user RLS live verification (`LIVE_RLS_TESTS`).

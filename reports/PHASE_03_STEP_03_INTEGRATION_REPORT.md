# SADIE / ADRAB — Phase 03 Step 03: End-to-End Frontend, Backend, Storage & 3D Slicer Worker Integration Report

**Date:** 2026-12-28
**Branch:** `recovery/phase1-phase2a-integration`
**Predecessors:**
- [PHASE_03_STEP_01_SCANNER_AUDIT.md](file:///C:/adrab/sadie1/reports/PHASE_03_STEP_01_SCANNER_AUDIT.md)
- [PHASE_03_STEP_02_WORKER_IMPLEMENTATION_REPORT.md](file:///C:/adrab/sadie1/reports/PHASE_03_STEP_02_WORKER_IMPLEMENTATION_REPORT.md)

---

## 1. Executive Summary

Phase 03 Step 03 connected the SADI React workspace ([CaseWorkspace.tsx](file:///C:/adrab/sadie1/src/pages/CaseWorkspace.tsx), [ImagingViewer.tsx](file:///C:/adrab/sadie1/src/components/workspace/ImagingViewer.tsx), [RunAnalysisModal.tsx](file:///C:/adrab/sadie1/src/components/cases/RunAnalysisModal.tsx)), Vercel/Node backend API ([imaging-jobs-service.ts](file:///C:/adrab/sadie1/backend/services/imaging-jobs-service.ts), [storage-service.ts](file:///C:/adrab/sadie1/backend/services/storage-service.ts)), and containerized headless 3D Slicer worker ([run_scan_job.py](file:///C:/adrab/sadie1/worker/run_scan_job.py)) into an authenticated, idempotent, asynchronous imaging extraction pipeline:

- **Worker Communication Choice:** Pull-based authenticated polling (`POST /api/imaging/worker/claim` authenticated with `IMAGING_WORKER_SECRET`) combined with short-lived signed download URLs, short-lived signed derived-mesh PUT upload URLs, and a single-attempt scoped `callbackToken` (hashed at rest with SHA-256). The worker container exposes **zero public inbound ports** and never receives `SUPABASE_SERVICE_ROLE_KEY`.
- **Pre-Op & Post-Op Linkage:** Uploaded volumetric files (`.dcm`, `.dicom`, `.nrrd`, `.nhdr`, `.nii`, `.nii.gz`) can be queued individually by epoch (`pre_op`, `post_op`, `baseline`, `followup`) with optional paired baseline (`secondaryFileId`) linkage.
- **Clinical Guardrails & Authentic UI Telemetry Preserved:** `POST /api/cases/:id/analyze` stays strictly blocked (`501 CLINICAL_GUARDRAIL_BLOCKED`), simulated `setTimeout` clinical scoring progress and fake `"94.6%"` / `"ANS dev: 2.1mm"` mock labels were removed from [RunAnalysisModal.tsx](file:///C:/adrab/sadie1/src/components/cases/RunAnalysisModal.tsx), [CaseWorkspace.tsx](file:///C:/adrab/sadie1/src/pages/CaseWorkspace.tsx), and [ImagingViewer.tsx](file:///C:/adrab/sadie1/src/components/workspace/ImagingViewer.tsx), and extracted Slicer metrics (`AUTOMATED_EXTRACTION_UNCONFIRMED`) persist into `raw_radiological_observations` (`pending_review`) alongside signed STL rendering via [BinaryStlCanvas.tsx](file:///C:/adrab/sadie1/src/components/workspace/BinaryStlCanvas.tsx).
- **Important Deployment Boundary:** Database Migration `009_imaging_jobs.sql` remains **unapplied** pending approval, and live cloud staging Supabase + deployed cloud container runner execution has **not** been tested yet (verified locally against SQLite + local signed storage + live `sadie-slicer-worker:5.12.4` Docker container).

---

## 2. Exact Files Created and Modified

| File | Action | Summary of Changes |
| :--- | :--- | :--- |
| [009_imaging_jobs.sql](file:///C:/adrab/sadie1/backend/db/migrations/009_imaging_jobs.sql) | Modified (still **UNAPPLIED**) | Added `secondary_file_id`, `scan_epoch`, `worker_id`, `attempt_count`, `max_attempts`, `idempotency_key`, `completion_token_hash`, `lease_expires_at`, `result_persisted_at`, and partial unique index `idx_imaging_jobs_case_idempotency` without touching `001`–`008` or RLS rules. |
| [database.ts](file:///C:/adrab/sadie1/backend/types/database.ts) | Modified | Added `ImagingJobRecord`, `ClaimImagingJobInput`, and 6 `IDatabaseAdapter` imaging job methods. |
| [index.ts](file:///C:/adrab/sadie1/src/types/index.ts) | Modified | Added UI-safe `ImagingJob`, `ImagingEvidenceContract`, `ImagingJobType`, `ImagingJobStatus`, `ImagingScanEpoch`, `ImagingHumanReviewStatus`. |
| [env.ts](file:///C:/adrab/sadie1/backend/config/env.ts) & [.env.example](file:///C:/adrab/sadie1/.env.example) | Modified | Added server-only `IMAGING_WORKER_SECRET` and `IMAGING_WORKER_WEBHOOK_URL` validation and explicit `getClientSafeEnv()` leak guard. |
| [cases-db.ts](file:///C:/adrab/sadie1/backend/db/cases-db.ts) | Modified | Added SQLite `imaging_processing_jobs` table, atomic `BEGIN IMMEDIATE` `claimNextImagingJob`, and `'field' in patch` nullable column clearing. |
| [postgres-adapter.ts](file:///C:/adrab/sadie1/backend/db/postgres-adapter.ts) | Modified | Added PostgreSQL/PostgREST `imaging_processing_jobs` methods with optimistic attempt-count locking on claim and nullable patch clearing. |
| [auth.ts](file:///C:/adrab/sadie1/backend/middleware/auth.ts) | Modified | Added `resolveImagingWorkerSecret()`, `authenticateWorkerRequest()`, `hashCallbackToken()`, and `verifyCallbackTokenHash()` using timing-safe SHA-256 comparison. |
| [storage-service.ts](file:///C:/adrab/sadie1/backend/services/storage-service.ts) | Modified | Added `generateWorkerSignedDownloadUrl()`, `createWorkerDerivedUploadSession()`, and `confirmWorkerDerivedUpload()` for short-lived signed worker transfers. |
| [imaging-jobs-service.ts](file:///C:/adrab/sadie1/backend/services/imaging-jobs-service.ts) | Created | Enforces RBAC, volumetric extension checks, active/idempotency deduplication, scoped single-attempt lease tokens, recursive clinical-score blocking (`501`), schema validation, idempotent replay handling, retry caps, and `raw_radiological_observations` (`pending_review`) persistence. |
| [api/cases/[id]/imaging/jobs/index.ts](file:///C:/adrab/sadie1/api/cases/%5Bid%5D/imaging/jobs/index.ts) | Created | `GET` (list jobs) & `POST` (queue job). |
| [api/cases/[id]/imaging/jobs/[jobId]/index.ts](file:///C:/adrab/sadie1/api/cases/%5Bid%5D/imaging/jobs/%5BjobId%5D/index.ts) | Created | `GET` (job detail) & `DELETE` (cancel job + revoke active lease). |
| [api/cases/[id]/imaging/jobs/[jobId]/retry.ts](file:///C:/adrab/sadie1/api/cases/%5Bid%5D/imaging/jobs/%5BjobId%5D/retry.ts) | Created | `POST` (retry `failed`/`cancelled`/expired-lease job; rejects `succeeded`). |
| [api/cases/[id]/imaging/jobs/[jobId]/complete.ts](file:///C:/adrab/sadie1/api/cases/%5Bid%5D/imaging/jobs/%5BjobId%5D/complete.ts) | Created | `POST` (worker submits validated contract + derived `.stl` upload refs with scoped `callbackToken`). |
| [api/cases/[id]/imaging/jobs/[jobId]/fail.ts](file:///C:/adrab/sadie1/api/cases/%5Bid%5D/imaging/jobs/%5BjobId%5D/fail.ts) | Created | `POST` (worker reports redacted error with scoped `callbackToken`). |
| [api/imaging/worker/claim.ts](file:///C:/adrab/sadie1/api/imaging/worker/claim.ts) | Created | `POST` (authenticated worker claims queued job + receives signed URLs). |
| [dev-server.ts](file:///C:/adrab/sadie1/backend/dev-server.ts) | Modified | Registered all 6 imaging/worker routes and fixed `vRes.send()` so `Buffer` responses stream raw binary bytes instead of `JSON.stringify` (`{"type":"Buffer",...}`). |
| [run_scan_job.py](file:///C:/adrab/sadie1/worker/run_scan_job.py) | Modified | Added `--poll-once` / `--poll-loop`, `--api-base-url`, `--worker-secret-env`, relative URL resolution, derived `.stl` HTTP PUT upload, and `/complete` & `/fail` callbacks. |
| [api.ts](file:///C:/adrab/sadie1/src/services/api.ts) | Modified | Added `getImagingJobs`, `createImagingJob`, `getImagingJob`, `retryImagingJob`, and `cancelImagingJob`. |
| [RunAnalysisModal.tsx](file:///C:/adrab/sadie1/src/components/cases/RunAnalysisModal.tsx) | Modified | Removed simulated 5-step `setTimeout` progress and fake `94.6%` score card; displays live `501` governance lock notice and real 3D Slicer job queueing (`pre_op`/`post_op`). |
| [BinaryStlCanvas.tsx](file:///C:/adrab/sadie1/src/components/workspace/BinaryStlCanvas.tsx) | Created | Zero-dependency client-side binary `.stl` parser & rotatable `<canvas>` 3D mesh renderer fed by in-memory signed URL fetches. |
| [ImagingViewer.tsx](file:///C:/adrab/sadie1/src/components/workspace/ImagingViewer.tsx) | Modified | Removed hardcoded `ANS (dev: 2.1mm)` / `24.6mm` / `Voxel: 0.38mm³` / `CAD/CAM Splint Registered` placeholders; fetches short-lived signed `.stl`/raster assets and renders real returned Slicer metrics & job status. |
| [CaseWorkspace.tsx](file:///C:/adrab/sadie1/src/pages/CaseWorkspace.tsx) | Modified | Added `imagingJobs` loading, 3s polling while jobs are `queued`/`running`, real quality audit & job queue panels in Overview, and `Process 3D` + epoch selector in Imaging Files tab. |
| [imaging-jobs-integration.test.ts](file:///C:/adrab/sadie1/backend/tests/imaging-jobs-integration.test.ts) | Created | Full API/service integration test suite covering auth, cross-surgeon isolation, signed URLs, guardrails, retries, and idempotent replay. |
| [test_surface_mirror_distance.py](file:///C:/adrab/sadie1/tests/test_surface_mirror_distance.py) | Modified | Added Python tests for pull-worker HTTP claim helper, URL resolution, and contract epoch mapping. |

---

## 3. Architecture & API Endpoints

### 3.1 Control & Data Flow
1. **Enqueue (`Browser -> Vercel/Node Backend -> DB`):** Authenticated surgeon/editor selects an uploaded pre-op or post-op volumetric scan (optionally paired with a secondary baseline scan) in [CaseWorkspace.tsx](file:///C:/adrab/sadie1/src/pages/CaseWorkspace.tsx) or [RunAnalysisModal.tsx](file:///C:/adrab/sadie1/src/components/cases/RunAnalysisModal.tsx) and calls `POST /api/cases/:id/imaging/jobs`. Backend validates `CasesService.canUpdateCase`, volumetric extension, and idempotency/active duplicates, storing status `queued`.
2. **Claim (`Docker Slicer Worker -> Backend -> Storage Signing`):** Isolated container worker calls `POST /api/imaging/worker/claim` with `Authorization: Bearer <IMAGING_WORKER_SECRET>`. Backend atomically sets `status='running'`, increments `attempt_count`, generates a 32-byte random single-attempt `callbackToken` (persisting only its SHA-256 `completion_token_hash` and 15-min `lease_expires_at`), and issues short-lived signed GET URLs + short-lived signed `.stl` PUT upload sessions.
3. **Process & Callback (`Worker -> Storage & Backend`):** Worker downloads source scan over signed URL, verifies SHA-256, runs headless 3D Slicer `5.12.4` (`inspect_ct_volume.py`, `export_bone_surface.py`, `surface_mirror_distance.py`), PUTs derived binary `.stl` meshes to signed upload URLs, and submits `POST /api/cases/:id/imaging/jobs/:jobId/complete` with `Authorization: Bearer <callbackToken>`.
4. **Idempotent Persistence (`Backend -> Storage & DB`):** Backend verifies `callbackToken`, blocks any clinical outcome/score keys (`501`), enforces `AUTOMATED_EXTRACTION_UNCONFIRMED`, confirms derived `.stl` files in `case_files`, creates `pending_review` rows in `raw_radiological_observations` (gated by `resultPersistedAt`), and marks the job `succeeded`.
5. **UI Viewing (`Browser`):** [CaseWorkspace.tsx](file:///C:/adrab/sadie1/src/pages/CaseWorkspace.tsx) polls active jobs every `3s`, refreshes `files` and `radiologyObservations` on completion, and [ImagingViewer.tsx](file:///C:/adrab/sadie1/src/components/workspace/ImagingViewer.tsx) loads signed `.stl` / raster URLs into memory only for interactive 3D inspection alongside returned measurements and `image_quality_audit`.

### 3.2 Endpoints Added

| Method & Path | Auth Model | Purpose |
| :--- | :--- | :--- |
| `GET /api/cases/:id/imaging/jobs` | User JWT + `canViewCase` | List sanitized imaging jobs (token hashes omitted). |
| `POST /api/cases/:id/imaging/jobs` | User JWT + `canUpdateCase` | Create `queued` job with idempotency & format validation. |
| `GET /api/cases/:id/imaging/jobs/:jobId` | User JWT + `canViewCase` | Get status and returned evidence contract. |
| `DELETE /api/cases/:id/imaging/jobs/:jobId` | User JWT + `canUpdateCase` | Cancel `queued`/`running` job & revoke active lease token. |
| `POST /api/cases/:id/imaging/jobs/:jobId/retry` | User JWT + `canUpdateCase` | Re-queue `failed`/`cancelled`/lease-expired job up to `max_attempts`. |
| `POST /api/imaging/worker/claim` | `Bearer IMAGING_WORKER_SECRET` | Claim next queued job + issue signed storage URLs & `callbackToken`. |
| `POST /api/cases/:id/imaging/jobs/:jobId/complete` | Scoped `callbackToken` | Validate & persist contract + derived `.stl` + observations idempotently. |
| `POST /api/cases/:id/imaging/jobs/:jobId/fail` | Scoped `callbackToken` | Record sanitized error (`?[REDACTED]` query stripping) & revoke token. |

---

## 4. Database Review & Dependencies (`009_imaging_jobs.sql`)

- Reviewed [009_imaging_jobs.sql](file:///C:/adrab/sadie1/backend/db/migrations/009_imaging_jobs.sql): **Not applied** to any database. Existing migrations `001`–`008` and all Migration `008` RLS policies remain untouched.
- Additions made inside unapplied `009_imaging_jobs.sql`:
  - `secondary_file_id` (`REFERENCES public.case_files(id) ON DELETE SET NULL`) & `scan_epoch` (`pre_op | post_op | baseline | followup`) to connect pre-op and post-op volumes.
  - `worker_id`, `attempt_count`, `max_attempts`, `idempotency_key`, `completion_token_hash`, `lease_expires_at`, `result_persisted_at`, and `idx_imaging_jobs_case_idempotency` unique index so worker claims, timeouts, retries, and duplicate completion callbacks are safe under concurrency.
- **Additional Staging/Production DB Dependencies Before Cloud Go-Live:**
  1. Review and apply `009_imaging_jobs.sql` via controlled migration runner against staging PostgreSQL.
  2. Configure `STORAGE_PLAN_TIER=pro` on Supabase/backend when real volumetric MDCT/CBCT archives exceed the `50 MB` free-tier ceiling.
  3. Notice `public.case_files.file_type` CHECK in `001_initial_schema.sql` permits `('dicom', 'mesh_stl', 'mesh_obj', 'photograph', 'report_pdf', 'other')`; both [postgres-adapter.ts](file:///C:/adrab/sadie1/backend/db/postgres-adapter.ts) and `confirm_file_upload_atomic` in `008_rls_security_hardening.sql` already map `.nrrd`/`.vtk` safely to `'other'`, so no change to `001` or `008` is needed.
  4. Optional future hardening once `009` is applied: add a PostgreSQL `claim_imaging_job_atomic(...)` `SECURITY DEFINER` RPC (similar to `confirm_file_upload_atomic`) if multi-worker contention grows high, though `PostgresDatabaseAdapter.claimNextImagingJob()` already uses optimistic conditional `attempt_count` matching.

---

## 5. Verification Results (Observed After Final Edits)

### 5.1 Live Docker Container <-> Backend API Integration Run (`sadie-slicer-worker:5.12.4`)
- **Command:** Temporary `createDevApiServer()` on `0.0.0.0:<ephemeralPort>` (SQLite + local signed storage) + synthetic asymmetric NRRD phantom uploaded via `POST /api/cases/:id/files` + `docker run --rm --add-host=host.docker.internal:host-gateway sadie-slicer-worker:5.12.4 python3 /app/worker/run_scan_job.py --poll-once --api-base-url http://host.docker.internal:<port>/api ...`
- **Result (`E2E_DOCKER_EXIT=0`, `19s`):**
  - `dockerStatus: "SUCCEEDED"`
  - `jobStatus: "succeeded"`, `attemptCount: 1`, `pipelineVersion: "slicer-5.12.4"`
  - `humanReviewStatus: "AUTOMATED_EXTRACTION_UNCONFIRMED"`
  - Derived meshes persisted in `case_files` (`caseFilesCount: 3`, non-null `outputMeshFileId` & `mirroredMeshFileId`)
  - Extracted measurements returned & schema-validated (`measurementsCount: 3`, `SKELETAL_SURFACE_DISTANCE_MSD: 0.0034 MILLIMETERS`, `95% CI [0.0032, 0.0036]`)
  - Raw radiological observations persisted (`observationsCreated: 3`, `firstObservationStatus: "pending_review"`).

### 5.2 Automated Regression Suites
| Suite | Command | Exact Result |
| :--- | :--- | :--- |
| Python unit & worker contract suite | `.\.venv\Scripts\python.exe -m unittest discover -s tests -v` | **PASSED** (`Ran 102 tests in 1.128s`, `PY_UNIT_EXIT=0`). |
| TypeScript backend suite (includes [imaging-jobs-integration.test.ts](file:///C:/adrab/sadie1/backend/tests/imaging-jobs-integration.test.ts)) | `npm.cmd run test:backend` | **PASSED (offline/mocked & local server suites)** — `196` total: `192` pass, `0` fail, `4` skipped (`TS_BACKEND_EXIT=0`). |
| Linter (`oxlint`) | `npm.cmd run lint` | **PASSED** (`0` errors, `158` warnings, `LINT_EXIT=0`). |
| TypeScript & Vite production build | `npm.cmd run build` | **PASSED** (`built in 3.66s`, `BUILD_EXIT=0`). |

### 5.3 Explicitly Skipped / Not Yet Tested In Cloud
The 4 skipped TypeScript tests remain disabled by `LIVE_*=false` configuration flags:
1. `Live Gemini API Smoke Test (LIVE_GEMINI_TESTS=true)`
2. `Live Supabase PostgREST Multi-User RLS Isolation`
3. `Supabase Staging Live Integration (10 Checks)`
4. `Supabase Storage Cloud Integration`

**Not claimed in this report:** Live cloud Supabase PostgreSQL job persistence (requires Migration `009` applied), live cloud worker deployment on Cloud Run / ECS / Fly, and validation against real human clinical CT/CBCT studies.

---

## 6. Security Findings & Fixes During Integration Testing

1. **Fixed Binary Download Corruption in Local Dev Server ([dev-server.ts](file:///C:/adrab/sadie1/backend/dev-server.ts#L69-L73)):** `vRes.send()` previously called `JSON.stringify(data)` on non-string values including `Buffer`, corrupting binary `.nrrd` and `.stl` downloads into JSON objects during local runs. Fixed by checking `typeof data === 'string' || Buffer.isBuffer(data)`.
2. **Fixed Nullable Token Revocation Bug in DB Adapters ([cases-db.ts](file:///C:/adrab/sadie1/backend/db/cases-db.ts#L2464-L2499), [postgres-adapter.ts](file:///C:/adrab/sadie1/backend/db/postgres-adapter.ts#L1648-L1658)):** Passing `{ completionTokenHash: undefined }` previously skipped the SQL `UPDATE` clause, allowing stale failed-attempt callback tokens to pass hash verification. Switched update field guards to `'field' in patch` so token hashes and leases are explicitly set to `NULL` on failure, cancellation, or retry.
3. **Verified Controls:** Unauthenticated `/imaging/jobs` (`401`), cross-surgeon case isolation (`403`), clinical user token rejection on `/api/imaging/worker/claim` (`401`), query-string redaction in failed worker errors (`?[REDACTED]`), `501` blocking on clinical score leakage inside worker payloads, and idempotent replay suppression (`observationsCreatedCount: 0` on replay).

---

## 7. Remaining Deployment Blockers

1. **Apply Migration `009` (`backend/db/migrations/009_imaging_jobs.sql`) to Staging Database:** Requires explicit approval and execution following controlled backup & TLS verification procedures.
2. **Deploy Container Worker (`sadie-slicer-worker:5.12.4`) to Container Cloud Runtime:** Configure private/outbound-only runner (e.g., Cloud Run Jobs/Service, ECS Fargate, or Fly Machine) with `IMAGING_WORKER_SECRET` and `SADIE_API_BASE_URL` env vars (matching Vercel API `IMAGING_WORKER_SECRET`).
3. **Supabase Tier for Large Scans:** Verify staging/production uses `STORAGE_PLAN_TIER=pro` for volumetric CT archives exceeding `50 MB`.
4. **Live Cloud E2E & Clinical Validation:** Run end-to-end staging test (Vercel API + Supabase Storage signed PUT/GET + deployed worker container + `LIVE_RLS_TESTS` multi-user isolation on `imaging_processing_jobs`), followed by clinical validation on de-identified CT benchmark studies.

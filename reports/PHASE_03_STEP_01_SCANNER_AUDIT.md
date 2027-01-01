# SADIE / ADRAB — Phase 03 Step 01: 3D Slicer, Imaging Pipeline & Scanner Architecture Audit

- **Date:** `2026-12-28`
- **Repository:** `C:\adrab\sadie1` (`https://github.com/sadiyasyed28/sadie1.git`, branch `recovery/phase1-phase2a-integration`)
- **Audit Mode:** Strictly read-only. No source code, database schemas, migrations, `.env`, or deployment configurations were modified.

---

## Executive Summary

The repository contains a well-designed **contract, guardrail, and persistence foundation** across Python schemas, TypeScript APIs, Supabase Storage (`case-files`), PostgreSQL RLS-hardened tables, and React workspace views—but **end-to-end automated 3D scan processing is not yet connected or operational**:

1. **Slicer Runtime Absent on Host & CI:** Probing [scripts/slicer/slicer_launcher.py](file:///c:/adrab/sadie1/scripts/slicer/slicer_launcher.py) with `--check-environment` returned `MISSING_SLICER` (exit `1`), and scanning `C:\Program Files*` / `C:\Users\sadiy\AppData\Local*` found no 3D Slicer installation. Both Slicer scripts currently fall back to `ENVIRONMENT_INDEPENDENT_STUB` when `import slicer` is unavailable.
2. **Core Quantitative Registration Script Missing:** [src/imaging_pipeline_adapter.py](file:///c:/adrab/sadie1/src/imaging_pipeline_adapter.py) references `"src/slicer_scripts/adrab_surface_mirror_distance.py"`, which **does not exist**. Only initial inspection ([scripts/slicer/inspect_ct_volume.py](file:///c:/adrab/sadie1/scripts/slicer/inspect_ct_volume.py)) and provisional threshold mesh export ([scripts/slicer/export_bone_surface.py](file:///c:/adrab/sadie1/scripts/slicer/export_bone_surface.py)) exist.
3. **Frontend Viewer & Analysis Trigger Are Disconnected from Real Scans:** [ImagingViewer.tsx](file:///c:/adrab/sadie1/src/components/workspace/ImagingViewer.tsx) renders hardcoded inline SVGs (zero real DICOM/NRRD/STL decoding), while [RunAnalysisModal.tsx](file:///c:/adrab/sadie1/src/components/cases/RunAnalysisModal.tsx) animates simulated step labels before hitting `POST /api/cases/:id/analyze` ([analyze.ts](file:///c:/adrab/sadie1/api/cases/[id]/analyze.ts)), which intentionally blocks execution with HTTP `501` (`GuardrailBlockedError`).
4. **Heavy Processing Cannot Run on Vercel Serverless:** Vercel imposes a `4.5 MB` serverless body limit and short HTTP timeouts without a 3D Slicer/VTK runtime; an **asynchronous containerized worker** decoupled via job queue + signed Supabase Storage URLs is required.

---

## 1. Existing Scanner & Imaging Functionality (Verified Working)

### 1.1 3D Slicer Scripts & Headless Launcher (`scripts/slicer/`)
- **[scripts/slicer/slicer_launcher.py](file:///c:/adrab/sadie1/scripts/slicer/slicer_launcher.py):** Implements multi-tier Slicer binary discovery (`--slicer-exe`, `SLICER_PATH`/`SLICER_EXECUTABLE`/`SLICER_HOME`, `PATH`, AppData/ProgramFiles globs), `--check-environment` diagnostics probing `slicer.app.applicationVersion`, `slicer.mrmlScene`, and `vtk`, plus headless script invocation (`Slicer.exe --no-splash --no-main-window --python-script` or `PythonSlicer.exe`) with timeout capture.
- **[scripts/slicer/inspect_ct_volume.py](file:///c:/adrab/sadie1/scripts/slicer/inspect_ct_volume.py):** Validates pseudonymous `CASE-...` IDs, prevents overwriting source scans, extracts dimensions, voxel spacing, origin, HU scalar range, and direction matrix when running inside Slicer (`slicer.util.loadVolume`), flags slice thickness `<= 1.0 mm`, and emits `ENVIRONMENT_INDEPENDENT_STUB` metadata outside Slicer without PHI or outcome grades.
- **[scripts/slicer/export_bone_surface.py](file:///c:/adrab/sadie1/scripts/slicer/export_bone_surface.py):** Performs provisional HU thresholding (`vtk.vtkImageThreshold` + `vtkMRMLSegmentationNode.CreateClosedSurfaceRepresentation()`) inside Slicer, rejects empty segmentations, exports binary `.vtk` via `vtkPolyDataWriter`, and tags every output `AUTOMATED_EXTRACTION_UNCONFIRMED` + `usable_for_standalone_clinical_scoring: false`.

### 1.2 Evidence Output Schema & Python Evaluation Services (`schemas/`, `src/`)
- **[schemas/imaging_evidence_output.schema.json](file:///c:/adrab/sadie1/schemas/imaging_evidence_output.schema.json):** Draft 2020-12 JSON Schema (`contract_version: "1.0.0"`) enforcing pseudonymous IDs (`^CASE-[A-Z0-9]{4,12}$`), modalities, anatomical regions, de-identified `study_metadata`, `technical_parameters`, `image_quality_audit` (`usable_for_3d_mirroring`, `unusable_reason_codes`), granular `measurements` (`SKELETAL_SURFACE_DISTANCE_RMSD`, `ORBITAL_VOLUME_DELTA`, etc. with canonical SI units, `uncertainty_margin`, `quality_flag`, `CANON-*` evidence anchors), `provenance`, `human_review_status`, and `additionalProperties: false`.
- **[src/imaging_pipeline_adapter.py](file:///c:/adrab/sadie1/src/imaging_pipeline_adapter.py):** Implements `ImagingPipelineAdapter.validate_and_normalize()`, rejecting leaked clinical outcome keys (`final_grade`, `outcome_score`, `pass_fail_status`, `surgical_success`, `clinical_grade`, `clinical_recommendation`, `revision_indicated`), unit mismatches, null measurements without explicit unmeasurable flags, and invalid `CASE-*` patterns deterministically.
- **[src/treatment_outcome_evaluator.py](file:///c:/adrab/sadie1/src/treatment_outcome_evaluator.py) & [src/surgical_complexity_evaluator.py](file:///c:/adrab/sadie1/src/surgical_complexity_evaluator.py):** Deterministic Python rule engines evaluating 8 outcome domains / 9 complexity criteria independently without composite grades, consuming `schemas/treatment_outcome_case.schema.json` and [data/phase_05_candidate_rubric.csv](file:///c:/adrab/sadie1/data/phase_05_candidate_rubric.csv) (`RUB-CRIT-*` criteria).
- **[schemas/immediate_postop_observation.schema.json](file:///c:/adrab/sadie1/schemas/immediate_postop_observation.schema.json) & [schemas/immediate_postop_assessment_record.schema.json](file:///c:/adrab/sadie1/schemas/immediate_postop_assessment_record.schema.json):** Attributed non-scoring postoperative trauma observation schemas.

### 1.3 Backend APIs, Storage & Database Persistence (`api/`, `backend/`)
- **Private Imaging Storage (`case-files` bucket):**
  - [backend/services/storage-service.ts](file:///c:/adrab/sadie1/backend/services/storage-service.ts), [api/cases/[id]/files/upload-url.ts](file:///c:/adrab/sadie1/api/cases/[id]/files/upload-url.ts), and [api/cases/[id]/files/confirm.ts](file:///c:/adrab/sadie1/api/cases/[id]/files/confirm.ts) support small buffered uploads (`<= 4.5 MB` via `api/cases/[id]/files/index.ts`), direct signed PUT uploads, and TUS resumable uploads (`resolveSupabaseTusEndpoint`), backed by `public.file_upload_sessions`, `public.case_files`, SHA-256 tracking, and `confirm_file_upload_atomic` RPC ([007_storage_and_atomic_transactions.sql](file:///c:/adrab/sadie1/backend/db/migrations/007_storage_and_atomic_transactions.sql)).
  - [api/cases/[id]/files/[fileId]/sign.ts](file:///c:/adrab/sadie1/api/cases/[id]/files/[fileId]/sign.ts) & `download.ts` issue time-limited signed download URLs gated by case access control.
- **Raw Radiological Observations & Verification:**
  - [backend/services/clinical-records-service.ts](file:///c:/adrab/sadie1/backend/services/clinical-records-service.ts), [api/cases/[id]/clinical/radiology/index.ts](file:///c:/adrab/sadie1/api/cases/[id]/clinical/radiology/index.ts), and [api/cases/[id]/clinical/radiology/[obsId]/verify.ts](file:///c:/adrab/sadie1/api/cases/[id]/clinical/radiology/[obsId]/verify.ts) persist `public.raw_radiological_observations` ([003_raw_clinical_records.sql](file:///c:/adrab/sadie1/backend/db/migrations/003_raw_clinical_records.sql)) linked to `imaging_file_id`, `observation_source`, `observation_method`, numeric `measurement_value`/`measurement_unit`, `epistemic_state`, and clinician verification (`Radiologist`, `Chief Surgeon`, `Attending Surgeon`).
- **Case Measurements & RLS Security:**
  - `public.case_measurements` ([001_initial_schema.sql](file:///c:/adrab/sadie1/backend/db/migrations/001_initial_schema.sql), extended in [006_schema_parity_and_operational_sync.sql](file:///c:/adrab/sadie1/backend/db/migrations/006_schema_parity_and_operational_sync.sql)) persists `MeasurementItem[]` via [postgres-adapter.ts](file:///c:/adrab/sadie1/backend/db/postgres-adapter.ts) & `cases-db.ts`.
  - Staging database `sadie-staging1` (`uwbxalyhjroizaenjzcn`) has Migration `008` ([008_rls_security_hardening.sql](file:///c:/adrab/sadie1/backend/db/migrations/008_rls_security_hardening.sql)) applied with strict case-scoped RLS and `confirm_file_upload_atomic` execute restrictions.
- **Reference Rubric & Guardrails:**
  - [backend/services/knowledge-rubric-service.ts](file:///c:/adrab/sadie1/backend/services/knowledge-rubric-service.ts) exposes read-only `knowledge_documents`, `rubric_criteria`, and `rubric_versions`; [api/cases/[id]/analyze.ts](file:///c:/adrab/sadie1/api/cases/[id]/analyze.ts) strictly blocks automated outcome grading (`501 GuardrailBlockedError`).

### 1.4 Frontend Imaging Workflow (`src/`)
- **[src/pages/CaseWorkspace.tsx](file:///c:/adrab/sadie1/src/pages/CaseWorkspace.tsx) & [src/services/api.ts](file:///c:/adrab/sadie1/src/services/api.ts):** File upload tab (`api.uploadFile`) executes format checks, buffered small-file upload (`<= 4.5 MB`), and signed PUT / `tus-js-client` direct upload (`> 4.5 MB`) + confirmation, plus signed download (`api.getSignDownloadUrl`) and deletion.
- **[src/components/workspace/ClinicalRecordsPanel.tsx](file:///c:/adrab/sadie1/src/components/workspace/ClinicalRecordsPanel.tsx):** Allows recording raw radiological observations linked to uploaded `CaseFile` IDs and verifying/refuting/amending observations via `PATCH /api/cases/:id/clinical/radiology/:obsId/verify`.

### 1.5 Observed Test Baseline (Verified Read-Only in Current Session)
- **Python Test Suite (`.\.venv\Scripts\python.exe -m unittest discover -s tests -v`):** **`96` tests passed (`OK` in `0.415s`)**, including `test_slicer_scripts.py`, `test_phase_07c_slicer_verification.py`, `test_imaging_pipeline_adapter.py`, `test_treatment_outcome_evaluator.py`, and `test_surgical_complexity_evaluator.py`. *(Note: Slicer scripts ran in `ENVIRONMENT_INDEPENDENT_STUB` mode because Slicer is absent.)*
- **Backend TypeScript Suite (`npm run test:backend`, observed before audit):** **`186` passed, `0` failed, `4` skipped** (`190` total; skipped tests are live-gated cloud/Gemini/RLS suites).
- **CI Workflow ([.github/workflows/ci.yml](file:///c:/adrab/sadie1/.github/workflows/ci.yml)):** Runs `npm ci`, `npm run lint`, and `npm run build` on Node 20 only (does **not** run `test:backend`, Python tests, or Slicer checks).

---

## 2. Incomplete, Missing, or Mismatched Functionality

| Layer | Gap / Defect | Exact Location & Evidence |
| --- | --- | --- |
| **3D Slicer Runtime** | No Slicer installation present in current environment (`MISSING_SLICER`). | `scripts/slicer/slicer_launcher.py` (`--check-environment` returned exit `1`). |
| **Registration & Measurement Script** | Contralateral mid-sagittal mirroring, ICP surface registration, MSD/RMSD, and orbital volume calculation scripts do **not** exist. Adapter points to missing path `src/slicer_scripts/adrab_surface_mirror_distance.py`. | `src/imaging_pipeline_adapter.py:365`, `scripts/slicer/` directory only has 3 scripts. |
| **CT Inspection Contract Mismatch** | `inspect_ct_volume.py` computes `direction_matrix` but omits it from `quality_audit`, hardcodes `reconstruction_kernel: "UNKNOWN_PRE_HEADER_AUDIT"` and `gantry_tilt_degrees: 0.0`, and does not emit full `ImagingEvidenceOutputContract` (`contract_version`, `study_metadata`, `provenance`, `measurements`). | `scripts/slicer/inspect_ct_volume.py:67-105` vs `schemas/imaging_evidence_output.schema.json`. |
| **File Format & Constraint Mismatches** | `export_bone_surface.py` writes `.vtk`, while `storage-service.ts` `ALLOWED_EXTENSIONS` only permits `.dcm, .dicom, .stl, .obj, .nii, .nii.gz, .tif, .tiff, .jpg, .jpeg, .png, .pdf, .zip, .tar.gz` (**missing `.vtk` and `.nrrd`**). Meanwhile UI text advertises `.ply` (also rejected). `001_initial_schema.sql` `case_files.file_type` CHECK excludes `.vtk`/`.nrrd`/`.ply` unless mapped to `'other'`. | `scripts/slicer/export_bone_surface.py:114-121`, `backend/services/storage-service.ts:124-139`, `src/services/api.ts:446-450`, `src/pages/CaseWorkspace.tsx:964`. |
| **Python <-> Node/API Bridge** | No HTTP API, worker trigger, or job status table (`imaging_jobs`) connects Node/Vercel backend to Python `ImagingPipelineAdapter` or Slicer CLI. Note: Vercel serverless Node runtime cannot import Python or `Slicer.exe`. | `backend/dev-server.ts`, `api/cases/[id]/`, `package.json`. |
| **Schema & Storage Persistence for Pipeline Outputs** | No dedicated endpoint/table persists validated `ImagingEvidenceOutputContract` JSON (`technical_parameters`, `image_quality_audit`, `provenance`, `uncertainty_margin`, generated mesh file links) and writes non-scoring `raw_radiological_observations` + `case_measurements` automatically on worker completion. | `backend/types/database.ts`, `backend/db/postgres-adapter.ts`, `api/cases/[id]/clinical/radiology/`. |
| **Real Test Scan Data** | No valid volumetric DICOM/NRRD/NIfTI CT scan exists in repo for live Slicer verification (`data/private_storage/` holds small test `.dcm`/`.stl` fixtures only). | `reports/phase_07f_slicer_integration_readiness_report.md`, `data/`. |
| **Frontend Real Imaging Rendering** | `ImagingViewer` ignores `files` URLs/bytes and displays static mock SVGs and hardcoded labels (`ANS dev: 2.1mm`, `Voxel: 0.38mm³`, `24.6mm` caliper). `ImagingAnnotations` stores mock state in React only (no backend persistence). `IntegrationsModal` simulates PACS/FHIR with `setTimeout`. | `src/components/workspace/ImagingViewer.tsx:488-735`, `src/components/workspace/ImagingAnnotations.tsx:24-48`, `src/components/integrations/IntegrationsModal.tsx:31-52`. |
| **Frontend Analysis / Guardrail Confusion** | Clicking **Run Analysis** opens `RunAnalysisModal` with simulated clinical scoring copy (`Outcome Score Synthesized`, hardcoded `512×512`) and then receives `501 GuardrailBlockedError` from `/api/cases/:id/analyze`. Overview also displays static "Predictive Rubric Recommendation" banners contradicting backend guardrails. | `src/components/cases/RunAnalysisModal.tsx:30-115`, `src/pages/CaseWorkspace.tsx:765-777`, `api/cases/[id]/analyze.ts`. |
| **Supabase Free Plan Cap vs Volumetric CT** | Storage limits default to `STORAGE_PLAN_TIER=free` (`50 MB` limit per [storage-service.ts](file:///c:/adrab/sadie1/backend/services/storage-service.ts#L85)); multi-slice 512x512 CBCT/MDCT studies or unpacked DICOM archives frequently exceed `50 MB`. | `backend/services/storage-service.ts:85-99`, `.env.example`. |
| **Python Dependency Manifest** | `requirements.txt` lists only `pymupdf`, `pefile`, `pytest`—missing `jsonschema`, `pydicom`, `SimpleITK`/`nibabel`, and pinned container imaging dependencies. | `requirements.txt:1-3`. |

---

## 3. Connecting the Scanner to the Existing Backend and Frontend

Preserve the strict architectural boundary: **`POST /api/cases/:id/analyze` stays blocked (`501`) for autonomous outcome grading**, while a dedicated **non-scoring Imaging Extraction Job workflow** produces objective technical parameters, quality audits, surface meshes (`.stl`/`.glb`/`.obj`), and unconfirmed measurements (`human_review_status = "AUTOMATED_EXTRACTION_UNCONFIRMED"`):

### 3.1 Proposed End-to-End Data & Control Flow
1. **Trigger & Job Creation (Backend API -> PostgreSQL):**
   - Add authenticated `POST /api/cases/:id/imaging/jobs` (validating case edit access via `CasesService.canUpdateCase`, verifying `fileId` belongs to `case_files`, checking format `.dcm`/`.dicom`/`.nii`/`.nii.gz`/`.nrrd`/`.zip`).
   - Persist a row in a new additive table `public.imaging_processing_jobs` (`id`, `case_id`, `source_file_id`, `job_type`, `status` [`queued|running|succeeded|failed|cancelled`], `parameters_json`, `result_contract_json`, `output_mesh_file_id`, `error_code`, `error_message`, `requested_by`, `created_at`, `started_at`, `completed_at`), protected by case-scoped RLS (Migration `009`).
   - Expose `GET /api/cases/:id/imaging/jobs` and `GET /api/cases/:id/imaging/jobs/:jobId` for frontend polling (or Supabase Realtime subscription).
2. **Scoped Worker Execution (Containerized Scanner Worker):**
   - Backend dispatches job token + job metadata to the containerized Slicer worker (via queue/webhook with HMAC or OIDC/service identity).
   - Worker calls backend/Storage to download the raw scan via short-lived signed download URL (never holding unrestricted client tokens), verifies SHA-256 against `case_files.sha256_hash`, strips/ignores PHI headers, and runs `slicer_launcher.py` (`Slicer.exe --no-splash --no-main-window --python-script ...`).
   - `export_bone_surface.py` exports browser-renderable `.stl` (or `.glb`/`.obj`) in addition to `.vtk` so [storage-service.ts](file:///c:/adrab/sadie1/backend/services/storage-service.ts) and WebGL viewers ingest generated meshes directly without format translation issues.
   - `ImagingPipelineAdapter.validate_and_normalize()` validates the scanner JSON output against [schemas/imaging_evidence_output.schema.json](file:///c:/adrab/sadie1/schemas/imaging_evidence_output.schema.json), rejecting any prohibited clinical grade fields before upload.
3. **Result Ingestion & Clinician Review Mapping (Worker -> Backend API):**
   - Worker uploads derived mesh artifact (`.stl`) back to `case-files` under `cases/<caseId>/derived/<jobId>_bone_surface.stl` and submits `POST /api/cases/:id/imaging/jobs/:jobId/complete` (authenticated with dedicated worker credential + server validation).
   - Backend atomically:
     - Stores validated `ImagingEvidenceOutputContract` JSON on `imaging_processing_jobs.result_contract_json`.
     - Maps each extracted measurement into:
       - `public.raw_radiological_observations` with `verification_status = 'pending_review'`, `imaging_file_id = source_file_id`, `observation_method = '3d_multiplanar_reconstruction' | 'volumetric_segmentation'`, `recorded_by = requested_by` (linking back to clinician review in `ClinicalRecordsPanel`).
       - Optional structured `public.case_measurements` rows flagged clearly as provisional (`status = 'marginal'` / unit-checked) ONLY after review or clearly tagged unconfirmed.
     - Writes an immutable entry to `public.case_audit_logs`.
4. **Frontend Integration (`CaseWorkspace`, `ImagingViewer`, `ClinicalRecordsPanel`):**
   - Separate **"Extract 3D Imaging Evidence" (`POST /imaging/jobs`)** from the locked **"Run Clinical Outcome Scoring" (`/analyze`)** button so clinicians can run real scan inspection/segmentation and track real job progress (`queued -> running -> succeeded/failed`).
   - Update [ImagingViewer.tsx](file:///c:/adrab/sadie1/src/components/workspace/ImagingViewer.tsx) to fetch short-lived signed URLs (`api.getSignDownloadUrl`) and render actual uploaded `.stl`/`.obj` surfaces (e.g., `three` / `vtk.js`) and `.dcm`/`.nii`/`.nii.gz` slices (e.g., Cornerstone3D / NiiVue) rather than static SVGs, displaying the real `image_quality_audit` and `limitations_and_uncertainty` badges from the job result.
   - Surface newly created `pending_review` measurements directly inside [ClinicalRecordsPanel.tsx](file:///c:/adrab/sadie1/src/components/workspace/ClinicalRecordsPanel.tsx) for attending Radiologist / Surgeon sign-off (`PATCH /api/cases/:id/clinical/radiology/:obsId/verify`).

---

## 4. Safest Cloud Deployment Architecture for Heavy Imaging Processing

Because **Vercel Serverless Functions** ([vercel.json](file:///c:/adrab/sadie1/vercel.json)) run ephemeral Node.js handlers with `4.5 MB` HTTP payload caps and strict execution timeouts—and cannot bundle a ~1.5 GB headless 3D Slicer + Xvfb/VTK C++ runtime—the safest production/staging architecture splits control plane from compute plane:

```text
[Browser (Vite React + Cornerstone3D/VTK.js)]
   | 1. Direct upload (>4.5MB via Signed PUT / TUS)
   v
[Supabase Storage: Private `case-files` bucket]
   ^                                        |
   | 4. Short-lived signed GET & derived    | 2. POST /api/cases/:id/imaging/jobs
   |    mesh PUT                            v
[Containerized Slicer Worker] <---3. Job--- [Vercel API Control Plane] <---> [Supabase PostgreSQL + RLS]
(Cloud Run Jobs / ECS Fargate / Fly Machine)  (Auth JWT, Case RBAC, Signed URLs, Job State, Audit Logs)
 - Base image: headless 3D Slicer 5.x + Xvfb
 - Ephemeral /tmp scratch wiped per job
 - Zero public inbound HTTP; outbound HTTPS only to Supabase Storage & Backend API
 - Concurrency limit + memory sizing (4–8 GB RAM per CT job)
 - PHI-free logs; deterministic ImagingPipelineAdapter validation before submission
```

### Key Architectural Safety Controls
1. **Compute Isolation:** Run 3D Slicer + `xvfb-run` inside a minimal stateless Linux container (`slicer:5.8`/`5.6.2` headless, e.g., Google Cloud Run Jobs, AWS ECS Fargate, or Fly.io Machines) with `>= 4–8 GB` RAM and ephemeral scratch space (`--rm` / wiped after every job). Never expose Slicer directly to the public internet or browser.
2. **Principle of Least Privilege for Worker Credentials:** The worker should NOT hold `SUPABASE_SERVICE_ROLE_KEY` if avoidable; instead, the Vercel control plane issues a short-lived signed Storage download URL, a single-use derived-upload signed PUT URL, and a scoped HMAC/JWT job callback token bound to `(jobId, caseId)` with strict expiration.
3. **Resilience Against Heavy Volume Sizes:** Use Supa­base Pro+ storage caps (or chunked `.nii.gz`/DICOM `.zip`) because Free Tier (`50 MB`) cannot fit full multi-slice MDCT series; enforce memory/slice ceilings and job timeouts (`--lock-wait-timeout` / worker watchdog) to prevent OOM crashes.
4. **Epistemic & Clinical Governance Guardrail:** Enforce `ImagingPipelineAdapter` validation **both** in the Python worker before callback and in TypeScript inside `POST /imaging/jobs/:jobId/complete`, guaranteeing no autonomous clinical grade or ungrounded threshold can ever enter PostgreSQL.

---

## 5. Blockers & Dependencies

| Blocker / Dependency | Severity | Impact |
| --- | :-: | --- |
| **3D Slicer Not Installed Locally or in Container** | **CRITICAL** | Live `Slicer.exe` / headless Linux Slicer execution (`inspect_ct_volume.py`, `export_bone_surface.py`) cannot run yet; tests only exercise stub mode. |
| **Missing Contralateral Mirroring / Registration Script** | **HIGH** | Core rubric measurements (`SKELETAL_SURFACE_DISTANCE_RMSD`, `ORBITAL_VOLUME_DELTA`) have no Slicer implementation (`adrab_surface_mirror_distance.py` is missing). |
| **No De-Identified Calibration CT Volume** | **HIGH** | No real `.nrrd`/`.nii.gz`/multi-slice `.dcm` series exists in `data/` to test real VTK mesh export, gantry tilt parsing, or DICOM tag redaction. |
| **File Extension & Storage Plan Limits** | **MEDIUM** | `.vtk` and `.nrrd` (and `.ply` advertised in UI) are missing from `ALLOWED_EXTENSIONS` and `api.ts`; Supabase `free` tier `50 MB` limit blocks large multi-slice CT uploads unless upgraded (`pro`) or configured. |
| **No Async Job Persistence / Worker API** | **HIGH** | Vercel cannot run long-lived Slicer subprocesses; `imaging_processing_jobs` migration (`009`), job endpoints, and worker auth do not exist yet. |
| **Placeholder Frontend Viewer & Hardcoded Score UI** | **MEDIUM** | `ImagingViewer` renders mock SVGs; `RunAnalysisModal` and `CaseWorkspace` Overview display simulated outcome scores/recommendations that conflict with `501 GuardrailBlockedError`. |
| **CI Does Not Verify Backend or Python Tests** | **LOW** | `.github/workflows/ci.yml` only runs `npm run lint` and `npm run build`, omitting `npm run test:backend` and `python -m unittest`. |

---

## 6. Recommended Implementation Sequence

1. **Phase 03 Step 02 — Format, Schema & Slicer Script Alignment:**
   - Decide canonical exchange formats (add `.nrrd` to storage whitelist if needed; export `.stl` alongside `.vtk` from `export_bone_surface.py`; align `CaseWorkspace.tsx` upload hint text with `ALLOWED_EXTENSIONS`).
   - Update `inspect_ct_volume.py` to emit complete `ImagingEvidenceOutputContract` fields (`contract_version`, `study_metadata`, `provenance`, `image_quality_audit` including `direction_matrix` / actual DICOM header audit where available) validated through `ImagingPipelineAdapter`.
   - Build Dockerized headless 3D Slicer (`5.8` / `5.6.2` + `xvfb-run` + Python requirements including `jsonschema`, `pydicom`, `SimpleITK`) and verify `slicer_launcher.py --check-environment` inside container with synthetic/calibrated NRRD fixtures.
2. **Phase 03 Step 03 — Backend Job Queue, Migration 009 & Worker Contract:**
   - Add additive Migration `009_imaging_jobs.sql` (`public.imaging_processing_jobs` with strict case-scoped RLS matching Migration `008`).
   - Implement `POST /api/cases/:id/imaging/jobs`, `GET /api/cases/:id/imaging/jobs/:jobId`, and authenticated worker callback `POST /api/cases/:id/imaging/jobs/:jobId/complete` mapping verified contract outputs into `raw_radiological_observations` (`pending_review`) and `case_files` (derived `.stl`).
   - Keep `POST /api/cases/:id/analyze` strictly locked (`501`) until clinical consensus governance unlocks scoring.
3. **Phase 03 Step 04 — Quantitative Registration Script & Calibrated Scan Validation:**
   - Implement contralateral mirroring / ICP surface distance & orbital volume pipeline scripts under `scripts/slicer/` with explicit `unusable_reason_codes` handling (e.g., `NON_ZERO_GANTRY_TILT`, `ABSENT_CONTRALATERAL_REFERENCE`).
   - Verify on containerized 3D Slicer against a de-identified synthetic/public phantom CT volume (e.g., Slicer sample `CTHead` / public benchmark NRRD, zero PHI).
4. **Phase 03 Step 05 — Real Frontend Imaging Viewer & Workflow Separation:**
   - Replace hardcoded SVG placeholders in `ImagingViewer.tsx` with real Cornerstone3D / NiiVue slice rendering and Three.js / VTK.js `.stl`/`.obj` mesh rendering fed by signed download URLs.
   - Re-wire `CaseWorkspace` / `RunAnalysisModal` so clinicians trigger **"Run 3D Scan Extraction"** (showing real job status + linking extracted metrics to `ClinicalRecordsPanel` for verification) while clearly labeling rubric outcome grading as governance-locked.

---

## 7. Required Verification & Test Matrix (Before Production Rollout)

- **Python / Slicer Container Tests:**
  - `python -m unittest discover -s tests` (existing `96+` contract tests) **plus** live containerized Slicer execution tests (`--check-environment`, `inspect_ct_volume.py`, `export_bone_surface.py`, registration script) against a public/synthetic calibrated phantom `.nrrd`/DICOM volume verifying non-empty `.stl`/`.vtk`, valid voxel geometry, zero PHI fields, and `ImagingPipelineAdapter` acceptance.
- **Backend & Security Tests:**
  - New `backend/tests/imaging-jobs.test.ts` covering job authorization (`canUpdateCase`), RLS isolation between Surgeon A and Surgeon B on `imaging_processing_jobs`, worker callback HMAC/token verification, `GuardrailBlockedError` enforcement against leaked clinical grades in job outputs, and atomic persistence into `raw_radiological_observations` (`pending_review`).
  - Regression run of `npm run test:backend`, `npm run lint`, `npm run build`, and `LIVE_RLS_TESTS` on staging after Migration `009`.
- **Frontend Integration Tests:**
  - Verify signed download loading in `ImagingViewer`, upload format validation alignment, live job polling state transitions, and radiologist verification workflow in `ClinicalRecordsPanel`.

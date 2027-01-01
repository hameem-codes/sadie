# SADIE / ADRAB — Phase 03 Step 02: Headless 3D Slicer Worker & Scanner Foundation Implementation Report

**Date:** 2026-12-28
**Branch:** `recovery/phase1-phase2a-integration`
**Predecessor Audit:** [PHASE_03_STEP_01_SCANNER_AUDIT.md](file:///C:/adrab/sadie1/reports/PHASE_03_STEP_01_SCANNER_AUDIT.md)
**Schema Contract:** [imaging_evidence_output.schema.json](file:///C:/adrab/sadie1/schemas/imaging_evidence_output.schema.json)

---

## 1. Executive Summary

Phase 03 Step 02 implemented the missing scanner-processing foundation identified in the Phase 03 Step 01 audit without weakening existing security controls, altering RLS policies, executing database migrations, or emitting autonomous clinical scores or diagnosis labels:

1. **Implemented genuine VTK/3D Slicer contralateral surface-mirror distance extraction** (`scripts/slicer/surface_mirror_distance.py` and wrapper alias `src/slicer_scripts/adrab_surface_mirror_distance.py`), reusing `inspect_ct_volume.py` and `export_bone_surface.py` and validating output strictly against `schemas/imaging_evidence_output.schema.json` via `ImagingPipelineAdapter` and `jsonschema`.
2. **Built and verified a containerized headless 3D Slicer `5.12.4` worker image** (`sadie-slicer-worker:5.12.4`, non-root UID `10001`, SHA-512-verified upstream Slicer tarball, zero missing shared libraries, `Xvfb` headless X11 context) via `worker/Dockerfile`, `worker/entrypoint.sh`, and `worker/run_scan_job.py`.
3. **Resolved file-format and storage-limit mismatches** across backend (`backend/services/storage-service.ts`), frontend client metadata (`src/services/api.ts`), and upload UI text (`src/pages/CaseWorkspace.tsx`): `.nrrd` and `.vtk` were added to backend `ALLOWED_EXTENSIONS`, misleading `.ply` / `500MB` copy was removed from the client surface, and real server upload limits (`50 MB` free-plan / `2 GB` pro-plan) were preserved unchanged.
4. **Fixed two real runtime bugs discovered during containerized Slicer testing**:
   - `export_bone_surface.py`: Slicer `5.12.4` rejected plain `vtkImageData` with `Convert: Source representation is not oriented image data`; fixed by wrapping the threshold mask in `vtkSegmentationCore.vtkOrientedImageData` initialized from `master_volume.GetIJKToRASMatrix(...)`.
   - `worker/entrypoint.sh`: `xvfb-run` stalled in container init without emitting stderr; replaced with direct `Xvfb` startup + socket polling + `EXIT` trap cleanup and explicit `XDG_RUNTIME_DIR`.
5. **Prepared unapplied additive Migration `009`** (`backend/db/migrations/009_imaging_jobs.sql`) for asynchronous cloud worker job tracking (`imaging_processing_jobs`), reusing Migration `008` case-scoped RLS helpers (`can_access_case`, `can_edit_case`). Left unapplied pending user review and approval.

**Verification Status Summary:**
- **Docker build & live headless 3D Slicer `5.12.4` container runs:** Passed on synthetic 3D NRRD bone phantoms (`--check-environment`, `--mode inspect`, `--mode export_surface`, symmetric & asymmetric `--mode mirror_distance`, and unsupported `.ply` rejection).
- **Automated unit/regression tests (after final edits):** `101/101` Python unit tests passed; `188` TypeScript backend tests passed, `0` failed, `4` opt-in live-service tests skipped; `oxlint` passed with `0` errors (`170` pre-existing warnings); Vite production build succeeded in `3.36s`.
- **Cloud deployment & clinical scan accuracy:** **NOT CLAIMED.** Live cloud worker deployment, live database migration `009` execution, and validation against real human clinical CT scans remain out of scope for this step.

---

## 2. Exact Files Created and Modified

| File | Action | Purpose |
| :--- | :--- | :--- |
| [surface_mirror_distance.py](file:///C:/adrab/sadie1/scripts/slicer/surface_mirror_distance.py) | Created | Headless 3D Slicer + VTK contralateral mid-sagittal mirroring, rigid ICP registration (`vtkIterativeClosestPointTransform`), unsigned pointwise distance (`vtkDistancePolyDataFilter`), MSD / RMSD / Max deviation + 95% CI + SE, direction-matrix obliquity detection, unmeasurable quality-flag fallback, and schema validation. |
| [adrab_surface_mirror_distance.py](file:///C:/adrab/sadie1/src/slicer_scripts/adrab_surface_mirror_distance.py) | Created | Thin forwarding entrypoint preserving the CLI path referenced in `src/imaging_pipeline_adapter.py`. |
| [inspect_ct_volume.py](file:///C:/adrab/sadie1/scripts/slicer/inspect_ct_volume.py) | Modified | Added `_REPO_ROOT` path setup, `SUPPORTED_VOLUME_EXTENSIONS`, `is_supported_volume_input()`, explicit `UNSUPPORTED_FORMAT` / `ValueError` rejections, and `direction_matrix` output in `image_quality_audit`. |
| [export_bone_surface.py](file:///C:/adrab/sadie1/scripts/slicer/export_bone_surface.py) | Modified | Added `SUPPORTED_MESH_EXTENSIONS = (".vtk", ".stl")`, `is_supported_mesh_output()`, binary `vtkSTLWriter` support alongside `vtkPolyDataWriter`, and `vtkOrientedImageData` + `GetIJKToRASMatrix` wrapping so Slicer `5.12.4` closed-surface conversion succeeds cleanly. |
| [imaging_pipeline_adapter.py](file:///C:/adrab/sadie1/src/imaging_pipeline_adapter.py) | Modified | Updated `generate_slicer_cli_invocation_spec()` to request `.stl` derived surface outputs and accurately report `script_implemented` based on on-disk script presence. |
| [storage-service.ts](file:///C:/adrab/sadie1/backend/services/storage-service.ts) | Modified | Added `.nrrd` and `.vtk` to `ALLOWED_EXTENSIONS`; preserved `BLOCKED_EXTENSIONS`, `.ply`/`.mp4` rejection, MIME checks, and `free` (`50 MB`) / `pro` (`2 GB`) limits. |
| [api.ts](file:///C:/adrab/sadie1/src/services/api.ts) | Modified | Aligned client-side `supportedExtensions` with backend-supported formats (removing `.ply`). |
| [CaseWorkspace.tsx](file:///C:/adrab/sadie1/src/pages/CaseWorkspace.tsx) | Modified | Updated upload helper text to list supported imaging formats (excluding `.ply`) and removed inaccurate hardcoded `500MB` copy. |
| [worker/Dockerfile](file:///C:/adrab/sadie1/worker/Dockerfile) | Created | `ubuntu:24.04` image packaging SHA-512-verified 3D Slicer `5.12.4` Linux amd64, Xvfb/Qt/OpenGL runtime libraries (`ldd` verified zero missing libs), `jsonschema`, `/tmp/.X11-unix`, and non-root `sadie` (`uid 10001`) user. |
| [worker/entrypoint.sh](file:///C:/adrab/sadie1/worker/entrypoint.sh) | Created | Direct headless `Xvfb` lifecycle wrapper (`XDG_RUNTIME_DIR` setup, display socket readiness wait, clean `EXIT` trap teardown). |
| [worker/run_scan_job.py](file:///C:/adrab/sadie1/worker/run_scan_job.py) | Created | Container job CLI (`--check-environment`, `--mode inspect|export_surface|mirror_distance`), pseudonymous `CASE-[A-Z0-9]{4,12}` check, token-redacted signed-URL download + SHA-256 verification, ephemeral scratch cleanup, and contract validation. |
| [.dockerignore](file:///C:/adrab/sadie1/.dockerignore) | Created | Excludes `.env*`, `node_modules/`, `.venv/`, `dist/`, `.git/`, backups, and local `data/` from Docker build contexts. |
| [requirements.txt](file:///C:/adrab/sadie1/requirements.txt) | Modified | Added `jsonschema>=4.23.0`. |
| [009_imaging_jobs.sql](file:///C:/adrab/sadie1/backend/db/migrations/009_imaging_jobs.sql) | Created | **UNAPPLIED** additive SQL migration for `public.imaging_processing_jobs` with case-scoped RLS policies reusing `can_access_case(case_id)` / `can_edit_case(case_id)` and `AUTOMATED_EXTRACTION_UNCONFIRMED` review default. |
| [test_surface_mirror_distance.py](file:///C:/adrab/sadie1/tests/test_surface_mirror_distance.py) | Created | Python unit tests covering synthetic NRRD phantom generator, format rejections, obliquity helper, CLI spec accuracy, fallback contract structure, signed URL redaction/SHA-256 verification, and `jsonschema` enforcement. |
| [scanner-foundation.test.ts](file:///C:/adrab/sadie1/backend/tests/scanner-foundation.test.ts) | Created | TypeScript tests verifying `.nrrd`/`.vtk` backend allowance, `.ply` rejection, free-tier `50 MB` cap preservation, frontend `supportedExtensions` sync, and unapplied Migration `009` SQL invariants. |

---

## 3. Architecture Overview

```text
+---------------------------+        Signed Upload / Download URLs        +-----------------------------+
|  SADIE Web App (Vite/TS)  | <-----------------------------------------> |  Supabase Storage / Postgres|
|  - CaseWorkspace.tsx      |                                             |  - case-files bucket        |
+------------+--------------+                                             |  - imaging_processing_jobs  |
             |                                                            |    (Migration 009, UNAPPLIED)|
             | Enqueue / Poll Job (Backend API - Future Deployment)       +--------------+--------------+
             v                                                                           ^
+---------------------------+                                                            | Ephemeral Fetch
|  Vercel Backend API (TS)  | --- Dispatch Job Spec (case_id, signed URL, sha256) ---> +
+---------------------------+                                                            |
                                                                          +--------------+--------------+
                                                                          |  Docker Worker Container    |
                                                                          |  sadie-slicer-worker:5.12.4 |
                                                                          |  - Non-root user (uid 10001)|
                                                                          |  - Direct Xvfb (:99)        |
                                                                          |  - worker/run_scan_job.py   |
                                                                          |  - 3D Slicer 5.12.4 + VTK   |
                                                                          |    -> inspect_ct_volume.py  |
                                                                          |    -> export_bone_surface.py|
                                                                          |    -> surface_mirror_dist.. |
                                                                          |  - Adapter + jsonschema     |
                                                                          +-----------------------------+
```

### Key Design & Reuse Choices
- **Existing Scripts Reused:** `surface_mirror_distance.py` imports and calls `inspect_volume_in_slicer(...)` and `export_surface_in_slicer(...)` directly rather than duplicating volume loading, HU thresholding, or surface meshing logic.
- **No Genuine Metric Fabrication:** When no surface triangles are extracted, or `--absent-contralateral`, `--severe-metal-streak`, `--motion-artifact`, or `--incomplete-fov` applies, `surface_mirror_distance.py` emits `numerical_value: null` paired with the matching `UNMEASURABLE_*` flag and `usable_for_3d_mirroring: false`, matching `schemas/imaging_evidence_output.schema.json`.
- **Supported Input/Output Separation:** Volume inspection/mirroring strictly accepts `.nrrd`, `.nhdr`, `.nii`, `.nii.gz`, `.dcm`, and `.dicom`. Mesh export strictly emits binary `.stl` or `.vtk`. Unsupported inputs such as `.ply` fail explicitly rather than being coerced.
- **Clinical Guardrails & Privacy Preserved:** Only pseudonymous IDs matching `^CASE-[A-Z0-9]{4,12}$` are permitted. Every output stamps `"human_review_status": "AUTOMATED_EXTRACTION_UNCONFIRMED"`, never includes outcome grades or revision verdicts, and strips query parameters from signed URLs in logs via `redact_url()`.

---

## 4. Database Migration `009` Status (`UNAPPLIED`)

`backend/db/migrations/009_imaging_jobs.sql` is prepared on disk and **has NOT been executed against any database**:
- **Why needed:** Heavy 3D Slicer/VTK jobs exceed serverless HTTP request payload/timeout budgets and require persistent state (`queued` -> `running` -> `succeeded` | `failed` | `cancelled`), provenance (`worker_pipeline_version`), linked mesh file FKs (`output_mesh_file_id`, `mirrored_mesh_file_id`), and schema-validated JSON (`result_contract_json`).
- **RLS compliance:** Enables RLS on `public.imaging_processing_jobs` and reuses existing Migration `008` helpers (`public.can_access_case(case_id)`, `public.can_edit_case(case_id)`, `public.is_data_admin()`) with zero changes to existing migrations `001`–`008` or existing tables/policies.

---

## 5. Verification Commands & Observed Results

All post-fix verification checks listed below were executed after the final edit (`export_bone_surface.py`, `worker/entrypoint.sh`, `worker/Dockerfile`).

### 5.1 Docker Build & Container Runtime Verification (`sadie-slicer-worker:5.12.4`)

| Check | Command / Mode | Observed Result |
| :--- | :--- | :--- |
| Docker image build | `docker build -t sadie-slicer-worker:5.12.4 -f worker/Dockerfile .` | **PASSED** (`exit 0`, Slicer `5.12.4` tarball SHA-512 verified, `ldd` 0 missing libraries, non-root `sadie` uid `10001`). |
| Container readiness probe | `docker run --rm sadie-slicer-worker:5.12.4` | **PASSED** (`status: "READY"`, `slicer_version: "5.12.4"`, `has_mrml: true`, `has_full_slicer_api: true`, `vtk_version: "9.6.2"`). |
| Synthetic phantom: `inspect` | `run_scan_job.py --mode inspect --case-id CASE-SMK01 --input /data/in/asym.nrrd` (`--network none`) | **PASSED** (`INSPECT_EXIT=0`, `dimensions_xyz: [96, 96, 110]`, `voxel_spacing_xyz_mm: [0.5, 0.5, 0.5]`, `scalar_range_hu: [-1000.0, 1000.0]`, `is_fine_slice_compliant: true`, `CASE-SMK01_inspect.json` = `1291` B). |
| Synthetic phantom: `export_surface` | `run_scan_job.py --mode export_surface --case-id CASE-SMK01 --input /data/in/asym.nrrd` (`--network none`) | **PASSED** (`EXPORT_EXIT=0`, `number_of_vertices: 20156`, `number_of_triangles: 40304`, binary `.stl` = `2,015,284` B, metadata = `970` B). |
| Synthetic asymmetric phantom: `mirror_distance` | `run_scan_job.py --mode mirror_distance --case-id CASE-SMK01 --input /data/in/asym.nrrd` (`--network none`) | **PASSED** (`MIRROR_ASYM_EXIT=0`, midsagittal plane `X=1.0 mm`, rigid ICP aligned translated left/right blocks: `MSD=0.0034 mm`, `RMSD=0.01 mm`, `MAX=0.1161 mm`, `95% CI [0.0032, 0.0036]`, `std_error=9.4e-05`, `human_review_status: "AUTOMATED_EXTRACTION_UNCONFIRMED"`, schema-validated). |
| Synthetic symmetric phantom: `mirror_distance` | `run_scan_job.py --mode mirror_distance --case-id CASE-SMK02 --input /data/in/sym.nrrd` (`--network none`) | **PASSED** (`MIRROR_SYM_EXIT=0`, midsagittal plane `X=0.0 mm`, `MSD=0.0034 mm`, `RMSD=0.01 mm`, `MAX=0.1161 mm`, schema-validated `CASE-SMK02_imaging_evidence.json` = `3494` B). |
| Unsupported format rejection in container | `run_scan_job.py --mode mirror_distance --case-id CASE-SMK03 --input /data/in/bad.ply` (`--network none`) | **PASSED** (`BAD_PLY_EXIT=1`, `FATAL: Worker job error: Unsupported volume format 'bad.ply'`). |

### 5.2 Automated Regression Suites (Host Environment)

| Suite | Command | Exact Result |
| :--- | :--- | :--- |
| Python unit & contract suite | `.\.venv\Scripts\python.exe -m unittest discover -s tests -v` | **PASSED** (`Ran 101 tests in 1.170s`, `OK`, `PY_UNIT_EXIT=0`). |
| TypeScript backend suite | `npm.cmd run test:backend` | **PASSED (offline/mocked/integration tests)** — `192` total: `188` pass, `0` fail, `4` skipped (`TS_BACKEND_EXIT=0`). |
| Linter (`oxlint`) | `npm.cmd run lint` | **PASSED** (`0` errors, `170` pre-existing warnings, `LINT_EXIT=0`). |
| Frontend production bundle (`vite`) | `npm.cmd run build` | **PASSED** (`built in 3.36s`, `BUILD_EXIT=0`). |

### 5.3 Skipped / Environment-Gated Tests (Explicit Distinction)

The 4 skipped tests in `npm.cmd run test:backend` were intentionally gated off by configuration flags (`LIVE_*_TESTS=false`):
1. `Live Gemini API Smoke Test (LIVE_GEMINI_TESTS=true)` — skipped (`LIVE_GEMINI_TESTS` not enabled).
2. `Live Supabase PostgREST Multi-User RLS Isolation` — skipped (requires `LIVE_RLS_TESTS=true` + multi-user synthetic accounts).
3. `Supabase Staging Live Integration (10 Checks)` — skipped (`BLOCKED BY CONFIGURATION` / `LIVE_STAGING_TESTS` off).
4. `Supabase Storage Cloud Integration` — skipped (`BLOCKED BY CONFIGURATION` / `LIVE_CLOUD_STORAGE_TESTS` off).

**Not Tested in This Step:**
- Containerized `run_scan_job.py --signed-url` end-to-end against live Supabase Storage (HTTP download + SHA-256 verification was unit-tested via a local HTTP fixture in `tests/test_surface_mirror_distance.py`).
- Real clinical maxillofacial CT/CBCT scans (all live container tests used de-identified geometric synthetic NRRD bone phantoms).
- Asynchronous backend API dispatch/polling endpoints consuming `public.imaging_processing_jobs`.

---

## 6. Known Limitations & Next Deployment Requirements

1. **Geometric Assumption of Initial Mid-Sagittal Plane:** `surface_mirror_distance.py` estimates the reflection plane from the mesh RAS X-axis bounding-box midpoint unless head positioning or facial asymmetry requires manual landmark alignment; outputs explicitly warn clinicians to verify the midsagittal plane.
2. **Provisional Threshold Segmentation Only:** Hard bone HU thresholding (`200.0` to `3000.0` HU) without metallic artifact suppression or anatomical region parcellation can fail or distort meshes in scans with dental/plate streak artifacts (`human_review_status` remains `AUTOMATED_EXTRACTION_UNCONFIRMED`).
3. **Host Runtime Requirements:** The container runs headless CPU software rendering (`Xvfb`) with an observed local image footprint of `2.85 GB` (`654 MB` compressed content size, image `5f3b4bc4baa0`) and requires Linux `x86_64` host support (not suited for Vercel serverless limits).
4. **Next Deployment Requirements (Before Production/Staging Use):**
   - Review and apply `backend/db/migrations/009_imaging_jobs.sql` on staging (following existing Migration `008` controlled runbook + backup procedure).
   - Host `sadie-slicer-worker:5.12.4` on a container runner (e.g., Cloud Run Jobs, ECS/Fargate, Fly Machines, or Azure Container Apps Jobs) with dedicated VPC/egress controls.
   - Implement authenticated backend endpoints to enqueue `imaging_processing_jobs`, issue short-lived signed download URLs, accept signed worker callbacks/uploads, and wire frontend job status polling in `CaseWorkspace.tsx`.
   - Validate geometric accuracy against clinician-annotated de-identified CT benchmark scans in a separate clinical validation phase before claiming surgical measurement accuracy.

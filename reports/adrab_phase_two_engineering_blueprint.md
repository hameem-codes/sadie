# SADIE / ADRAB — Phase Two Engineering Blueprint: Intelligence + 3D Slicer Integration Preflight

**Project Root:** `D:\ML_Projects\adrab\sadie1`  
**Status:** Preflight Inspection Complete (Read-Only; No Application Code Modified)

---

## 1. Audit of Existing AI Implementation

Based on inspection of `backend/services/copilot-service.ts`, `backend/services/research-ai-service.ts`, and `.env`:

- **LLM Provider & Model:** None. Neither `copilot-service.ts` nor `research-ai-service.ts` imports an LLM SDK or makes external/local HTTP inference calls (`mentions_gemini = False`, `mentions_fetch = False`).
- **API Key & Configuration:** `.env` has `GEMINI_API_KEY` unconfigured (`False`).
- **Intent Classification & Routing:** `CopilotService` deterministically routes requests into `Conversational`, `General Question`, `Research Query`, `Case Review`, and `Guardrail` using keyword/regex matching.
- **RAG Retrieval, Filtering & Citations:** `ResearchAiService.executeInquiry()` enforces rate limiting, clinical guardrail blocking, `approved_for_ai = 1 AND verification_status = 'approved'` filtering, `EvidenceCategory` separation, and `[Full-Text]` vs `[Abstract-Only]` citations over `research_document_chunks` using deterministic keyword/regex scoring.
- **Response Generation:** All Copilot and research responses are generated via deterministic TypeScript templates rather than generative LLM inference.

---

## 2. Audit of Medical Imaging Capabilities

Based on inspection of `src/`, `data/`, and `storage-service.ts`:

- **Storage & Upload Pipeline:** `storage-service.ts` supports single-file signed PUT and TUS resumable uploads, constrained to a `50 MB` Free-tier ceiling on staging (`2 GB` default on Pro+).
- **Python Imaging Adapter:** `src/imaging_pipeline_adapter.py` validates and normalizes structured imaging measurements into `schemas/imaging_evidence_output.schema.json`. It defines `EXPECTED_CONSTRUCT_UNITS` (e.g., MSD, RMSD, surface deviation, orbital volume), `VALID_MEASUREMENT_CATEGORIES`, `VALID_METHODS`, and `VALID_QUALITY_FLAGS`, while strictly prohibiting clinical grades, thresholds, or recommendations.
- **DICOM / Volume / ML Gaps:** No DICOM parsing libraries (e.g., `pydicom`, `SimpleITK`), 3D segmentation pipelines, landmarking models, or trained ML weights exist in `sadie1`.
- **Dataset Inventory:** Scanning `sadie1/data/` for `.dcm`, `.nii`, `.stl`, `.ply`, `.obj`, and `.nrrd` found only synthetic test buffers under `sadie1/data/private_storage/cases/...`. Zero real or annotated patient CBCT/CT datasets or segmentation masks exist in the repository.

---

## 3. Inspection of Local 3D Slicer Environment

- **Installation:** `3D Slicer 5.12.4` is installed locally at `C:\Users\sadiy\AppData\Local\slicer.org\3D Slicer 5.12.4\Slicer.exe` (8,225,280 bytes).
- **Custom Extensions:** No existing custom extensions were found in `C:\Users\sadiy\AppData\Local\slicer.org\Slicer` or `%APPDATA%\NA-MIC`.

---

## 4. Custom SADIE–Slicer Scripted-Module Extension Design

A custom Python scripted module (`SADIEBridge`) inside 3D Slicer 5.12.4 should implement:

1. **Pairing & Auth:** Clinician authenticates via short-lived OAuth/JWT or device-pairing token issued by the SADIE backend (never storing service-role credentials in Slicer).
2. **Case & Study Association:** Fetch assigned cases from SADIE API; bind the active Slicer scene to a `case_id` and `study_id`.
3. **DICOM Import & Volume Loading:** Load local DICOM series via Slicer's `DICOMUtils` / `ScalarVolume` node and render 3D MPR/volume views.
4. **Segmentation & Measurement:** Use Slicer Segment Editor / Markups to compute quantitative constructs matching `EXPECTED_CONSTRUCT_UNITS` (orbital volume, MSD, RMSD, surface deviation).
5. **Export & Upload:** Export structured JSON conforming to `schemas/imaging_evidence_output.schema.json` plus derived surface meshes (`.stl`/`.ply`) via SADIE's signed PUT / TUS upload endpoints.
6. **Provenance & Audit:** Record Slicer version (`5.12.4`), operator ID, timestamp, input series UIDs, and measurement method (`VALID_METHODS`) in the SADIE database.

---

## 5. Phase Two ML Pipeline Separation

To preserve clinical safety and auditability, Phase Two must maintain strict architectural boundaries:

- **A. General LLM:** Conversational synthesis and explanation only (requires configuring `GEMINI_API_KEY` and adding an explicit provider client in `copilot-service.ts`).
- **B. RAG:** Evidence retrieval strictly gated by `approved_for_ai = 1 AND verification_status = 'approved'`, preserving `EvidenceCategory` and `[Full-Text]` / `[Abstract-Only]` attribution.
- **C. Imaging Models:** Dedicated Python/Slicer segmentation and registration workers producing raw geometric measurements only.
- **D. Deterministic Clinical Calculations & Rules:** `src/imaging_pipeline_adapter.py`, `src/surgical_complexity_evaluator.py`, and `src/treatment_outcome_evaluator.py` remain deterministic and isolated from generative LLM hallucinations.
- **E. Clinician Review & Approval:** All AI-assisted outputs and imaging measurements remain advisory until explicitly reviewed and approved by the surgeon.

---

## 6. Data & Evaluation Requirements

- **Current Gap:** Zero real or annotated patient CBCT/CT volumes or ground-truth segmentation masks exist in `sadie1/data/`.
- **Narrow First Imaging Task:** Automated or semi-automated orbital volume and zygomaticomaxillary surface-deviation measurement (MSD/RMSD) on postoperative CT/CBCT, matching `EXPECTED_CONSTRUCT_UNITS` in `src/imaging_pipeline_adapter.py`.
- **Evaluation Protocol:** Patient-level train/validation/test splits (no slice-level leakage), Dice similarity coefficient (DSC) and 95th-percentile Hausdorff distance (HD95) for segmentation, and Bland–Altman / MAE for volume and surface deviation against surgeon-verified ground truth.

---

## 7. Ordered Implementation Milestones

1. **Milestone 1 — LLM Integration:** Configure `GEMINI_API_KEY` and wire genuine LLM inference into `copilot-service.ts` behind existing `Guardrail` and RAG citation constraints.
2. **Milestone 2 — Slicer Scripted Module (`SADIEBridge`):** Build and test the 3D Slicer 5.12.4 scripted module for authenticated case binding, DICOM loading, and `imaging_evidence_output.schema.json` export.
3. **Milestone 3 — Multi-File DICOM Study Support:** Extend backend storage/metadata handling for multi-file DICOM series (respecting the `50 MB` Free-tier vs `2 GB` Pro+ ceiling).
4. **Milestone 4 — Curated Imaging Dataset & Baseline Model:** Acquire/annotate patient-level CBCT/CT datasets with surgeon-verified masks and benchmark the first narrow segmentation/measurement task.
5. **Risks & Decisions for Surgeon Input:** Confirm target LLM budget/provider, Pro+ storage upgrade for multi-slice DICOM studies, and IRB/de-identification protocol for real patient imaging data.


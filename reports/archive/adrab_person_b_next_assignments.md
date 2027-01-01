# [ARCHIVED HISTORICAL RECORD]
> [!NOTE]
> **Archival Notice (2026-11-20):** This document reflects the historical two-person workstream planning model (Person A / Person B) which was formally restructured into the **Single-Owner Execution Model** (Project Lead & Owner: User; Partner: ChatGPT).
> This document is retained permanently for auditability, provenance, and historical traceability.
> Active project governance is superseded by:
> - [adrab_solo_execution_model.md](file:///D:/ML_Projects/adrab/adrab/reports/adrab_solo_execution_model.md)
> - [adrab_integrated_phase_tracker.md](file:///D:/ML_Projects/adrab/adrab/reports/adrab_integrated_phase_tracker.md)
> - [adrab_solo_project_transition_report.md](file:///D:/ML_Projects/adrab/adrab/reports/adrab_solo_project_transition_report.md)

---

# ADRAB: Workstream 2 Next Assignments (Person B — Technical Lead)
### Action Plan: Phase 07A Readiness, Phase 07B Test Procedure, Pipeline Acceptance Criteria, and Architectural Safeguards

**Document Identifier:** `TSK-WS2-PERSON-B-v1.0`  
**Effective Date:** 2026-11-17  
**Governance Authority:** ADRAB Project Lead  
**Assigned Owner:** Person B (Technical Architecture & Evaluator Engine Lead)  
**Git Branch Ownership:** `workstream/postop-engine` (Direct pushes to `main` strictly prohibited)  
**Primary Artifact Boundaries:** `src/*`, `schemas/*`, `tests/*`, `scripts/slicer/*`, `data/synthetic_*`  
**Clinical Boundary Warning:** Person B does **not** modify clinical scoring rules, weights, or diagnostic cutoffs independently. The engine evaluates strictly against versioned CSV rubrics signed off by Person A and the Project Lead.

---

## 1. Executive Summary & Objective

As Technical Lead for Workstream 2, your immediate objective across Weeks 2–4 is to maintain the 100% test pass rate across the 97-test suite, preserve all non-functional safety guardrails, maintain 3D Slicer software infrastructure readiness (Phase 07A), and prepare the rigorous, automated test procedure for real scan execution (Phase 07B) once authorized clinical data is staged.

Your assignments are structured into four prioritized work packages:
1. **Work Package B.1:** Maintain Phase 07A Software Readiness & Platform Portability.
2. **Work Package B.2:** Prepare Phase 07B Automated Test Procedure & Dry-Run Runner.
3. **Work Package B.3:** Document Imaging Pipeline Acceptance Criteria & Contracts.
4. **Work Package B.4:** Preserve Missing-Data, Provenance, and Anti-Zeroing Safeguards.

---

## 2. Work Package B.1: Maintain Phase 07A Software Readiness

### Scope & Mandate
Ensure that the 3D Slicer headless execution infrastructure (`scripts/slicer/*`) remains stable, portable, and decoupled from unvalidated clinical grading.

### Action Items
- [ ] **Multi-Tiered Path Discovery Maintenance:**
  - Maintain `find_slicer_executable()` in `scripts/slicer/slicer_launcher.py`. Ensure robust fallback across:
    1. CLI flag `--slicer-exe <path>`
    2. Environment variables (`SLICER_PATH`, `SLICER_HOME`, `SLICER_EXECUTABLE`)
    3. System PATH via `shutil.which`
    4. Standard platform installation paths (`%LOCALAPPDATA%\slicer.org\*`, `Program Files`, macOS Applications)
- [ ] **Continuous Host Environment Validation:**
  - Verify that `python scripts/slicer/slicer_launcher.py --check-environment` executes cleanly, probes Slicer 5.12.4 with VTK 9.6.2 and Python 3.12.10, and returns `status: "READY"` with return code 0.
- [ ] **Dual-Mode Mock / Live Execution Testing:**
  - Preserve dual-mode test logic in `tests/test_phase_07c_slicer_verification.py` and `tests/test_slicer_scripts.py`, ensuring all 14 imaging-related unit tests execute successfully in standard Python environments without requiring a live Slicer window.

---

## 3. Work Package B.2: Prepare Phase 07B Automated Test Procedure

### Scope & Mandate
Develop an automated, end-to-end integration test runner ready to process an authorized, de-identified real CMF trauma CT volume once staged in `data/input/` under `reports/adrab_ct_dataset_acquisition_protocol.md`.

### Action Items
- [ ] **Author Integration Test Module (`tests/test_phase_07b_real_scan_integration.py`):**
  - Implement a parameterized test suite that scans `data/input/` for a valid `.nrrd` or `.dcm` volume.
  - If no scan is present, the test safely skips with a descriptive notice: `pytest.skip("Phase 07B real scan pending ISS-02 dataset staging")`.
  - If a scan is present:
    1. Invokes `scripts/slicer/inspect_ct_volume.py` to extract volume geometry, voxel spacing, and bounding box dimensions.
    2. Invokes `scripts/slicer/export_bone_surface.py` to segment bone tissue at HU $\ge 250$ and export surface mesh to `data/output/bone_surface_mesh.stl`.
    3. Validates that the generated STL is non-empty ($>0$ bytes) and possesses positive triangle/vertex counts.
    4. Validates that the output metadata passes `schemas/imaging_evidence_output.schema.json`.
- [ ] **Non-Destructive File Execution Guard:**
  - Confirm that source files in `data/input/` are opened exclusively in read-only mode and are never modified, overwritten, or moved by Slicer processes.
- [ ] **Execution Profiling:**
  - Capture and log execution wall-clock time, memory consumption, and peak VTK buffer allocation to establish headless operational benchmarks.

---

## 4. Work Package B.3: Document Imaging Pipeline Acceptance Criteria

### Scope & Mandate
Formulate and document the technical interface contracts and automated acceptance checks governing the transition of Phase 07B from `BLOCKED` to `ACCEPTED`.

### Action Items
- [ ] **Interface Schema Enforcement:**
  - Verify that `schemas/imaging_evidence_output.schema.json` strictly enforces:
    - Bounding box coordinates, voxel dimensions, and slice spacing.
    - Mesh surface area ($\text{mm}^2$) and bounding volume ($\text{cm}^3$).
    - Strict prohibition of any diagnostic pass/fail fields (e.g. `surgical_success`, `healing_quality`, `adequate_reduction`).
- [ ] **Imaging Pipeline Adapter Verification:**
  - Ensure `src/imaging_pipeline_adapter.py` continues to act as an unbreachable firewall: any attempt by an imaging script to emit clinical outcome grades must raise a hard `ValidationError` and reject output.
- [ ] **Author Phase 07B Technical Specifications:**
  - Publish `reports/phase_07b_technical_acceptance_spec.md` detailing exact command-line arguments, expected exit codes, and automated assertion rules for the live scan runner.

---

## 5. Work Package B.4: Preserve Missing-Data & Architectural Safeguards

### Scope & Mandate
Uphold foundational software engineering principles across `src/treatment_outcome_evaluator.py`, `src/surgical_complexity_evaluator.py`, and the test harness.

### Action Items
- [ ] **Absolute Zero-Defaulting Prohibition (`DEC-WS-09`):**
  - Verify across all 8 outcome domains and 9 complexity criteria that missing, null, or omitted inputs **never silently convert to zero, false, or healed**.
  - Ensure unrecorded parameters always trigger `STATUS_INSUFFICIENT_DATA`, log the field in `missing_inputs`, and activate `human_review_flag: True`.
- [ ] **Strict Clinical Decoupling (`DEC-WS-08`):**
  - Verify that `surgical_complexity_evaluator.py` never inspects postoperative outcome fields.
  - Verify that `treatment_outcome_evaluator.py` never alters surgical complexity scores based on late postoperative infections or delayed healing.
- [ ] **Lock Composite Score Generation:**
  - Confirm that both evaluators maintain `composite_score: None` with status `PROHIBITED_UNVALIDATED_PARALLEL_PROFILES_ONLY` in output JSON.
- [ ] **Maintain 100% Test Pass Rate:**
  - Ensure all 97 existing tests across the 11 test modules pass with zero failures and zero warnings prior to any integration gate.

---

## 6. Deliverable Checklist & Milestones

| Deliverable ID | Description | Target Path | Target Date | Gate Dependency |
| :---: | :--- | :--- | :---: | :---: |
| **B-DEL-01** | Phase 07A CLI Runner Maintenance & Probe Pass | `scripts/slicer/slicer_launcher.py` | Week 2 Gate | Software Verified |
| **B-DEL-02** | Phase 07B Real Scan Automated Test Module | `tests/test_phase_07b_real_scan_integration.py` | Week 2 Gate | Ready for Scan |
| **B-DEL-03** | Imaging Interface Specification Document | `reports/phase_07b_technical_acceptance_spec.md` | Week 3 Gate | Technical Sign-off |
| **B-DEL-04** | Regression Suite Run (97+ Tests Passing) | `tests/test_*.py` | Continuous | Milestone 1 Gate |


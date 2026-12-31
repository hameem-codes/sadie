# ADRAB: Project Lead Decision Review Sheet (DEC-WS-15 through DEC-WS-19)
### Formal Architectural & Governance Decision Evaluation and Sign-Off Docket

**Document Identifier:** `DOCK-DEC-REV-WEEK02-v1.0`  
**Effective Date:** 2026-11-18  
**Governance Authority:** ADRAB Project Lead  
**Target Repositories:**
- `D:/ML_Projects/adrab/adrab`
- `D:/ML_Projects/adrab/sadie1`  
**Current Governance Status:** **All Decisions Below Remain PENDING Until Explicitly Approved by the Project Lead**  
**Integrity Rule:** **Zero Fabricated Signatures, Approvals, or Ratifications**

---

## 1. Executive Summary & Purpose

This decision review sheet extracts decisions `DEC-WS-15` through `DEC-WS-19` from the Two-Workstream Decision Log into a standalone, executive review docket. 

It provides the Project Lead with:
1. Precise articulation of what each decision establishes.
2. Concrete analysis of its downstream impact on clinical and technical workstreams.
3. Explicit identification of any outstanding prerequisites or legal/institutional conditions.
4. A standardized determination block for manual sign-off.

---

## 2. Decision Review Items

### Decision 1: DEC-WS-15 — Formal Bifurcation of Phase 07
- **Full Title:** Phase 07 Bifurcation: Software Infrastructure vs. Real Clinical CT Scan Volumetric Extraction
- **Proposer / Ownership:** Joint (Project Lead & Person B)
- **Current Status:** `PENDING PROJECT LEAD APPROVAL`
- **What is Being Approved:**
  - Formally splitting Phase 07 into two distinct phases across all documentation:
    - **Phase 07A:** 3D Slicer Headless CLI Infrastructure & Schema Adapter (Accepted under software verification only).
    - **Phase 07B:** Real Authorized Trauma CT Volumetric Extraction (In Progress / Blocked on `ISS-02`).
- **Clinical & Technical Impact:**
  - *Person A (Clinical):* Clarifies that imaging extraction outputs are physical surface meshes without autonomous clinical outcome ratings.
  - *Person B (Technical):* Protects software engineering sign-offs (14 unit tests passing, Slicer 5.12.4 probed `READY`) from being invalidated by the lack of clinical imaging data.
  - *Integration:* Withholds claims of clinical imaging validation, maintaining regulatory safety.
- **Outstanding Conditions:** None. Software verification is 100% complete and probed `READY`.
- **Project Lead Determination Block:**
  ```
  DECISION DETERMINATION:   [ ] APPROVED      [ ] REJECTED      [ ] REVISE
  APPROVAL DATE:            [ PENDING MANUAL ENTRY ]
  PROJECT LEAD SIGNATURE:   [ PENDING MANUAL SIGN-OFF ]
  GOVERNANCE NOTES:         __________________________________________________
  ```

---

### Decision 2: DEC-WS-16 — Multidisciplinary Delphi Consensus Protocol & Thresholds
- **Full Title:** Multidisciplinary Delphi Consensus Methodology, Thresholds, and Panel Composition
- **Proposer / Ownership:** Joint (Project Lead & Person A)
- **Current Status:** `PROPOSED (PENDING PROTOCOL RATIFICATION)`
- **What is Being Approved:**
  - Adoption of the formal Delphi study design detailed in `reports/adrab_delphi_study_protocol_draft.md`:
    - Target Panel Size: 8 to 10 board-certified CMF trauma surgeons (OMFS, PRS, Oto-HNS).
    - Consensus Agreement Threshold: $\ge 80\%$ agreement on 5-point Likert scales.
    - Stopping Rule: Maximum of 2 iterative survey rounds.
    - Handling of Disagreement: Dual-track reporting for comminution; minority rationales preserved.
- **Clinical & Technical Impact:**
  - *Person A (Clinical):* Governs survey packaging (`reports/delphi_round_1_questionnaire_text.md`) and establishes the quantitative threshold for freezing Rubric v2.0.
  - *Person B (Technical):* Provides objective consensus criteria for updating evaluator scoring rules and JSON schema properties in Phase 11.
  - *Integration:* Replaces developer fiat with peer-reviewed multidisciplinary expert consensus.
- **Outstanding Conditions:**
  1. Formal protocol ratification by the convened surgeon panel at orientation.
  2. Confirmation of institutional ethics exemption for non-patient expert opinion surveys.
- **Project Lead Determination Block:**
  ```
  DECISION DETERMINATION:   [ ] APPROVED FOR RATIFICATION   [ ] REJECTED   [ ] REVISE
  APPROVAL DATE:            [ PENDING MANUAL ENTRY ]
  PROJECT LEAD SIGNATURE:   [ PENDING MANUAL SIGN-OFF ]
  GOVERNANCE NOTES:         __________________________________________________
  ```

---

### Decision 3: DEC-WS-17 — De-Identified Trauma CT Dataset Sourcing Authorization
- **Full Title:** Conditional Authorization in Principle for Sourcing De-Identified CMF Trauma CT Dataset
- **Proposer / Ownership:** Project Lead
- **Current Status:** `AUTHORIZED IN PRINCIPLE (CONDITIONAL ON INSTITUTIONAL APPROVAL & DE-IDENTIFICATION)`
- **What is Being Approved:**
  - Authorization in principle to source and stage a single adult CMF facial trauma CT scan volume in `data/input/` to unblock Phase 07B real scan execution, governed strictly by `reports/adrab_ct_dataset_acquisition_protocol.md`.
- **Clinical & Technical Impact:**
  - *Person A (Clinical):* Provides a verified anatomical trauma case for evaluating facial buttress segmentation quality.
  - *Person B (Technical):* Unblocks end-to-end execution of `inspect_ct_volume.py` and `export_bone_surface.py` against real DICOM data.
  - *Integration:* Enforces HIPAA Safe Harbor 18 stripping, PS 3.15 Annex E de-identification, and `.gitignore` non-tracking boundaries.
- **Outstanding Conditions:**
  1. Final selection of sourcing pathway (Pathway A: Certified open-access repository e.g. TCIA; OR Pathway B: Institutional clinical transfer with IRB approval/exemption and executed DTA).
  2. Execution of Pre-Ingestion Checklist confirming zero PHI tags and `(0028,0301)` Burned-In Annotation is `NO`.
- **Project Lead Determination Block:**
  ```
  EXECUTION APPROVAL:       [ ] APPROVED TO INGEST SCAN   [ ] BLOCKED PENDING DOCUMENTATION   [ ] REJECTED
  APPROVAL DATE:            [ PENDING MANUAL ENTRY ]
  PROJECT LEAD SIGNATURE:   [ PENDING MANUAL SIGN-OFF ]
  DATASET IDENTIFIER:       [ ________________________ ]
  GOVERNANCE NOTES:         __________________________________________________
  ```

---

### Decision 4: DEC-WS-18 — Workstream Pull Request Merge Gating Policy into `main`
- **Full Title:** Mandatory Pull Request Merge Gating Policy for Feature Branches into `main`
- **Proposer / Ownership:** Project Lead
- **Current Status:** `PENDING PROJECT LEAD APPROVAL`
- **What is Being Approved:**
  - Adoption of mandatory technical and governance merge gates for any PR originating from `workstream/clinical-rubric` or `workstream/postop-engine` into `main`:
    1. Automated test suite passes at 100% ($\ge 97$ tests with zero regressions).
    2. JSON Schema Draft-07 / 2020-12 validation passes across all synthetic fixtures.
    3. Zero modifications to composite score locks (`composite_score: None`).
    4. Automated packfile audit confirms zero PHI and zero commercial textbook binaries committed.
- **Clinical & Technical Impact:**
  - *Person A & B:* Clear, objective criteria for PR acceptance; prevents uncoordinated merge collisions.
  - *Integration:* Protects the stability, safety, and regulatory compliance of the integration baseline.
- **Outstanding Conditions:** Formal distribution of checklist to Person A and Person B.
- **Project Lead Determination Block:**
  ```
  DECISION DETERMINATION:   [ ] APPROVED      [ ] REJECTED      [ ] REVISE
  APPROVAL DATE:            [ PENDING MANUAL ENTRY ]
  PROJECT LEAD SIGNATURE:   [ PENDING MANUAL SIGN-OFF ]
  GOVERNANCE NOTES:         __________________________________________________
  ```

---

### Decision 5: DEC-WS-19 — Baseline Freeze of Candidate Rubrics v1.0
- **Full Title:** Candidate Rubric Baseline Freeze (v1.0 Specifications)
- **Proposer / Ownership:** Person A (Clinical Lead)
- **Current Status:** `PENDING PROJECT LEAD APPROVAL`
- **What is Being Approved:**
  - Immediate baseline freeze on `data/surgical_complexity_rubric_v1.csv` and `data/phase_05_candidate_rubric.csv` as Candidate v1.0 specifications.
  - Strict prohibition against unilateral in-place criteria edits, weight modifications, or threshold alterations during software test harness development and Delphi survey execution.
  - All proposed adjustments must be staged in `data/working/rubric_v2_staging.csv` and logged as ADRs.
- **Clinical & Technical Impact:**
  - *Person A (Clinical):* Ensures the questionnaire presented to surgeons matches the software prototype.
  - *Person B (Technical):* Provides an immutable schema contract for synthetic testing without moving-target errors.
  - *Integration:* Guarantees reproducibility and audit traceability across both repositories.
- **Outstanding Conditions:** Confirmation from Person A that all current rows in both CSVs cite verified evidence records in `data/extracted/*`.
- **Project Lead Determination Block:**
  ```
  DECISION DETERMINATION:   [ ] APPROVED      [ ] REJECTED      [ ] REVISE
  APPROVAL DATE:            [ PENDING MANUAL ENTRY ]
  PROJECT LEAD SIGNATURE:   [ PENDING MANUAL SIGN-OFF ]
  GOVERNANCE NOTES:         __________________________________________________
  ```

---

## 3. Summary of Pending Actions for Project Lead

To formally transition these decisions from `PENDING` to `APPROVED`, complete the determination blocks above or execute the corresponding sign-off entries in `reports/adrab_two_workstream_decision_log.md`.

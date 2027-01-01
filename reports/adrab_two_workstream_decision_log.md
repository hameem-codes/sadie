# ADRAB: Master Project Architectural & Clinical Decision Log

**Document Identifier:** `DEC-LOG-ADRAB-v1.1`  
**Effective Date:** 2026-11-20  
**Project Owner & Lead:** User ("Me")  
**Technical, Research, Architecture & Integration Partner:** ChatGPT (Antigravity)  
**Repository:** `D:\ML_Projects\adrab\adrab` (Mirror: `D:\ML_Projects\adrab\sadie1`)  

---

## 1. Purpose & Standardized Decision Record (ADR) Protocol

This document maintains the official, immutable log of architectural, clinical, and data-contract decisions governing the ADRAB project. Operating under the **Single-Owner Execution Model**, any modification affecting schema definitions, clinical cutoffs, or evaluation rules must be recorded here and signed off by the Project Owner & Lead.

### Standardized Decision Template
```markdown
### [DEC-WS-XXX] Title of Decision
- **Date:** YYYY-MM-DD
- **Status:** [PROPOSED | UNDER SURGEON REVIEW | ACCEPTED | DEPRECATED]
- **Ownership:** Project Owner & Lead (Assisted by Technical Partner)
- **Impacted Components:** [e.g., schemas/case.json, src/evaluator.py, data/rubric.csv]
- **Clinical Rationale & Evidence Grounding:** [Literature citation, anatomical principle]
- **Technical Constraints:** [Determinism, type safety, schema adherence]
- **Alternatives Considered:** [Option A, Option B with tradeoffs]
- **Decision & Implementation Mandate:** [Binding rule to be implemented]
- **Surgeon Signoff Requirement:** [MANDATORY | NOT APPLICABLE | COMPLETE]
- **Acceptance Gate:** [Phase / Milestone]
```

---

## 2. Decision Index

| Decision ID | Title | Scope / Impact | Status | Target Phase |
| :--- | :--- | :--- | :--- | :---: |
| **DEC-01** | ZMC RMSD 3D Surface Distance Cutoff Formulation | Outcome Domain 1 (Skeletal) | Under Surgeon Review | Phase 11 |
| **DEC-02** | Bony Orbital Volume Discrepancy vs Diplopia Priority | Outcome Domain 2 (Orbit) | Under Surgeon Review | Phase 11 |
| **DEC-03** | Maximal Incisal Opening (MIO) Physiological Adjustment | Outcome Domain 3 (Function) | Under Surgeon Review | Phase 11 |
| **DEC-04** | Prohibition of PROM Arithmetic Aggregation | Outcome Domain 7 (PROMs) | Accepted Baseline | Core Architecture |
| **DEC-05** | Craniomaxillofacial Clavien-Dindo Classification Adaptation | Outcome Domain 8 (Complications) | Under Surgeon Review | Phase 11 |
| **DEC-06** | Fine-Slice CT Slicer Surface Registration Error Floor | Imaging Subsystem | Accepted Baseline | Phase 07A/07B |
| **DEC-WS-07** | Strict Prohibition of Composite Scalar Scores or Letter Grades | Core Evaluator Architecture | Accepted Invariant | Core Engine |
| **DEC-WS-08** | Decoupling of Surgical Complexity from Postoperative Outcome | System Architecture | Accepted Invariant | Core Engine |
| **DEC-WS-09** | Absolute Zero-Defaulting Prohibition on Missing or Omitted Data | Core Evaluator Engine | Accepted Invariant | Core Engine |
| **DEC-WS-10** | Headless 3D Slicer Architecture Decoupled from Clinical Outcomes | Imaging Pipeline | Accepted Baseline | Phase 07A/07B |
| **DEC-WS-11** | Single-Owner Sequential Phase Progression Protocol | Project Governance | Accepted Baseline | Governance |
| **DEC-WS-12** | Unified Factor-ID Taxonomy & Shared Data Contracts | Data Contracts | Accepted Baseline | Schemas / CSVs |
| **DEC-WS-13** | Local Containment of Copyrighted Textbook Source PDFs | Repository Safety | Accepted Invariant | Repository Hygiene |
| **DEC-WS-14** | Extreme Operative Duration (>12 hr) Safeguard & Flagging | Complexity Criterion 8 | Accepted Baseline | Core Engine |
| **DEC-WS-15** | Formal Phase 07 Bifurcation (07A Software vs 07B Real Data) | Imaging Lifecycle | Pending Project Lead Approval | Phase 07A/07B |
| **DEC-WS-16** | Formal Delphi Consensus Study Protocol Adoption | Clinical Consensus Protocol | Pending Project Lead Approval | Phase 11 |
| **DEC-WS-17** | Trauma CT Dataset Acquisition & Ethics Compliance Protocol | Data Ingestion & Privacy | Pending Project Lead Approval | Phase 07B |
| **DEC-WS-18** | Single-Owner Release Quality & Test Pass Floor ($\ge 97$ tests) | Quality Assurance Gate | Pending Project Lead Approval | Repository Quality |
| **DEC-WS-19** | Candidate Rubric Baseline Freeze (`candidate_rubric_v0.1.0-draft`) | Clinical Version Control | Pending Project Lead Approval | Phase 11 |

---

## 3. Historic Clinical Decisions (Phase 05 Open Decisions)

### [DEC-01] ZMC RMSD 3D Surface Distance Cutoff Formulation
- **Date:** 2026-10-11
- **Status:** UNDER SURGEON REVIEW
- **Ownership:** Project Owner & Lead (Clinical Review Track)
- **Impacted Components:** `data/phase_05_candidate_rubric.csv`, `schemas/treatment_outcome_case.schema.json`, `src/treatment_outcome_evaluator.py`
- **Clinical Rationale & Evidence Grounding:** Literature (e.g. Gellrich et al., He et al.) reports population baseline facial asymmetry averaging 0.8–1.98 mm RMSD. A rigid binary pass/fail cutoff (such as 2.0 mm) lacks empirical justification across heterogeneous zygomatic fracture types.
- **Technical Constraints:** The engine must output continuous distance metrics without fabricating an artificial threshold.
- **Alternatives Considered:**
  1. *Hard binary cutoff:* Pass $\le 2.0\text{ mm}$, Fail $> 2.0\text{ mm}$. (Rejected: clinically arbitrary and unsafe).
  2. *Continuous reporting:* Report exact RMSD observation and compare against contralateral reference with a candidate monitoring band (Accepted for prototype).
- **Decision & Implementation Mandate:** Report continuous RMSD in millimeters; designate the 2.0 mm threshold as "Candidate Monitoring Threshold Pending Surgeon Consensus".
- **Surgeon Signoff Requirement:** MANDATORY (Delphi Round 1).
- **Acceptance Gate:** Phase 11.

---

### [DEC-02] Bony Orbital Volume Discrepancy vs Diplopia Functional Priority
- **Date:** 2026-10-11
- **Status:** UNDER SURGEON REVIEW
- **Ownership:** Project Owner & Lead (Clinical Review Track)
- **Impacted Components:** `schemas/treatment_outcome_case.schema.json`, `src/treatment_outcome_evaluator.py`, `reports/phase_05_candidate_rubric_specification.md`
- **Clinical Rationale & Evidence Grounding:** Anatomical orbital volume restoration ($\Delta < 1.0\text{ mL}$) does not guarantee binocular single vision (Bly 2013, Whitehouse 1994). Persistent diplopia in primary or reading gaze constitutes functional impairment regardless of bony perfection.
- **Technical Constraints:** Evaluator must preserve both metrics independently and flag functional-anatomical discordances.
- **Decision & Implementation Mandate:** Evaluate Domain 2 (Orbital Volume) and functional motility as independent channels; fire discordance flag when anatomical restoration coexists with functional impairment.
- **Surgeon Signoff Requirement:** MANDATORY (Delphi Round 1).
- **Acceptance Gate:** Phase 11.

---

### [DEC-03] Maximal Incisal Opening (MIO) Physiological Adjustment
- **Date:** 2026-10-11
- **Status:** UNDER SURGEON REVIEW
- **Ownership:** Project Owner & Lead (Clinical Review Track)
- **Impacted Components:** `schemas/treatment_outcome_case.schema.json`, `src/treatment_outcome_evaluator.py`
- **Clinical Rationale & Evidence Grounding:** Population MIO varies significantly by sex, stature, and baseline TMJ anatomy (Ellis 2000, Dijkstra 2006). A static 35 mm cutoff creates false positives in smaller individuals.
- **Decision & Implementation Mandate:** Retain continuous millimeter measurement; provide secondary percentage of pre-injury baseline where known; flag static cutoffs as candidate monitoring bounds.
- **Surgeon Signoff Requirement:** MANDATORY (Delphi Round 1).
- **Acceptance Gate:** Phase 11.

---

### [DEC-04] Prohibition of PROM Arithmetic Aggregation
- **Date:** 2026-10-11
- **Status:** ACCEPTED (BASELINE INVARIANT)
- **Ownership:** Project Owner & Lead
- **Impacted Components:** `src/treatment_outcome_evaluator.py`, `schemas/treatment_outcome_case.schema.json`
- **Clinical Rationale & Evidence Grounding:** Collapsing multidimensional psychometric PROMs (FACE-Q, CMF-PROM) into an arithmetic sum destroys domain specificity and invalidates Rasch measurement properties.
- **Decision & Implementation Mandate:** Report validated continuous PROM scores exclusively as individual domain scales.
- **Surgeon Signoff Requirement:** COMPLETE.
- **Acceptance Gate:** Core Architecture.

---

### [DEC-05] Craniomaxillofacial Clavien-Dindo Classification Adaptation
- **Date:** 2026-10-11
- **Status:** UNDER SURGEON REVIEW
- **Ownership:** Project Owner & Lead
- **Impacted Components:** `data/phase_05_candidate_rubric.csv`, `src/treatment_outcome_evaluator.py`
- **Clinical Rationale & Evidence Grounding:** General surgical Clavien-Dindo grading requires specific adaptation for CMF trauma (e.g., defining hardware removal under local vs general anesthesia).
- **Decision & Implementation Mandate:** Frame candidate CMF complication definitions in Delphi survey package for surgeon calibration.
- **Surgeon Signoff Requirement:** MANDATORY (Delphi Round 1).
- **Acceptance Gate:** Phase 11.

---

### [DEC-06] Fine-Slice CT Slicer Surface Registration Error Floor
- **Date:** 2026-10-11
- **Status:** ACCEPTED (BASELINE INVARIANT)
- **Ownership:** Project Owner & Lead
- **Impacted Components:** `scripts/slicer/export_bone_surface.py`, `src/imaging_pipeline_adapter.py`
- **Clinical Rationale & Evidence Grounding:** Surface registration accuracy in 3D CT processing is bound by slice thickness ($\le 1.0\text{ mm}$) and segmentation threshold variance.
- **Decision & Implementation Mandate:** Enforce warning threshold when voxel spacing exceeds $1.0\text{ mm}$ or gantry tilt is nonzero.
- **Surgeon Signoff Requirement:** COMPLETE.
- **Acceptance Gate:** Phase 07A / 07B.

---

## 4. Architectural & Safety Decision Records

### [DEC-WS-07] Strict Prohibition of Composite Scalar Scores or Letter Grades
- **Date:** 2026-11-17
- **Status:** ACCEPTED (SYSTEM INVARIANT)
- **Impacted Components:** `src/treatment_outcome_evaluator.py`, `src/surgical_complexity_evaluator.py`
- **Decision & Implementation Mandate:** Composite scoring is locked to `None` (`PROHIBITED_UNVALIDATED_PARALLEL_PROFILES_ONLY`). The evaluator outputs independent parallel profiles across all 8 outcome domains and 9 complexity criteria.

---

### [DEC-WS-08] Decoupling of Surgical Complexity from Postoperative Outcome
- **Date:** 2026-11-17
- **Status:** ACCEPTED (SYSTEM INVARIANT)
- **Impacted Components:** `src/surgical_complexity_evaluator.py`, `src/treatment_outcome_evaluator.py`
- **Decision & Implementation Mandate:** Surgical complexity characterizes the pre- and intraoperative surgical burden only; it is never altered by postoperative healing or late complications.

---

### [DEC-WS-09] Absolute Zero-Defaulting Prohibition on Missing or Omitted Data
- **Date:** 2026-11-17
- **Status:** ACCEPTED (SYSTEM INVARIANT)
- **Impacted Components:** `src/treatment_outcome_evaluator.py`, `src/surgical_complexity_evaluator.py`
- **Decision & Implementation Mandate:** Missing or omitted observations must return `INSUFFICIENT_DATA` / `DATA_INSUFFICIENT` and flag for human review; they must never default to zero or normal.

---

### [DEC-WS-10] Headless 3D Slicer Architecture Decoupled from Clinical Outcomes
- **Date:** 2026-11-17
- **Status:** ACCEPTED (SYSTEM INVARIANT)
- **Impacted Components:** `scripts/slicer/*.py`, `src/imaging_pipeline_adapter.py`
- **Decision & Implementation Mandate:** The 3D Slicer imaging subsystem outputs technical measurements (RMSD, voxel dimensions) and surface meshes only; it is strictly prohibited from emitting clinical grades.

---

### [DEC-WS-11] Single-Owner Sequential Phase Progression Protocol
- **Date:** 2026-11-20
- **Status:** ACCEPTED (GOVERNANCE BASELINE)
- **Impacted Components:** Master PRD, Phase Tracker, Governance Registers
- **Decision & Implementation Mandate:** Replaced calendar-based timelines and two-person workstream divisions with sequential deliverable-based phase progression under the Project Owner & Lead.

---

### [DEC-WS-12] Unified Factor-ID Taxonomy & Shared Data Contracts
- **Date:** 2026-11-17
- **Status:** ACCEPTED (SYSTEM INVARIANT)
- **Impacted Components:** Schemas, CSVs, Evaluators
- **Decision & Implementation Mandate:** Enforce canonical ID standards (`CANON-EVD-xxx`, `RUB-CRIT-xx`, `COMPLEX-CRIT-xx`, `DEC-WS-xxx`, `CASE-[A-Z0-9]{4,12}`).

---

### [DEC-WS-13] Local Containment of Copyrighted Textbook Source PDFs
- **Date:** 2026-11-17
- **Status:** ACCEPTED (SYSTEM INVARIANT)
- **Impacted Components:** `.gitignore`, repository history
- **Decision & Implementation Mandate:** Original commercial textbook PDFs remain strictly ignored in `references/originals/` and must never be tracked or committed.

---

### [DEC-WS-14] Extreme Operative Duration (>12 hr) Safeguard & Flagging
- **Date:** 2026-11-17
- **Status:** ACCEPTED (SYSTEM INVARIANT)
- **Impacted Components:** `src/surgical_complexity_evaluator.py`, Criterion 8
- **Decision & Implementation Mandate:** Any operative duration exceeding 720 minutes (>12 hr) triggers an explicit extreme-duration review flag to audit surgical staging or record accuracy.

---

## 5. Formal Project Lead Approval Docket (DEC-WS-15 through DEC-WS-19)

The following formal determinations await explicit Project Owner & Lead action. In accordance with project governance, decisions remain pending until manually signed off:

### Approval Item: DEC-WS-15 — Phase 07 Bifurcation
- **What is Being Approved:** Formal separation of Phase 07 into Phase 07A (Software Infrastructure, Launcher & Adapter — Accepted under software verification only) and Phase 07B (Real CT Scan Volumetric Extraction — Blocked / In Progress pending `ISS-02`).
- **Impact:** Eliminates audit ambiguity; aligns repository tracking with physical execution state; withholds claims of clinical imaging validation until real clinical scans are evaluated.
- **Outstanding Conditions:** None (software launcher probed `READY`; 14 unit and contract tests passing).
- **Project Lead Action Field:**
  - **Decision Status:** `PENDING PROJECT LEAD APPROVAL`
  - **Project Lead Determination:** `[ ] APPROVED   [ ] REJECTED   [ ] REVISE`
  - **Approval Date:** `[ PENDING ]`
  - **Project Lead Signature:** `[ PENDING MANUAL SIGN-OFF ]`

---

### Approval Item: DEC-WS-16 — Multidisciplinary Delphi Consensus Protocol
- **What is Being Approved:** Proposed adoption of an 80% consensus threshold ($\ge 80\%$) and an 8–10 surgeon panel spanning Oral & Maxillofacial Surgery, Plastic Surgery, and Otolaryngology across two survey rounds for Phase 11.
- **Impact:** Establishes a transparent, reproducible benchmark for calibrating clinical criteria and resolving open decisions `DEC-01` through `DEC-06` without developer fiat.
- **Outstanding Conditions:** Formal ratification of protocol by convened surgeon panel; confirmation of institutional/ethics review determination.
- **Project Lead Action Field:**
  - **Decision Status:** `PROPOSED (PENDING PROTOCOL RATIFICATION)`
  - **Project Lead Determination:** `[ ] APPROVED FOR RATIFICATION   [ ] REJECTED   [ ] REVISE`
  - **Approval Date:** `[ PENDING ]`
  - **Project Lead Signature:** `[ PENDING MANUAL SIGN-OFF ]`

---

### Approval Item: DEC-WS-17 — De-Identified Trauma CT Dataset Sourcing Authorization
- **What is Being Approved:** Authorization in principle to source and stage a single, authorized, de-identified CMF facial trauma CT volume in `data/input/` for Phase 07B execution.
- **Impact:** Unblocks Phase 07B real scan volumetric extraction while enforcing zero-PHI and strict research compliance boundaries.
- **Outstanding Conditions:** 
  1. Verification of formal institutional authorization or certified open-access research license.
  2. Documented patient consent or applicable legal basis / waiver under health privacy laws.
  3. Pre-ingestion automated inspection confirming complete stripping of all 18 direct and indirect PHI metadata tags.
- **Project Lead Action Field:**
  - **Decision Status:** `AUTHORIZED IN PRINCIPLE (CONDITIONAL)`
  - **Project Lead Execution Approval:** `[ ] APPROVED TO INGEST SCAN   [ ] BLOCKED PENDING DOCUMENTATION   [ ] REJECTED`
  - **Approval Date:** `[ PENDING ]`
  - **Project Lead Signature:** `[ PENDING MANUAL SIGN-OFF ]`

---

### Approval Item: DEC-WS-18 — Single-Owner Verification & Test Pass Standard
- **What is Being Approved:** Mandatory verification standard requiring 100% test pass rate across $\ge 97$ tests and quote audit verification before any milestone signoff.
- **Impact:** Protects codebase stability; prevents regressions, schema breakages, or unverified claims.
- **Outstanding Conditions:** None.
- **Project Lead Action Field:**
  - **Decision Status:** `PENDING PROJECT LEAD APPROVAL`
  - **Project Lead Determination:** `[ ] APPROVED   [ ] REJECTED   [ ] REVISE`
  - **Approval Date:** `[ PENDING ]`
  - **Project Lead Signature:** `[ PENDING MANUAL SIGN-OFF ]`

---

### Approval Item: DEC-WS-19 — Candidate Rubric Baseline Freeze (v1.0 Baselines)
- **What is Being Approved:** Immediate baseline freeze on `data/surgical_complexity_rubric_v1.csv` and `data/phase_05_candidate_rubric.csv` as Candidate v1.0 specifications.
- **Impact:** Prohibits unilateral changes to scoring rules or construct definitions during software testing and Delphi survey execution.
- **Outstanding Conditions:** Confirmation that all rows in both CSVs cite verified evidence records in `data/extracted/*`.
- **Project Lead Action Field:**
  - **Decision Status:** `PENDING PROJECT LEAD APPROVAL`
  - **Project Lead Determination:** `[ ] APPROVED   [ ] REJECTED   [ ] REVISE`
  - **Approval Date:** `[ PENDING ]`
  - **Project Lead Signature:** `[ PENDING MANUAL SIGN-OFF ]`

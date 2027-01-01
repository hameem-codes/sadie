# ADRAB: Master Product Requirements Document (PRD)
### Evidence-Grounded, Deterministic Craniomaxillofacial Trauma Outcome & Complexity Assessment Framework

**Document Identifier:** `PRD-ADRAB-v1.1`  
**Effective Date:** 2026-11-20  
**Project Owner & Lead:** User ("Me")  
**Technical, Research, Architecture, Integration & Review Partner:** ChatGPT (Antigravity)  
**Repository:** `D:\ML_Projects\adrab\adrab` (Mirror: `D:\ML_Projects\adrab\sadie1`)  
**Regulatory / Lifecycle Classification:** Developmental Research Software Prototype (Not a Cleared Medical Device; Candidate Specification Pending Multidisciplinary Clinical Validation)

---

## 1. Executive Summary & Purpose

The **ADRAB** framework provides structured, transparent, and reproducible evaluation of **postoperative treatment outcomes** and **surgical complexity** in craniomaxillofacial (CMF) trauma surgery.

Craniomaxillofacial trauma management spans highly complex anatomical compartments (orbit, zygoma, maxilla, mandible, naso-orbito-ethmoid, frontal sinus) where single-number scores or letter grades obscure critical clinical reality. ADRAB replaces arbitrary scoring with:
1. **Evidence-Grounded Clinical Rubric:** Synthesized from standard textbook references (Perry & Holmes *Atlas of Operative Maxillofacial Trauma Surgery*; Fonseca et al. *Oral and Maxillofacial Trauma*) and peer-reviewed clinical trials.
2. **Parallel Deterministic Evaluation Engines:**
   - **Treatment Outcome Evaluator (`src/treatment_outcome_evaluator.py`):** Evaluates 8 independent postoperative functional and anatomical recovery domains without mathematical collapsing.
   - **Surgical Complexity Evaluator (`src/surgical_complexity_evaluator.py`):** Evaluates 9 intraoperative surgical complexity criteria, strictly decoupled from postoperative healing.
3. **Automated Discordance & Safety Detection:** Flags paradoxical findings (e.g. perfect anatomical orbital volume restoration alongside persistent diplopia, or simple single-plate surgery developing late osteomyelitis).
4. **3D Slicer Headless CLI Imaging Subsystem (Phase 07A / 07B):** Automates CT volume inspection and provisional bone surface mesh reconstruction without leaking unvalidated clinical grades into imaging outputs. Formally bifurcated into:
   - **Phase 07A (Software Infrastructure, Launcher & Adapter):** Accepted under software verification only.
   - **Phase 07B (Real CT Scan Volumetric Extraction):** Blocked / In Progress pending authorized de-identified dataset under `ISS-02`. Does not claim clinical imaging validation.
5. **Zero-PHI & Strict Auditability:** Complete pseudonymous case schemas (`CASE-[A-Z0-9]{4,12}`) with immutable evidence provenance.

---

## 2. Product Scope & Guardrails

### 2.1 In-Scope Capabilities
- **Postoperative Outcome Evaluation:** Intermediate (6–12 weeks) and long-term (6–24 months) functional, anatomical, and patient-reported outcomes following open reduction internal fixation (ORIF) or closed treatment.
- **Surgical Complexity Profiling:** Quantitative and qualitative characterization of the operative burden, exposure extent, reduction difficulty, and hardware installed.
- **Discordance Analysis:** Systematic detection of discordances between imaging anatomy, clinical function, and patient satisfaction.
- **Automated Data Quality & Contradiction Auditing:** Detection of missing data, contradictory surgical notes, and unrecorded parameters.

### 2.2 Explicit Out-of-Scope Exclusions (Hard Guardrails)
- **Acute Fracture Detection:** ADRAB does **not** perform acute diagnostic fracture identification, emergency triage, or initial trauma bay CT screening.
- **Autonomous Surgical Planning:** ADRAB does **not** generate automated virtual surgical plans (VSP), pre-bending templates, or surgical cutting guides.
- **Composite Arithmetic Scoring:** Calculating a single weighted summary score, letter grade, percentage, or overall "pass/fail" rating is strictly **prohibited** (`DEC-WS-07`).
- **Autonomous Clinical Device Claims:** ADRAB is a prototype decision-support framework; it makes no claim of autonomous diagnostic accuracy or surgeon replacement.
- **Inference of Normalcy from Missing Data:** Unrecorded or missing observations are **never** inferred as normal, healed, or zero (`DEC-WS-09`).

---

## 3. Single-Owner Operating Model & Execution Architecture

To eliminate cross-person handoff friction, eliminate artificial branch bottlenecks, and accelerate deliverable execution, ADRAB operates under a unified **Single-Owner Execution Model**:

```mermaid
flowchart TD
    subgraph Owner ["Project Owner & Lead (User)"]
        PL1["Strategic Leadership & Scope Governance"]
        PL2["Milestone & Phase Acceptance Signoff"]
        PL3["Formal Decision Determinations (DEC-WS-15..19)"]
        PL4["Surgeon Panel & Institutional Oversight"]
    end

    subgraph Partner ["Technical & Research Partner (ChatGPT)"]
        direction TB
        PP1["Clinical Literature & Evidence Extraction"]
        PP2["JSON Schema Contract Engineering"]
        PP3["Deterministic Evaluator Algorithm Implementation"]
        PP4["Adversarial & Unit Test Harness Engineering"]
        PP5["3D Slicer Headless CLI Subsystem"]
        PP6["Automated Auditing & Dual-Repo Verification"]
    end

    Partner -->|Evidence Tables, Schemas, Code & Audits| Owner
    Owner -->|Determinations, Acceptance & Strategic Gates| Deliverable["ADRAB Validated Framework"]
```

### 3.1 Project Owner & Lead Responsibilities (User)
- **Executive Direction & Governance:** Holds exclusive authority over release scope, clinical criteria validation, and formal milestone signoff.
- **Decision Determinations:** Evaluates and decides upon architectural and clinical decision dockets (`DEC-WS-15` through `DEC-WS-19`).
- **Institutional & Surgeon Oversight:** Manages external multidisciplinary surgeon panel recruitment for the Delphi consensus rounds and secures institutional authorization for real CT imaging data (`ISS-01`, `ISS-02`).
- **Quality Acceptance:** Verifies and accepts sequential project phases against documented objective criteria.

### 3.2 Technical, Research, Architecture & Review Partner Responsibilities (ChatGPT)
- **Clinical Evidence Synthesis:** Curates medical literature, extracts quantitative clinical parameters, reconciles OCR text artifacts, and maintains canonical citation traceability (`CANON-EVD-xxx`).
- **Software & Schema Architecture:** Authors type-safe JSON Schemas (Draft-07 / Draft 2020-12), implements deterministic evaluator algorithms, and maintains missing-data safety barriers.
- **Test Harness Engineering:** Author comprehensive unit, integration, and adversarial test suites, maintaining a 100% test pass floor (baseline: 97/97 passing).
- **3D Slicer Headless CLI Pipeline:** Maintains portable, headless Python launcher and pipeline adapters, strictly decoupling imaging geometry from clinical outcome scoring.
- **Continuous Auditability & Parity:** Maintains risk registers, phase acceptance logs, and guarantees 100% cryptographic SHA-256 hash parity between `adrab` and `sadie1`.

---

## 4. Functional Specifications

### 4.1 Postoperative Outcome Domains (8 Parallel Domains)
Evaluated by `src/treatment_outcome_evaluator.py` under specification `PHASE-05-CANDIDATE-v1.0`:

1. **Domain 1: Skeletal Alignment & Symmetry:** Evaluates 3D surface distance mapping (RMSD in mm), zygomaticomaxillary complex (ZMC) contour, and buttress continuity against uninjured contralateral skeleton.
2. **Domain 2: Orbital Reconstruction Anatomy:** Evaluates bony orbital volume discrepancy ($\Delta\text{ mL}$) and globe projection (enophthalmos in mm). Decoupled strictly from visual function.
3. **Domain 3: Occlusion & Mandibular Function:** Evaluates Maximal Incisal Opening (MIO in mm), Angle's occlusion classification, and dental midline alignment.
4. **Domain 4: Mastication & Dietary Progression:** Evaluates dietary transition across 4 standardized stages (liquid, pureed, soft mechanical, unrestricted solid).
5. **Domain 5: Neurosensory Recovery:** Evaluates trigeminal nerve distribution (V2 infraorbital, V3 inferior alveolar) using two-point discrimination (2PD in mm) and MRC sensory grades.
6. **Domain 6: Facial Soft-Tissue Appearance:** Evaluates lower eyelid position (scleral show, ectropion), canthal symmetry, and facial scar maturation.
7. **Domain 7: Patient-Reported Outcome Measures (PROMs):** Evaluates validated scales (e.g. FACE-Q Satisfaction with Appearance) on continuous interval scales without arithmetic weighting.
8. **Domain 8: Complications & Secondary Interventions:** Classifies adverse events using modified Clavien-Dindo surgical complication grading (e.g. Grade IIIb plate removal under general anesthesia).

### 4.2 Surgical Complexity Criteria (9 Parallel Criteria)
Evaluated by `src/surgical_complexity_evaluator.py` under specification `SURGICAL-COMPLEXITY-v1.0`:

1. **COMPLEX-CRIT-01: Fracture Number and Documented Severity:** Preoperative count and morphological severity (undisplaced, displaced non-comminuted, comminuted segmental, bone defect/loss).
2. **COMPLEX-CRIT-02: Anatomical Regions and Bones Operated:** Quantification of distinct cranial/facial compartments (Upper face, Orbit, Midface, Lower face) and individual osseous units surgically exposed.
3. **COMPLEX-CRIT-03: Reconstruction and Reduction Complexity:** Technical mechanics of bone re-approximation (closed/IMF, direct anatomic, multiaxial difficult traction, comminuted mosaic puzzle, computer navigation/PSI).
4. **COMPLEX-CRIT-04: Procedures Performed:** Operative procedure catalog (ORIF, orbital mesh, bone graft, cranialization, tracheostomy).
5. **COMPLEX-CRIT-05: Fixation Hardware Requirements:** Implant inventory (plate count, screw count, mesh count, 2.4/2.7 mm load-bearing reconstruction plates, custom PSIs).
6. **COMPLEX-CRIT-06: Soft-Tissue Repair and Associated Injuries:** Non-osseous injuries (extensive degloving, facial nerve repair, lacrimal intubation, Denis 3-column C-spine trauma, TBI).
7. **COMPLEX-CRIT-07: Surgical Approaches and Staged Procedures:** Incision exposure burden (coronal, subciliary, transconjunctival, intraoral vestibular, retromandibular) and multi-stage sequencing.
8. **COMPLEX-CRIT-08: Operative Duration and Blood Loss:** Total surgical time in minutes, estimated blood loss (EBL in mL), transfusion requirements, and extreme duration review flags (>12 hr).
9. **COMPLEX-CRIT-09: Documented Intraoperative Complications:** Acute surgical crises (internal maxillary artery hemorrhage, dural tear/CSF leak, retrobulbar hematoma) distinguished from late postoperative infections.

---

## 5. Non-Functional Specifications & Guardrails

| Dimension | Specification | Verification Mechanism |
| :--- | :--- | :--- |
| **Determinism** | 100% byte-for-byte identical output on repeated runs; zero non-deterministic timestamps, random seeds, or network calls. | `test_deterministic_reproducibility` (50 repeated executions). |
| **Privacy / PHI** | Strictly zero PHI. All cases use synthetic or pseudonymous identifiers (`CASE-[A-Z0-9]{4,12}`). No HIPAA Safe Harbor identifiers. | Regex schema enforcement; repo safety audits. |
| **Provenance Traceability** | Every criterion output embeds `criterion_id`, `rubric_version`, and canonical evidence IDs (e.g. `CANON-CH12-EVD-001`). | `test_criterion_level_audit_traceability`. |
| **Missing Data Semantics** | Missing data returns `INSUFFICIENT_DATA`; never defaulted to zero or normal (`DEC-WS-09`). | `test_missing_data_not_silently_zeroed`. |
| **Contradiction Detection** | Incompatible records (e.g. plates without screws, ORIF with 0 hardware) trigger `CONFLICTING_OPERATIVE_EVIDENCE`. | `test_adversarial_hardware_counts_conflict_with_operative_notes`. |
| **Imaging Decoupling** | Slicer imaging subsystem outputs technical measurements and mesh files only; never emits clinical outcome grades (`DEC-WS-10`). | Schema rejection of leaked clinical fields in `imaging_subsystem`. |
| **Test Quality Floor** | Minimum 100% test pass rate across all unit, integration, and adversarial suites before release. | Automated `python -m pytest` test suite (97/97 passing). |

---

## 6. Canonical Taxonomies & Shared Data Contracts

The framework adheres to strict, standardized ID conventions ensuring seamless contract integration across all modules:

- **Evidence Citation IDs:** `CANON-[CH/ATLAS/RES]-EVD-[001-999]` (e.g. `CANON-CH12-EVD-001`)
- **Outcome Criteria IDs:** `RUB-CRIT-[01-08]` (e.g. `RUB-CRIT-01`)
- **Complexity Criteria IDs:** `COMPLEX-CRIT-[01-09]` (e.g. `COMPLEX-CRIT-05`)
- **Project Decision IDs:** `DEC-WS-[001-999]` (e.g. `DEC-WS-015`)
- **Risk Register IDs:** `RSK-[CLN/TEC/DAT/INT]-[001-999]` (e.g. `RSK-CLN-01`)
- **Pseudonymous Case IDs:** `CASE-[A-Z0-9]{4,12}` (e.g. `CASE-SYN01`, `CASE-SC01`)

---

## 7. Sequential Deliverable-Based Phase Architecture

Progress is governed strictly by sequential deliverable milestones rather than artificial calendar timelines:

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                        SEQUENTIAL DELIVERABLE-BASED PROGRESSION                        │
├─────────┬──────────────────────────────────────────────────────────────┬───────────────┤
│ Phase   │ Scope & Primary Deliverable                                  │ Status        │
├─────────┼──────────────────────────────────────────────────────────────┼───────────────┤
│ **01**  │ Core Literature & Textbook Extraction (Fonseca Ch. 12)       │ **ACCEPTED**  │
│ **02**  │ Atlas Evidence Extraction & Table Structuring (Perry Ch. 19) │ **ACCEPTED**  │
│ **03**  │ Targeted PubMed/PMC Trauma Paper Extraction (14 papers)       │ **ACCEPTED**  │
│ **04**  │ Evidence Harmonization & Cross-Chapter Audit                 │ **ACCEPTED**  │
│ **05**  │ Candidate Rubric Specification & Open Decisions              │ **ACCEPTED**  │
│ **06**  │ Treatment Outcome Evaluator Core Engine & JSON Schemas       │ **ACCEPTED**  │
│ **07A** │ 3D Slicer Headless CLI Infrastructure & Adapter              │ **ACCEPTED**  │
│ **07B** │ Real Authorized Trauma CT Volumetric Extraction              │ **BLOCKED**   │
│ **08**  │ Repository Safety, Licensing & Readiness Audit               │ **ACCEPTED**  │
│ **09**  │ Imaging Pipeline Validation & Error Handling                 │ **ACCEPTED**  │
│ **10**  │ Surgical Complexity Engine & Adversarial Tests               │ **ACCEPTED**  │
│ **11**  │ Multidisciplinary Surgeon Delphi Review (Consensus Panel)    │ **IN PROGRESS │
│ **12**  │ Cross-Domain Complexity vs Outcome Discordance Integration   │ **PENDING**   │
└─────────┴──────────────────────────────────────────────────────────────┴───────────────┘
```

---

## 8. Milestone Acceptance & Quality Gates

A project phase is accepted by the Project Owner & Lead only when:
1. All defined phase deliverables are present at designated paths.
2. The complete automated test suite passes at 100% (zero regressions, $\ge 97$ tests).
3. No Protected Health Information (PHI) or unredistributable copyright assets are tracked.
4. All clinical claims strictly reflect verified literature citations with exact page numbers.
5. Pending decisions impacting the phase are formally resolved in the Decision Log.

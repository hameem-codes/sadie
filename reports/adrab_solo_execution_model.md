# ADRAB: Single-Owner Project Execution Model & Operating Framework

**Document Identifier:** `ADRAB-DOC-SOLO-EXEC-v1.0`  
**Effective Date:** 2026-11-20  
**Project Owner & Lead:** User ("Me")  
**Technical, Research, Architecture, Integration & Review Partner:** ChatGPT (Antigravity)  
**Distribution:** Project Owner & Lead, Technical Partner  
**Target Repositories:**  
- Primary: `D:/ML_Projects/adrab/adrab`
- Mirror: `D:/ML_Projects/adrab/sadie1`

---

## 1. Executive Summary & Ownership Architecture

The **Craniomaxillofacial (CMF) Trauma Outcome & Complexity Assessment Framework (ADRAB)** operates under a unified **Single-Owner Execution Model**. 

This operational framework replaces the previous two-person workstream division (Person A / Person B) with a cohesive, high-velocity collaboration between the human Project Owner & Lead and an advanced AI Technical & Research Partner.

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                          ADRAB SINGLE-OWNER GOVERNANCE MODEL                           │
├────────────────────────────────────────────────────────────────────────────────────────┤
│                                                                                        │
│                            ┌───────────────────────────────┐                           │
│                            │     PROJECT OWNER & LEAD      │                           │
│                            │             (User)            │                           │
│                            │  - Strategic Direction        │                           │
│                            │  - Final Approval Authority   │                           │
│                            │  - Phase Acceptance Signoff   │                           │
│                            │  - Clinical Scope Oversight   │                           │
│                            │  - Institutional Governance   │                           │
│                            └───────────────┬───────────────┘                           │
│                                            │                                           │
│                                            ▼                                           │
│                            ┌───────────────────────────────┐                           │
│                            │ TECHNICAL & RESEARCH PARTNER  │                           │
│                            │      (ChatGPT / Antigravity)  │                           │
│                            │  - Full-Stack Architecture    │                           │
│                            │  - Literature & Evidence R&D  │                           │
│                            │  - Evaluator & Schema Code    │                           │
│                            │  - Adversarial Test Suites    │                           │
│                            │  - Slicer CLI Integration     │                           │
│                            │  - Verification & Audit Logs  │                           │
│                            └───────────────────────────────┘                           │
│                                                                                        │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

### 1.1 Role Definitions
- **Project Owner & Lead (User):**
  - Holds sole executive authority over the ADRAB repository, data assets, clinical criteria, and release decisions.
  - Evaluates and executes determinations on all pending decision dockets (`DEC-WS-15` through `DEC-WS-19`).
  - Oversees institutional compliance, ethics authorization, and external surgeon panel recruitment for the Delphi study.
  - Grants formal acceptance signoff on each sequential project phase upon verification against objective criteria.
- **Technical, Research, Architecture, Integration & Review Partner (ChatGPT):**
  - Serves as the dedicated technical execution partner across all software, evidence, and verification tracks.
  - Synthesizes peer-reviewed surgical literature, extracts quantitative data tables, and verifies source citations.
  - Implements type-safe JSON Schemas, deterministic evaluation algorithms, and robust missing-data safeguards.
  - Authors comprehensive unit, integration, and adversarial test harnesses, maintaining a 100% test pass floor.
  - Integrates 3D Slicer headless CLI pipelines, ensuring complete decoupling between imaging metrics and clinical scores.
  - Conducts automated audits, maintains risk registers, and validates mirrored repository parity across `adrab` and `sadie1`.
- **Eliminated Roles:**
  - `Person A` (Clinical Lead) and `Person B` (Technical Lead) are permanently retired as separate project roles.
  - Artificial workstream boundaries, separate human branch handoffs, and fabricated task acknowledgements are fully eliminated.

---

## 2. Core Architectural Principles & Scope Retention

The transition to a single-owner model strictly preserves the foundational architectural distinctions and clinical safety rules established throughout Phases 01–10.

### 2.1 The Three Independent Clinical Pillars
ADRAB enforces an absolute separation between the three facets of craniomaxillofacial trauma management:

```
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│                           THE THREE CLINICAL PILLARS OF ADRAB                           │
├────────────────────────────┬────────────────────────────┬───────────────────────────────┤
│    SURGICAL COMPLEXITY     │    RADIOLOGICAL OUTCOME    │       CLINICAL RECOVERY       │
├────────────────────────────┼────────────────────────────┼───────────────────────────────┤
│ • Pre-/Intraoperative      │ • Postoperative 3D CT      │ • Postoperative Patient       │
│   Operative Burden         │   Anatomical Symmetry      │   Function & Symptoms         │
│ • 9 Parallel Criteria:     │ • Objective Measurements:  │ • 8 Parallel Domains:         │
│   - Fracture count & morph │   - 3D Surface RMSD (mm)   │   - Occlusion & MIO           │
│   - Exposed regions/bones  │   - Bony buttress alignment│   - Dietary progression       │
│   - Reduction difficulty   │   - Orbital volume (mL)    │   - V2/V3 neurosensory        │
│   - Procedures performed   │   - Implant position       │   - Soft-tissue/canthal symm. │
│   - Fixation hardware      │ • Decoupled from clinical  │   - Validated PROMs (FACE-Q)  │
│   - Soft-tissue injuries   │   grades (`DEC-WS-10`).    │   - Clavien-Dindo adverse     │
│   - Operative approaches   │ • Slicer CLI extraction    │     events & reoperations     │
│   - Duration & blood loss  │   (Phase 07A ready;        │ • Evaluated deterministically │
│   - Acute complications    │    Phase 07B real CT data  │   via `treatment_outcome_     │
│ • Evaluated deterministi-  │    blocked on `ISS-02`).   │   evaluator.py`.              │
│   cally via `surgical_     │                            │                               │
│   complexity_evaluator.py`.│                            │                               │
└────────────────────────────┴────────────────────────────┴───────────────────────────────┘
```

### 2.2 Mandatory Clinical Safety Guardrails
1. **Strict Prohibition of Composite Arithmetic Scoring (`DEC-WS-07`):**
   - Combining surgical complexity, radiological symmetry, or clinical recovery into a single scalar score, letter grade, percentage, or aggregate "pass/fail" rating is strictly prohibited.
   - Evaluator engine outputs permanently set composite scores to `None` (`PROHIBITED_UNVALIDATED_PARALLEL_PROFILES_ONLY`).
2. **Absolute Zero-Defaulting Prohibition (`DEC-WS-09`):**
   - Missing or unrecorded clinical observations (e.g. unrecorded MIO, unassessed nerve function) must **never** be treated as normal, healed, or zero.
   - Missing data yields explicit `DATA_INSUFFICIENT` / `INSUFFICIENT_DATA` review flags, preventing false reassurance.
3. **Automated Discordance & Paradox Detection:**
   - The engine flags discordances between anatomical restoration and functional outcome (e.g. anatomical orbital floor reconstruction with persistent diplopia, or simple single-plate surgery developing late osteomyelitis).
4. **Phase 07A vs Phase 07B Separation (`DEC-WS-15`):**
   - **Phase 07A (Software Infrastructure, Launcher & Adapter):** Accepted under software verification only (CLI runners verified, 14 contract tests passing).
   - **Phase 07B (Real Authorized Trauma CT Volumetric Extraction):** Strictly blocked under `ISS-02` pending formal ethics clearance and de-identification verification. Zero patient scans may be processed without institutional signoff.
5. **Zero-PHI & Strict De-Identification (`DEC-WS-17`):**
   - All cases must use synthetic or pseudonymous identifiers matching `^CASE-[A-Z0-9]{4,12}$`.
   - Real CT data ingestion requires 18-element HIPAA Safe Harbor de-identification and DICOM PS 3.15 Annex E compliance.

---

## 3. Sequential Deliverable-Based Execution Model

To maximize quality, eliminate artificial scheduling friction, and provide unambiguous milestone gating, ADRAB eliminates day-wise, week-wise, or calendar schedules in favor of **Sequential Deliverable-Based Phases**.

### 3.1 Phase Progression Rules
- **Deliverable-Centric Gating:** Work proceeds strictly in numbered phases (Phase 01 through Phase 12).
- **Sequential Prerequisite Flow:** Phase $N+1$ cannot be accepted until all deliverables and verification criteria of Phase $N$ are cleared or formally approved by the Project Lead.
- **Phase Definition Standard:** Every phase is structured with six mandatory sections:
  1. **Objective:** Concise statement of phase purpose and scope.
  2. **Tasks:** Granular technical, research, or clinical tasks executed by the Project Lead and Partner.
  3. **Expected Deliverables:** Concrete artifacts (CSVs, schemas, Python scripts, test suites, reports).
  4. **Verification Criteria:** Objective tests, quote audits, schema validations, or hash checks.
  5. **Blockers and Pending Decisions:** Explicit dependencies, risk items, and decisions requiring approval.
  6. **Acceptance Status:** Current formal status (`ACCEPTED`, `IN PROGRESS`, `BLOCKED`, `PENDING`).

---

## 4. Single-Owner Governance & Decision Authority

All architectural, clinical, and data-contract decisions are centralized into an integrated decision framework:

1. **Historic Decisions (DEC-01 through DEC-06):**
   - Formulate candidate clinical thresholds (ZMC RMSD, orbital volume vs diplopia, MIO cutoff, PROM aggregation, Clavien-Dindo, CT resolution floor).
   - Maintained in `UNDER SURGEON REVIEW` status; will be resolved empirically through the multidisciplinary Delphi consensus study (Phase 11).
2. **Accepted Architectural Standards (DEC-WS-07 through DEC-WS-14):**
   - Enforce core system invariants (no composite scores, complexity decoupling, zero-defaulting ban, Slicer decoupling, factor-ID taxonomies, textbook non-redistribution, extreme duration safeguards).
3. **Formal Project Lead Approval Docket (DEC-WS-15 through DEC-WS-19):**
   - Centralized review docket in [adrab_decision_review_sheet.md](file:///D:/ML_Projects/adrab/adrab/reports/adrab_decision_review_sheet.md) where the Project Lead explicitly enters formal determinations (`APPROVED`, `REJECTED`, or `REVISE`).

---

## 5. Technical Quality Assurance & Verification Protocol

The Technical & Research Partner (ChatGPT) enforces rigorous continuous quality verification:

- **100% Test Pass Floor:** The automated test harness (`python -m pytest`) must maintain a 100% pass rate across all unit, integration, and adversarial modules (current baseline: 97/97 passing).
- **Exact Mirror Parity:** Every approved report, schema, code change, and dataset must be mirrored between `D:/ML_Projects/adrab/adrab` and `D:/ML_Projects/adrab/sadie1` with identical SHA-256 cryptographic hashes.
- **Git Safety Protocol:** Zero commits, zero pushes, zero merges, and zero branch checkouts are executed without explicit instruction from the Project Lead. The working tree is preserved at all times.

---
*Approved for active governance by the ADRAB Project Owner & Lead.*

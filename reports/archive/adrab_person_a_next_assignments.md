# [ARCHIVED HISTORICAL RECORD]
> [!NOTE]
> **Archival Notice (2026-11-20):** This document reflects the historical two-person workstream planning model (Person A / Person B) which was formally restructured into the **Single-Owner Execution Model** (Project Lead & Owner: User; Partner: ChatGPT).
> This document is retained permanently for auditability, provenance, and historical traceability.
> Active project governance is superseded by:
> - [adrab_solo_execution_model.md](file:///D:/ML_Projects/adrab/adrab/reports/adrab_solo_execution_model.md)
> - [adrab_integrated_phase_tracker.md](file:///D:/ML_Projects/adrab/adrab/reports/adrab_integrated_phase_tracker.md)
> - [adrab_solo_project_transition_report.md](file:///D:/ML_Projects/adrab/adrab/reports/adrab_solo_project_transition_report.md)

---

# ADRAB: Workstream 1 Next Assignments (Person A — Clinical Lead)
### Action Plan: Factor Catalogue Audit, Delphi Questionnaire, Evidence Gap Documentation, and Versioned Baselines

**Document Identifier:** `TSK-WS1-PERSON-A-v1.0`  
**Effective Date:** 2026-11-17  
**Governance Authority:** ADRAB Project Lead  
**Assigned Owner:** Person A (Clinical Evidence & Rubric Lead)  
**Git Branch Ownership:** `workstream/clinical-rubric` (Direct pushes to `main` strictly prohibited)  
**Primary Artifact Boundaries:** `data/extracted/*`, `data/*.csv`, `reports/*evidence*.md`, `reports/*rubric*.md`  
**Code Boundary Warning:** Person A does **not** edit Python engine code (`src/`) or JSON schemas (`schemas/`). Any clinical change is expressed via CSV rubrics and logged as an ADR.

---

## 1. Executive Summary & Objective

As Clinical Lead for Workstream 1, your immediate objective across Weeks 2–4 is to transition the ADRAB clinical framework from an internal developmental baseline into an externally defensible, peer-reviewed clinical consensus standard.

Your assignments are organized into four prioritized work packages:
1. **Work Package A.1:** Complete Clinical Factor Catalogue & Citation Audit.
2. **Work Package A.2:** Prepare Modular Digital Delphi Questionnaire (Round 1).
3. **Work Package A.3:** Systematically Document Scientific Evidence Gaps.
4. **Work Package A.4:** Maintain Strict Rubric Versioning & Baseline Governance.

---

## 2. Work Package A.1: Complete Clinical Factor Catalogue Audit

### Scope & Mandate
Review and cross-verify every clinical citation and empirical evidence entry in `data/extracted/` to ensure zero unsupported claims and 100% provenance traceability.

### Action Items
- [ ] **Fonseca Chapter 12 Re-Verification:**
  - Verify all 12 rows in `data/extracted/chapter_12_evidence.csv` against primary reference: Fonseca et al., *Oral and Maxillofacial Trauma*, 4th Ed., Chapter 12.
  - Confirm exact page numbers (pp. 232–247) for every biomechanical statement regarding midfacial buttresses (nasomaxillary, zygomaticomaxillary, pterygomaxillary) and mandibular load-bearing mechanics.
  - Run `python src/verify_full_quotes.py` to confirm zero quote truncation or transcription drift.
- [ ] **Perry & Holmes Atlas Chapter 19 Verification:**
  - Verify all operative sequence records in `data/extracted/atlas_chapter_20_evidence.csv` against Perry & Holmes, *Atlas of Operative Maxillofacial Trauma Surgery*, Chapter 19 (pp. 805–818).
  - Confirm standardization of surgical access columns (coronal flap, transconjunctival, subciliary, transoral).
- [ ] **Canonical ID Synchronization (`DEC-WS-12`):**
  - Ensure every row in all extraction CSVs adheres strictly to the canonical ID taxonomy: `CANON-CH12-EVD-[001-999]`, `CANON-ATLAS-CH19-EVD-[001-999]`, and `CANON-RES-EVD-[001-999]`.
  - Flag any legacy unmapped IDs for reconciliation.

---

## 3. Work Package A.2: Prepare Delphi Questionnaire Instrument

### Scope & Mandate
Transform `data/phase_05_surgeon_review_template.csv` into a finalized, clinician-friendly digital Delphi survey instrument ready for deployment to the 8–10 expert surgeon panel under `reports/adrab_delphi_study_protocol_draft.md`.

### Action Items
- [ ] **Structure Into 3 Cognitive Modules (~15 min each):**
  - **Module 1 (Outcome Domains & Open Decisions):** Structure questions for `DEC-01` through `DEC-06` (ZMC RMSD 2.0 mm symmetry, orbital volume delta $< 1.5\text{ mL}$, MIO 35 mm trismus, PROM aggregation prohibition, Clavien-Dindo 5-tier complication mapping, and CT slice thickness partial-volume warning).
  - **Module 2 (Surgical Complexity Criteria):** Structure questions for Criteria 1–9 (comminution severity, regional bone involvement, reduction difficulty, hardware burden, soft-tissue repair, approaches, duration, operative crises).
  - **Module 3 (Clinical Edge Cases & Gaps):** Structure open-ended clinical critique prompts for regional trauma variations, panfacial trauma sequencing, and unrecorded parameters.
- [ ] **Likert & Consensus Framing:**
  - Standardize all quantitative questions on a 5-point Likert scale (1 = Strongly Disagree, 2 = Disagree, 3 = Neutral / Uncertain, 4 = Agree, 5 = Strongly Agree).
  - Provide an explicit "Clinical Rationale / Comments" text box under every question to capture qualitative feedback.
  - Frame the consensus rule clearly in survey instructions ($\ge 80\%$ agreement threshold required for baseline inclusion).
- [ ] **Delivery Package:**
  - Commit the finalized survey layout to `reports/delphi_round_1_questionnaire_text.md`.
  - Provide a machine-readable column mapping in `data/research/delphi_questionnaire_map.csv`.

---

## 4. Work Package A.3: Systematically Document Scientific Evidence Gaps

### Scope & Mandate
Update and maintain the evidence gap register (`reports/surgical_complexity_evidence_gaps.md`) and draft a companion gap analysis for treatment outcomes to guide future clinical trials.

### Action Items
- [ ] **Biomechanical Paywall Boundary Documentation:**
  - Explicitly maintain the distinction between `VERIFIED_PRIMARY_SOURCE` (full text accessed) and `VERIFIED_ABSTRACT_ONLY` (abstract only) for Kroon et al. 1991, Nagase et al. 2005, and Mosbah et al. 2003.
  - Prohibit inferring granular numerical parameters (such as fatigue cycles or screw pull-out forces) that are not directly stated in the verified abstract text.
- [ ] **Observer Reliability Gaps (Fracture Comminution):**
  - Re-document Mittermiller et al. (2019, PMC6834479) findings regarding modest inter-rater agreement on fracture comminution ($\kappa = 0.59$) versus anatomical location ($\kappa = 0.69$).
  - Articulate why ADRAB cannot use comminution as an unadjusted scalar multiplier without surgeon review.
- [ ] **Operative Duration Confounding:**
  - Document the confounding factors of surgical duration (resident training, anesthesia delays, difficult airway, multi-team changeovers) in CMF trauma literature to justify descriptive categorization over continuous linear scoring.

---

## 5. Work Package A.4: Maintain Strict Rubric Versioning & Baseline Governance

### Scope & Mandate
Uphold `DEC-WS-19` (Candidate Rubric Baseline Freeze) on `workstream/clinical-rubric`.

### Action Items
- [ ] **Baseline Freeze Discipline:**
  - Maintain `data/surgical_complexity_rubric_v1.csv` and `data/phase_05_candidate_rubric.csv` as immutable Candidate v1.0 baselines.
  - **Do NOT modify criteria, point weights, or thresholds** during active software testing or Delphi distribution.
- [ ] **Rubric v2.0 Staging:**
  - Prepare a working branch copy (`data/working/rubric_v2_staging.csv`) where proposed adjustments will be drafted *only* after Delphi Round 1 consensus data is collated and reviewed by the Project Lead.
- [ ] **Architectural Decision Logging:**
  - If any clinical definition requires clarification or adjustment, author a formal ADR entry following `DEC-WS-14` template in `reports/adrab_two_workstream_decision_log.md` and submit for Project Lead review.

---

## 6. Deliverable Checklist & Milestones

| Deliverable ID | Description | Target Path | Target Date | Gate Dependency |
| :---: | :--- | :--- | :---: | :---: |
| **A-DEL-01** | Verified Fonseca & Perry CSV Tables | `data/extracted/*` | Week 2 Gate | Phase 01/02 Audit |
| **A-DEL-02** | Delphi Round 1 Modular Questionnaire Text | `reports/delphi_round_1_questionnaire_text.md` | Week 2 Gate | Unblocks `ISS-01` |
| **A-DEL-03** | Comprehensive Evidence Gap Analysis | `reports/surgical_complexity_evidence_gaps.md` | Week 3 Gate | Pre-Delphi Review |
| **A-DEL-04** | Delphi Round 1 Response Triage Report | `reports/phase_11_delphi_round_1_triage.md` | Week 4 Gate | Milestone 2 Gate |


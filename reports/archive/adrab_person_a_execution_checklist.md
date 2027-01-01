# [ARCHIVED HISTORICAL RECORD]
> [!NOTE]
> **Archival Notice (2026-11-20):** This document reflects the historical two-person workstream planning model (Person A / Person B) which was formally restructured into the **Single-Owner Execution Model** (Project Lead & Owner: User; Partner: ChatGPT).
> This document is retained permanently for auditability, provenance, and historical traceability.
> Active project governance is superseded by:
> - [adrab_solo_execution_model.md](file:///D:/ML_Projects/adrab/adrab/reports/adrab_solo_execution_model.md)
> - [adrab_integrated_phase_tracker.md](file:///D:/ML_Projects/adrab/adrab/reports/adrab_integrated_phase_tracker.md)
> - [adrab_solo_project_transition_report.md](file:///D:/ML_Projects/adrab/adrab/reports/adrab_solo_project_transition_report.md)

---

# ADRAB: Person A Detailed Execution Checklist (Week 2)
### Clinical Factor Catalogue Audit, Citation Traceability, Delphi Questionnaire Preparation, Evidence Gaps, and Rubric Version Control

**Document Identifier:** `CHK-WS1-PERSON-A-WEEK02-v1.0`  
**Effective Date:** 2026-11-18  
**Governance Authority:** ADRAB Project Lead  
**Assigned Lead:** Person A (Clinical Evidence & Rubric Lead)  
**Git Branch Ownership:** `workstream/clinical-rubric`  
**Execution Standard:** Zero-Fabrication, Strict Citation Verification, Full-Text vs. Abstract Scoping, Candidate Freeze Enforcement

---

## 1. Clinical Factor Catalogue Audit Checklist

| Item ID | Task Scope & Verification Target | Primary Reference Location | Verifiable Evidence / Status | Sign-off Check |
| :---: | :--- | :--- | :--- | :---: |
| **A-CHK-01** | Audit 12 Fonseca Ch. 12 evidence records for midfacial buttress load transmission and anatomy. | Fonseca 4th Ed. Chapter 12 (pp. 232–247) | `data/extracted/chapter_12_evidence.csv`<br>`reports/chapter_12_evidence_audit.md` | `[X] AUDITED` |
| **A-CHK-02** | Reconcile quote verification discrepancies flagged by `src/verify_full_quotes.py`: `CH12-EVD-013` (p. 260), `CH12-EVD-018` (p. 263), `CH12-EVD-022` (p. 265), and `CH12-EVD-023` (p. 265). | Fonseca 4th Ed. Chapter 12 (pp. 260–265) | Run `verify_full_quotes.py`; confirm whether minor text variations are hyphenation or optical scan artifacts. | `[ ] IN PROGRESS` |
| **A-CHK-03** | Audit 20 Perry & Holmes Atlas Ch. 19 operative sequencing records (coronal flap, transconjunctival, orbital floor, and secondary revision). | Perry & Holmes Atlas Ch. 19 (pp. 805–818) | `data/extracted/atlas_chapter_20_evidence.csv`<br>`reports/atlas_chapter_20_summary.md` | `[X] AUDITED` |
| **A-CHK-04** | Reconcile quote verification discrepancy for `ATLAS-CH19-EVD-019` (p. 819 follow-up quote). | Perry & Holmes Atlas Ch. 19 (p. 819) | Run `verify_full_quotes.py`; adjust whitespace normalization in CSV. | `[ ] IN PROGRESS` |
| **A-CHK-05** | Audit 14 PubMed/PMC clinical trauma trial records across fracture distributions and complication rates. | 14 Verified PMC Trials (Bly 2013, Whitehouse 1994, Mittermiller 2019, etc.) | `data/extracted/research_paper_registry.csv`<br>`data/extracted/research_evidence_batch_01.csv` | `[X] AUDITED` |

---

## 2. Citation Traceability Checklist

| Item ID | Task Scope & Verification Target | Taxonomy Rule (`DEC-WS-12`) | Verification Standard | Sign-off Check |
| :---: | :--- | :--- | :--- | :---: |
| **A-CHK-06** | Enforce Canonical Evidence ID prefixes across all extraction files (`CANON-CH12-EVD-*`, `CANON-ATLAS-CH19-EVD-*`, `CANON-RES-EVD-*`). | `DEC-WS-12` Standard | Zero legacy un-prefixed IDs in active CSVs. | `[X] VERIFIED` |
| **A-CHK-07** | Verify volume, chapter, and page-level precision for all biomechanical statements. | Citation Standard | Every row contains explicit `page_start`, `page_end`, and `exact_quote`. | `[X] VERIFIED` |
| **A-CHK-08** | Verify DOI and PMCID resolution for all 14 clinical trial records. | NCBI PubMed/PMC Registry | Resolves active external links without broken identifiers. | `[X] VERIFIED` |
| **A-CHK-09** | Confirm cross-chapter evidence reconciliation file (`phase_04_1_verification_reconciliation.csv`) matches active rubric rows. | Phase 04 Pipeline | `tests/test_phase_04_pipeline.py` passes (9/9). | `[X] VERIFIED` |

---

## 3. Delphi Questionnaire Preparation Checklist

| Item ID | Task Scope & Verification Target | Reference Protocol | Required Output Artifact | Sign-off Check |
| :---: | :--- | :--- | :--- | :---: |
| **A-CHK-10** | Finalize modular 3-part layout (~15 min each): Module 1 (Outcomes & Open Decisions DEC-01..06), Module 2 (Complexity Criteria 1..9), Module 3 (Edge cases & narrative critique). | `reports/adrab_delphi_study_protocol_draft.md` Section 5 | `reports/delphi_round_1_questionnaire_text.md` | `[ ] IN PROGRESS` |
| **A-CHK-11** | Standardize 5-point Likert scales (1=Strongly Disagree to 5=Strongly Agree) with mandatory "Clinical Rationale" text box on every item. | Delphi Standard | Consistent response schema across all survey items. | `[ ] IN PROGRESS` |
| **A-CHK-12** | Embed candidate threshold plausibility prompts for `DEC-01` (ZMC RMSD 2.0 mm), `DEC-02` (Orbital vol delta $<1.5\text{ mL}$ vs diplopia), and `DEC-03` (MIO 35 mm trismus). | `data/phase_05_surgeon_review_template.csv` | Clearly frames candidate rules as proposals requiring validation. | `[ ] IN PROGRESS` |
| **A-CHK-13** | Prepare standardized panelist invitation package and informed consent brief. | `reports/adrab_delphi_study_protocol_draft.md` Section 4 | `reports/delphi_surgeon_invitation_package.md` | `[ ] IN PROGRESS` |
| **A-CHK-14** | Compile prospective 14-surgeon outreach roster across OMFS (6), PRS (4), and Oto-HNS (4) satisfying eligibility criteria. | Protocol Section 2 & 3 | Zero fabricated commitments; prospective roster for Lead outreach. | `[ ] IN PROGRESS` |

---

## 4. Evidence Gaps Documentation Checklist

| Item ID | Task Scope & Verification Target | Underlying Evidence Constraint | Target Documentation | Sign-off Check |
| :---: | :--- | :--- | :--- | :---: |
| **A-CHK-15** | Maintain explicit distinction between full-text access and abstract-only access for paywalled biomechanical papers (Kroon 1991, Nagase 2005, Mosbah 2003). | Copyright & Paywall boundaries | `reports/surgical_complexity_evidence_gaps.md` Section 3 (Gap 4) | `[X] DOCUMENTED` |
| **A-CHK-16** | Document observer reliability limitations for fracture comminution morphology ($\kappa = 0.59$) versus anatomical location ($\kappa = 0.69$). | Mittermiller et al. (2019, PMC6834479) | Evidence Gap 3: Justifies dual-track reporting. | `[X] DOCUMENTED` |
| **A-CHK-17** | Document operative duration confounding in CMF trauma (resident training, airway delay, multi-team changeover). | Clinical Confounding | Evidence Gap 2: Justifies descriptive time bands (<150, 150-300, >300 min). | `[X] DOCUMENTED` |
| **A-CHK-18** | Document absence of empirical relative weights across surgical procedures and hardware burdens. | Absence of published scalar scoring | Evidence Gap 1: Justifies prohibition of arithmetic composite scoring. | `[X] DOCUMENTED` |

---

## 5. Candidate Rubric Version Control Checklist

| Item ID | Task Scope & Verification Target | Governance Rule | Enforcement Mechanism | Sign-off Check |
| :---: | :--- | :--- | :--- | :---: |
| **A-CHK-19** | Enforce baseline freeze on `data/surgical_complexity_rubric_v1.csv` and `data/phase_05_candidate_rubric.csv`. | `DEC-WS-19` Mandate | Zero in-place edits to Candidate v1.0 files during Delphi deployment. | `[X] FROZEN` |
| **A-CHK-20** | Stage proposed post-Delphi criteria adjustments in isolated working directory (`data/working/rubric_v2_staging.csv`). | Branching & Staging Policy | Protects software test harness from moving-target rubric definitions. | `[ ] ACTIVE` |
| **A-CHK-21** | Ensure all clinical criteria updates follow the Architectural Decision Record (ADR) format in `reports/adrab_two_workstream_decision_log.md`. | `DEC-WS-14` Template | Formal logging of all proposed clinical alterations. | `[X] ENFORCED` |
| **A-CHK-22** | Commit work exclusively to `workstream/clinical-rubric` without attempting direct pushes to `main`. | `DEC-WS-11` Policy | Branch protection gate enforced by Project Lead. | `[X] ENFORCED` |


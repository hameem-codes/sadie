# ADRAB: Comprehensive Risk & Issue Register

**Document Identifier:** `RSK-REG-ADRAB-v1.1`  
**Effective Date:** 2026-11-20  
**Project Owner & Lead:** User ("Me")  
**Technical & Research Partner:** ChatGPT (Antigravity)  
**Operating Framework:** [ADRAB Single-Owner Execution Model](file:///D:/ML_Projects/adrab/adrab/reports/adrab_solo_execution_model.md)  
**Repository:** `D:\ML_Projects\adrab\adrab` (Mirror: `D:\ML_Projects\adrab\sadie1`)  

---

## 1. Risk Management Framework & Severity Matrix

Risks are assessed across two dimensions on a 1–5 scale:
- **Likelihood (L):** 1 (Rare), 2 (Unlikely), 3 (Possible), 4 (Likely), 5 (Almost Certain)
- **Impact (I):** 1 (Negligible), 2 (Minor), 3 (Moderate), 4 (Major), 5 (Critical)
- **Risk Score (RS) = $L \times I$:**
  - **Critical (16–25):** Immediate executive / Project Lead intervention required.
  - **High (10–15):** Structured mitigation plan with phase-gated review.
  - **Medium (5–9):** Monitored within regular execution cycles.
  - **Low (1–4):** Accepted risk; periodic audit.

---

## 2. Master Risk Register

| Risk ID | Category | Title & Risk Description | L | I | RS | Owner | Status | Mitigation Strategy |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- | :---: | :--- |
| **RSK-CLN-01** | Clinical | **Premature Clinical Threshold Adoption:** External users treat candidate monitoring thresholds (e.g. $\text{MIO} < 35\text{ mm}$, $\text{RMSD} < 2.0\text{ mm}$) as validated clinical diagnostic criteria. | 4 | 5 | **20** | Project Lead | **MITIGATING** | Embed mandatory disclaimer strings in all output JSON payloads. Mark all thresholds as `PENDING_SURGEON_VALIDATION` in CSVs and schemas. Lock composite scoring permanently to `None` (`DEC-WS-07`). |
| **RSK-CLN-02** | Clinical | **Comminution Grading Reliability Ceiling:** Modest inter-rater agreement on fracture comminution and morphology ($\kappa = 0.59$, Mittermiller 2019) causes rater variance in Criterion 1. | 4 | 3 | **12** | Partner / Lead | **OPEN** | Dual-track scoring in Criterion 1: evaluate objective anatomical location counts ($\kappa = 0.69$) independently from morphological comminution; flag morphology as lower-agreement in audit notes. |
| **RSK-CLN-03** | Clinical | **Surgeon Panel Recruitment & Attrition:** CMF trauma surgeons face severe clinical time constraints, causing delays in Delphi review rounds. | 4 | 4 | **16** | Project Lead | **OPEN** | Streamline survey into asynchronous, structured 15-minute digital survey blocks. Target a panel of 8–10 surgeons across OMFS, PRS, and ENT to absorb attrition. |
| **RSK-TEC-01** | Technical | **Dual-Repository Desynchronization:** Discrepancies between primary repo (`adrab`) and UI mirror (`sadie1`) cause release drift. | 2 | 4 | **8** | Partner | **MITIGATING** | Automated SHA-256 hash parity verification across all governance documents, schemas, and code before milestone acceptance. |
| **RSK-TEC-02** | Technical | **3D Slicer Runtime Environment Drift:** 3D Slicer updates or headless execution failures across diverse OS environments break imaging integration. | 2 | 4 | **8** | Partner | **MITIGATING** | Multi-tiered executable discovery (CLI flag, env vars, PATH, dynamic globbing) in `slicer_launcher.py`. Validated environment status `READY` on Slicer 5.12.4. |
| **RSK-TEC-03** | Technical | **Silent Zero-Defaulting Regression:** Future code edits accidentally convert `None` or omitted inputs into zero, distorting medical evaluation. | 3 | 5 | **15** | Partner | **MITIGATING** | Implemented 10 adversarial unit tests in `test_surgical_complexity_evaluator.py`. Verification gates block any release failing missing-data assertions (`DEC-WS-09`). |
| **RSK-DAT-01** | Data/Privacy | **Inadvertent PHI Exposure:** Clinical test volumes or trial charts contain lingering DICOM metadata tags (patient name, MRN, date of birth). | 2 | 5 | **10** | Project Lead | **MITIGATING** | Strict regex schema validation (`^CASE-[A-Z0-9]{4,12}$`). Pre-ingestion audit protocol stripping 18 HIPAA Safe Harbor tags prior to processing (`DEC-WS-17`). |
| **RSK-DAT-02** | Legal/IP | **Commercial Textbook Copyright Redistribution:** Commercial trauma textbook PDFs (~444 MB) accidentally staged or committed to Git. | 1 | 5 | **5** | Project Lead | **CLOSED** | Verified `.gitignore` exclusions (`references/originals/*`). Packfile audit confirmed 0 textbook bytes committed (~434 KB repo). Periodic packfile audits (`DEC-WS-13`). |
| **RSK-INT-01** | Integration | **Taxonomy & Schema Property Mismatch:** Discrepancy between CSV evidence columns and JSON schema properties. | 2 | 4 | **8** | Partner | **MITIGATING** | Established canonical Factor-ID protocol (`DEC-WS-12`). All IDs follow strict canonical prefixes (`CANON-EVD-xxx`, `RUB-CRIT-xx`, `COMPLEX-CRIT-xx`). |

---

## 3. Active Issues & Blockers Register

| Issue ID | Category | Title & Detailed Problem Statement | Scope | Lead Owner | Target Phase | Active Status |
| :--- | :--- | :--- | :---: | :--- | :---: | :---: |
| **ISS-01** | Clinical | **Surgeon Panel Package Ready but Not Dispatched:** Candidate rubric items are drafted, but recruitment and formal dispatch of the digital Delphi survey to external trauma surgeons remains pending. | Phase 11 | Project Lead | Phase 11 Gate | **ACTIVE BLOCKER** |
| **ISS-02** | Imaging | **Slicer Headless Scan Awaiting Authorized De-identified DICOM:** Slicer launcher and pipeline are verified `READY` (Phase 07A Accepted), but end-to-end execution on an authorized clinical CT scan volume in `data/input/` (Phase 07B) remains pending. | Phase 07B | Project Lead | Phase 07B Gate | **ACTIVE BLOCKER** |
| **ISS-03** | Integration | **Working Tree Audit & Preservation:** The local `adrab` working tree contains uncommitted files from Phases 08–10. In accordance with Lead mandate, all files must be preserved without commit/push. | Repository | Project Lead / Partner | Ongoing | **PRESERVED** |
| **ISS-04** | Clinical | **Open Clinical Decisions (DEC-01 to DEC-06) Unresolved:** Core parameters (ZMC RMSD cutoff, orbital volume vs diplopia, MIO formula, Clavien-Dindo) await formal Delphi panel consensus rounds. | Phase 11 | Project Lead | Phase 11 Gate | **IN PROGRESS** |

---

## 4. Escalation & Quality Review Protocol

1. **Immediate Escalation to Project Owner & Lead:**
   - Any detection of Protected Health Information (PHI) in any repository file.
   - Any attempt to introduce commercial textbook source files into Git tracking.
   - Any regression in the automated test suite below 100% pass rate.
2. **Phase Milestone Reviews:**
   - At the conclusion of each sequential phase, the Project Lead and Technical Partner review this register.
   - Closed issues are archived; newly identified risks are assigned an ID and mitigation strategy immediately.

# ADRAB: Multidisciplinary Delphi Study Protocol (Draft)
### Expert Consensus Calibration for Craniomaxillofacial Surgical Complexity and Postoperative Outcome Rubrics

**Document Identifier:** `PROT-DELPHI-ADRAB-v1.0-DRAFT`  
**Effective Date:** 2026-11-17  
**Governance Authority:** ADRAB Project Lead  
**Clinical Workstream Lead:** Person A (`workstream/clinical-rubric`)  
**Technical Integration Lead:** Person B (`workstream/postop-engine`)  
**Regulatory Status:** Developmental Research Protocol — **All Unapproved Methodological Choices Labeled as PROPOSED**  
**Panel Commitment Status:** **No Surgeon Commitments or Names Fabricated; Recruitment Pending Execution**

---

## 1. Study Purpose and Scope

### 1.1 Purpose
The objective of this modified Delphi consensus study is to establish multidisciplinary clinical expert consensus on:
1. **Face and Content Validity:** The comprehensiveness, clinical clarity, and anatomical completeness of the candidate **8 Postoperative Treatment Outcome Domains** and candidate **9 Surgical Complexity Criteria**.
2. **Clinical Threshold Calibration:** Evaluation of proposed literature-derived numerical boundaries (e.g., ZMC 3D symmetry RMSD $< 2.0\text{ mm}$, maximal incisal opening trismus threshold $< 35\text{ mm}$, orbital volume delta $< 1.5\text{ mL}$).
3. **Resolution of Open Clinical Decisions:** Formal consensus resolution of foundational decisions `DEC-01` through `DEC-06` as cataloged in `reports/phase_05_open_decisions.md`.
4. **Relative Severity & Weighting Bounds:** Qualitative and categorical calibration of high-morbidity surgical constructs (e.g., comminution vs. location, reconstruction plate burden, extended surgical exposures) without premature mathematical collapse into unvalidated composite scores.

### 1.2 Scope Boundaries
- **In-Scope:** Adult craniomaxillofacial (CMF) trauma reconstruction (mandible, midface/ZMC, orbit, NOE, frontal sinus, panfacial injuries) at intermediate (6–12 weeks) and long-term (6–24 months) postoperative intervals.
- **Out-of-Scope:** Primary acute triage algorithms, automated surgical cutting guide generation, virtual surgical planning software clearance, and pediatric craniofacial anomalies.

---

## 2. Expert Eligibility Criteria *(PROPOSED)*

To ensure that consensus reflects high-level surgical expertise and clinical credibility, panelists must satisfy the following explicit eligibility criteria prior to enrollment:

1. **Board Certification:** Active board certification (or international equivalent) in one of the three primary CMF reconstructive surgical disciplines:
   - Oral and Maxillofacial Surgery (OMFS / ABOMS / FDSRCS).
   - Plastic and Reconstructive Surgery (PRS / ABPS / FRCS-Plast).
   - Otolaryngology – Head and Neck Surgery / Facial Plastic Surgery (Oto-HNS / ABOto).
2. **Clinical Trauma Volume:** Minimum of 5 years in post-residency/fellowship independent operative practice with an active facial trauma caseload ($\ge 25$ major operative CMF trauma reconstructions per calendar year).
3. **Institutional Affiliation:** Current appointment at a designated Level 1 or Level 2 Regional Adult Trauma Center or tertiary academic medical center.
4. **Scholarly & Clinical Engagement:** Demonstrable clinical or academic engagement in facial trauma management, fracture fixation, or clinical outcomes research (peer-reviewed publications, AO/CMF faculty affiliation, or departmental trauma director role).
5. **Conflict of Interest Disclosure:** Full disclosure of any financial, commercial, or consultative relationships with fixation hardware manufacturers or commercial software developers.

---

## 3. Proposed Panel Composition *(PROPOSED)*

- **Target Panel Size:** **8 to 10 board-certified CMF trauma surgeons**.
- **Methodological Justification:** Expert Delphi methodology literature (Akins et al. 2005; Campbell et al. 2007) establishes that in homogeneous specialist groups where experts share specialized clinical knowledge, 8–12 panelists yield stable reliability coefficients ($\ge 0.80$) while preventing high coordination attrition.
- **Proposed Specialty Stratification:**
  - 4 Oral and Maxillofacial Surgeons (Focus: Occlusion, mandibular biomechanics, load-bearing fixation).
  - 3 Plastic and Reconstructive Surgeons (Focus: Orbital reconstruction, soft-tissue aesthetics, coronal exposures).
  - 3 Otolaryngologists – Head and Neck Surgeons (Focus: Frontal sinus cranialization, NOE complex, transnasal endoscopy).
- **Geographic & Institutional Diversity:** Minimum of 3 distinct academic trauma institutions represented to prevent single-center procedural bias.

---

## 4. Recruitment Process *(PROPOSED)*

1. **Candidate Identification (Days 1–3):** The Project Lead and Person A identify a prospective roster of 14 qualified candidates meeting the eligibility criteria.
2. **Formal Outreach (Days 3–7):** Dispatch blinded, standardized study invitation letters outlining study scope, time commitments, and non-commercial academic research intent.
3. **Informed Consent & Demographic Onboarding (Days 7–10):** Enrolled panelists complete a digital onboarding form confirming eligibility, years in practice, approximate annual trauma case volume, and primary reconstructive focus.
4. **Panel Quorum Threshold:** Formal study launch requires a minimum of 8 fully executed commitments. If fewer than 8 enroll, recruitment will be extended by 5 business days.

---

## 5. Round 1 Questionnaire Structure

The Round 1 survey instrument is derived directly from `data/phase_05_surgeon_review_template.csv` and `data/surgical_complexity_rubric_v1.csv`. To minimize cognitive fatigue, the instrument is divided into three modular sections of approximately 15 minutes each:

### Module 1: Treatment Outcome Domains (DEC-01 to DEC-06)
- Evaluates 8 outcome domains across 21 clinical constructs.
- **Key Consensus Items:**
  - `DEC-01`: ZMC 3D Surface Distance Symmetry — Plausibility of RMSD $< 2.0\text{ mm}$ candidate monitoring threshold.
  - `DEC-02`: Orbital Volume vs. Functional Diplopia — Clinical validity of decoupling anatomical volume delta ($\Delta < 1.5\text{ mL}$) from independent ocular motility/diplopia assessment.
  - `DEC-03`: Trismus & MIO Recovery — Clinical boundary for Maximal Incisal Opening ($< 35\text{ mm}$ vs. age/sex stratification).
  - `DEC-04`: PROM Aggregation — Clinical concurrence on strictly prohibiting arithmetic sum scores of patient-reported outcomes.
  - `DEC-05`: Clavien-Dindo Adaptation — Appropriateness of a 5-tier classification for maxillofacial surgical complications.
  - `DEC-06`: Imaging Slice Thickness — Acceptability of flagging partial volume error when CT slice thickness exceeds $1.5\text{ mm}$.

### Module 2: Surgical Complexity Criteria (Criteria 1 to 9)
- Evaluates 9 intraoperative surgical complexity dimensions.
- **Key Consensus Items:**
  - `COMP-01`: Fracture Severity — Distinguishing comminuted segmental fractures from simple displaced fractures.
  - `COMP-03`: Computer Navigation & PSI — Attribution policy across reduction complexity vs. procedural execution.
  - `COMP-05`: Fixation Hardware Burden — Weighting 2.4/2.7 mm load-bearing reconstruction plates vs. 1.5/2.0 mm miniplates.
  - `COMP-06`: Systemic & Cervical Trauma — Impact of Denis 3-column unstable C-spine injuries on surgical risk tiering.
  - `COMP-08`: Operative Duration — Plausibility of duration bands (<150 min, 150–300 min, >300 min) and the 12-hour recording alert.

### Module 3: Open-Ended Clinical Critique & Gap Identification
- Structured narrative prompts eliciting unaddressed surgical nuances, regional trauma variations, and clinical edge cases.

---

## 6. Round 2 Feedback Process *(PROPOSED)*

1. **Collation & Blinding:** Following Round 1 closure, responses are aggregated. All qualitative remarks are blinded to panelist identity.
2. **Statistical Summary Generation:** Compute percentage agreement, median score, and interquartile range (IQR) for every quantitative Likert item.
3. **Controlled Feedback Dossier:** Each panelist receives an individualized report displaying:
   - The panel's aggregate distribution (percentages, median, IQR).
   - The panelist's own Round 1 response.
   - De-identified narrative comments submitted by peers.
4. **Targeted Round 2 Re-evaluation:** Panelists re-evaluate items where consensus was not achieved in Round 1 ($\text{Agreement} < 80\%$). Panelists may either modify their response in light of group feedback or maintain their original rating by providing a brief clinical rationale.

---

## 7. Consensus Definition and Proposed Threshold *(PROPOSED)*

- **Consensus Threshold:** **$\ge 80\%$ agreement** among participating panelists.
  - *For 5-point Likert scales (1 = Strongly Disagree to 5 = Strongly Agree):* Defined as $\ge 80\%$ of respondents rating an item as either **4 (Agree)** or **5 (Strongly Agree)**, OR $\ge 80\%$ rating as **1 (Strongly Disagree)** or **2 (Disagree)** for negative consensus.
- **Categorization of Items Following Round 2:**
  - **Consensual Inclusion ($\ge 80\%$ positive):** Formally incorporated into Rubric v2.0 baseline.
  - **Consensual Exclusion ($\ge 80\%$ negative):** Formally removed from the automated rubric.
  - **Controversial / Non-Consensus ($50\%\text{--}79\%$ agreement):** Retained only as optional manual review parameters; prohibited from automated scoring; flagged in clinical output with detailed divergence disclosure.

---

## 8. Handling of Disagreement and Clinical Divergence

In surgical trauma, persistent disagreement often reflects genuine clinical heterogeneity (e.g., differences in regional fixation protocols or training philosophies between OMFS and Plastic Surgery). Rather than forcing artificial uniformity:
1. **Preservation of Minority Opinions:** All minority rationales will be documented in the final study report (`reports/phase_11_delphi_consensus_report.md`).
2. **Dual-Track Evaluation:** Where consensus fails on morphological scoring (such as fracture comminution), the engine will implement dual-track reporting: providing an objective count of anatomical bone regions while reporting comminution with an explicit observer reliability disclaimer ($\kappa = 0.59$).
3. **Stopping Rule:** The Delphi process terminates strictly after **Round 2**. Introducing Round 3 risks participant fatigue and compliance attrition without substantial consensus gain.

---

## 9. Anonymity and Confidentiality

- **Quasi-Anonymity Protocol:** Panelists are known to the Project Lead and Person A for recruitment and tracking purposes, but remain strictly anonymous to each other throughout both survey rounds and feedback dossiers.
- **Data De-identification:** Survey data is tagged with randomized panelist codes (`SURG-01` through `SURG-10`).
- **Publication Anonymity:** Group consensus data will be reported in the aggregate. Individual panelist quotes will be de-identified unless explicit written consent is obtained for collaborative co-authorship.

---

## 10. Data Collection, Storage, and Security

- **Collection Instrument:** Secure, enterprise-grade digital questionnaire platform (e.g., Qualtrics or encrypted REDCap instance).
- **Access Restrictions:** Access to the raw response database is restricted to the Project Lead.
- **Storage Location:** Raw survey exports stored in an encrypted directory outside git version control. Only de-identified CSV summary distributions (`data/research/delphi_round_*.csv`) will be ingested into the project tracking tree.
- **Zero-PHI Standard:** The Delphi survey contains zero patient records, zero patient identifiers, and zero medical images.

---

## 11. Quantitative & Qualitative Analysis Methodology

1. **Percentage Agreement:** Calculated as:
   $$\text{Agreement (\%)} = \frac{n_{\text{agree}}}{N_{\text{total}}} \times 100$$
2. **Inter-Rater Reliability:** Compute Fleiss' kappa ($\kappa$) across categorical items to assess inter-panelist concordances across disciplines.
3. **Central Tendency & Dispersion:** Median and Interquartile Range (IQR) reported for continuous and ordinal Likert responses.
4. **Qualitative Thematic Analysis:** Qualitative feedback analyzed by Person A using inductive thematic coding to extract specific concerns regarding surgical feasibility, definitions, and missing constructs.

---

## 12. Limitations and Approval Requirements

### 12.1 Methodological Limitations
- **Selection Bias:** Panelists are limited to expert surgeons in tertiary centers; findings may not reflect operative practices in community or resource-constrained hospital environments.
- **Qualitative Construct Drift:** Consensus does not equate to objective clinical truth; an 80% consensus agreement represents expert professional opinion, not prospective empirical validation.
- **Sample Size Constraint:** A panel of 8–10 experts, while standard for Delphi studies, provides qualitative consensus rather than high-powered statistical inference.

### 12.2 Outstanding Approval Requirements
This document represents a **Methodological Proposal Draft**. Full execution is strictly contingent upon:
1. **Project Lead Formal Approval:** Ratification of `DEC-WS-16` in `reports/adrab_two_workstream_decision_log.md`.
2. **Institutional / Ethics Determination:** Formal confirmation of Institutional Review Board (IRB) / ethics exemption for non-patient expert opinion surveys.
3. **Surgeon Panel Ratification:** Formal endorsement of the 80% consensus definition and stopping rules by the enrolled panelists at study orientation.

# ADRAB: Phase 11 Delphi Study — Project Lead Decision Docket

**Document Identifier:** `DEC-DOCKET-PHASE-11-v1.0`  
**Effective Date:** 2026-11-21  
**Project Owner & Lead:** User ("Me")  
**Technical & Research Partner:** ChatGPT (Antigravity)  
**Governance Framework:** [ADRAB Single-Owner Execution Model](file:///D:/ML_Projects/adrab/adrab/reports/adrab_solo_execution_model.md)  
**Methodological Evidence Audit:** [reports/phase_11_delphi_methodology_evidence_audit.md](file:///D:/ML_Projects/adrab/adrab/reports/phase_11_delphi_methodology_evidence_audit.md)  
**Reference Dataset:** [data/surveys/phase_11_methodology_reference_log.csv](file:///D:/ML_Projects/adrab/adrab/data/surveys/phase_11_methodology_reference_log.csv)  
**Executive Brief:** [reports/phase_11_final_decision_brief.md](file:///D:/ML_Projects/adrab/adrab/reports/phase_11_final_decision_brief.md)  
**Target Repositories:** `D:/ML_Projects/adrab/adrab` (Mirror: `D:/ML_Projects/adrab/sadie1`)  

---

## 1. Executive Notice & Governance Rules

This formal decision docket presents five specific methodological and clinical determinations required to complete **Phase 11A** and authorize **Phase 11B** (Surgeon Panel Recruitment & Delphi Administration).

In accordance with strict project governance:
- **No Automatic Approvals:** Every decision remains `PENDING PROJECT LEAD APPROVAL` until you explicitly provide your written determination.
- **No Fabricated Signatures:** All signature, date, and determination fields are staged for manual review.
- **Strict Epistemological Separation:** Every decision distinguishes between:
  1. *Published Methodological Guidance:* Peer-reviewed empirical consensus literature.
  2. *ADRAB Operational Proposals:* Engineering choices, stopping rules, and statistical safeguards.
  3. *Clinical Decisions Requiring Expert Judgment:* Domain-specific surgical trauma standards.
- **Zero Evaluator Code Modifications:** None of these decisions alter existing software evaluator logic or synthetic test fixtures.

---

## 2. Decision Docket Index

| Decision ID | Decision Title | Operational Scope | Epistemic Category | Current Status |
| :--- | :--- | :--- | :--- | :---: |
| **DEC-DELPHI-01** | Ratification of 80% Consensus Threshold & 2-Round Stopping Rule | Consensus Standard | Published Guidance + Operational Proposal | **PENDING APPROVAL** |
| **DEC-DELPHI-02** | Adoption of Surgeon Eligibility Criteria & Fellowship Exception Clause | Panel Recruitment | Credentialing Norms + Operational Heuristic | **PENDING APPROVAL** |
| **DEC-DELPHI-03** | Adoption of Dual-Format Response Architecture for Numerical Cutoffs | Survey Packaging | Psychometric Guidance + Operational Proposal | **PENDING APPROVAL** |
| **DEC-DELPHI-04** | Formal Abstention Handling & Specialty Quorum Standard | Data Analysis | Published Guidance + Operational Safeguard | **PENDING APPROVAL** |
| **DEC-DELPHI-05** | Non-Consensus Divergence Retention & Disclosure Policy | Clinical Rubric | Reporting Guidance + Clinical Safety Policy | **PENDING APPROVAL** |

---

## 3. Detailed Decision Records

### [DEC-DELPHI-01] Ratification of 80% Consensus Threshold & 2-Round Stopping Rule

#### 1. Exact Decision Statement
Formal ratification of an a priori **$\ge 80\%$ agreement threshold** (defined as $\ge 80\%$ of evaluable respondents rating an item as either **4 [Agree]** or **5 [Strongly Agree]** on a 5-point Likert scale) and an explicit **two-round stopping rule** for the multidisciplinary expert surgeon Delphi study.

#### 2. Evidence-Supported Findings (Published Literature)
- Methodological systematic reviews of healthcare Delphi studies demonstrate that *percent agreement* is the single most common consensus metric (Diamond et al. 2014; Boulkedid et al. 2011).
- In Diamond et al. (2014; *J Clin Epidemiol* 67:401-409), the **median published consensus threshold across health science studies was 75%** (range: 50% to 97%). In Boulkedid et al. (2011; *PLoS ONE* 6:e20476), 75% was the most frequently specified threshold.
- Published clinical consensus literature (Humphrey-Murto et al. 2017; Hsu & Sandford 2007) establishes that the vast majority of opinion movement and stability occurs between Round 1 and Round 2, and that survey burden in busy clinicians leads to cumulative attrition with additional rounds.

#### 3. What Remains an ADRAB Proposal
- **The 80% Cutoff:** Setting the consensus threshold at **80%** rather than the literature median of 75% is an **ADRAB Project Proposal (`PROJECT_PROPOSAL`)**. It enforces a higher stringency standard to ensure that only broadly endorsed clinical constructs become automated evaluation rules.
- **The Strict 2-Round Stopping Rule:** Terminating after Round 2 is an **ADRAB Operational Rule (`PROJECT_PROPOSAL`)** to prevent panel attrition. (Note: Earlier draft statements attributing a specific ">25% dropout rate in Round 3" to Diamond et al. 2014 were misattributions and have been retracted; the stopping rule is justified by clinician survey fatigue heuristics from Keeney 2011 and Humphrey-Murto 2017).

#### 4. Clinical Decisions Requiring Expert Judgment
- Whether an 80% threshold provides an appropriate clinical safety buffer for craniomaxillofacial reconstructive criteria, balancing consensus rigor against the risk of non-consensus on nuanced surgical parameters.

#### 5. Recommended Option and Rationale
- **Option 1A (Recommended): Approve 80% Threshold & 2-Round Stopping Rule.**
  - *Rationale:* With small panels ($N = 8$ or $N = 10$), 80% requires 7 of 8 (87.5%) or 8 of 10 (80.0%) to agree. Items achieving 75.0% in Round 1 (6 of 8) will be re-circulated in Round 2 with group feedback, allowing genuine near-consensus items to achieve consensus without lowering the final quality floor.

#### 6. Consequences of Approval vs Rejection
- **Consequences of Approval:** The automated Delphi analysis script and survey protocol draft are locked to the $\ge 80\%$ benchmark and 2-round pipeline. Round 1 analysis can proceed deterministically.
- **Consequences of Rejection:** Protocol must be re-drafted for an alternative threshold (e.g. 75% median, or a 3-round protocol), requiring re-calibration of sample size and survey scheduling.

#### 7. Project Lead Action Field
- **Current Status:** `PENDING PROJECT LEAD APPROVAL`
- **Project Lead Determination:** `[ ] APPROVED   [ ] REJECTED   [ ] REVISE`
- **Approval Date:** `[ PENDING ]`
- **Project Lead Notes / Signature:** `[ PENDING MANUAL SIGN-OFF ]`

---

### [DEC-DELPHI-02] Adoption of Surgeon Eligibility Criteria & Fellowship Exception Clause

#### 1. Exact Decision Statement
Formal adoption of the 5-tier expert surgeon qualification standard ([surgeon_eligibility_criteria.md](file:///D:/ML_Projects/adrab/adrab/data/surveys/surgeon_eligibility_criteria.md)) with a **Conditional Early-Career Fellowship Flexibility Clause**:
- *Baseline Standard:* Attending surgeon with board certification in Oral and Maxillofacial Surgery (OMFS), Plastic and Reconstructive Surgery (PRS), or Otolaryngology-Head and Neck Surgery (Oto-HNS); $\ge 5$ years post-training independent operative practice; annual operative volume $\ge 25$ major CMF trauma cases/year; active Level 1 or Level 2 trauma center privileges; and complete conflict-of-interest (COI) disclosure.
- *Conditional Fellowship Flexibility Clause:* The Project Lead retains authority to approve candidates with **$\ge 3$ years of post-training independent practice** if they have completed an accredited Craniomaxillofacial Trauma Fellowship and maintain a verified trauma caseload $\ge 40$ major operative cases/year.

#### 2. Evidence-Supported Findings (Published Literature)
- Expert panel methodology literature (Fitch et al. 2001; Humphrey-Murto et al. 2017) emphasizes that content validity depends upon objective, verifiable credentialing criteria rather than informal peer nomination.
- Institutional credentialing standards (American College of Surgeons Committee on Trauma, ACS-COT 2022 Standards) require board certification, trauma call participation, and peer-review quality participation for Level 1/2 trauma surgical staff.
- International specialist society standards (AO CMF Faculty Standards 2020) define craniomaxillofacial trauma expertise across OMFS, PRS, and Oto-HNS, emphasizing operative case mix in panfacial and complex buttress repair.

#### 3. What Remains an ADRAB Proposal
- **The 5-Year and 25-Case Thresholds:** Specific numerical experience minimums ($\ge 5$ years, $\ge 25$ cases/year) are **Clinical Credentialing Heuristics (`PROJECT_PROPOSAL`)** reflecting specialty practice norms; there are no clinical trials comparing 5 years vs 4 years for Delphi accuracy.
- **The Fellowship Flexibility Clause:** Permitting $\ge 3$ years experience with fellowship and $\ge 40$ cases/year is an **ADRAB Operational Proposal (`PROJECT_PROPOSAL`)** to prevent recruitment bottlenecks in academic centers.

#### 4. Clinical Decisions Requiring Expert Judgment
- Whether a surgeon with 3–4 years of post-fellowship experience managing $\ge 40$ complex trauma cases annually possesses sufficient clinical maturity and longitudinal judgment to calibrate complication grading and recovery milestones.

#### 5. Recommended Option and Rationale
- **Option 2A (Recommended): Approve Standard with Fellowship Flexibility Clause.**
  - *Rationale:* In academic trauma centers, early-career fellowship-trained faculty handle disproportionately high volumes of acute operative facial trauma and are actively engaged with current evidence-based literature. This clause expands the recruitable pool without lowering clinical standards.

#### 6. Consequences of Approval vs Rejection
- **Consequences of Approval:** Candidate vetting form and recruiter outreach templates ([reports/adrab_delphi_invitation_draft.md](file:///D:/ML_Projects/adrab/adrab/reports/adrab_delphi_invitation_draft.md)) are finalized; screening can proceed immediately upon ethics clearance.
- **Consequences of Rejection:** If rejected, strict 5-year requirement applies without exception, shrinking the candidate pool and potentially extending recruitment timelines.

#### 7. Project Lead Action Field
- **Current Status:** `PENDING PROJECT LEAD APPROVAL`
- **Project Lead Determination:** `[ ] APPROVED WITH FELLOWSHIP CLAUSE   [ ] APPROVED STRICT 5-YEAR ONLY   [ ] REVISE`
- **Approval Date:** `[ PENDING ]`
- **Project Lead Notes / Signature:** `[ PENDING MANUAL SIGN-OFF ]`

---

### [DEC-DELPHI-03] Adoption of Dual-Format Response Architecture for Numerical Cutoffs

#### 1. Exact Decision Statement
Approval to deploy a **Dual-Format Response Architecture** for the 9 numerical threshold items (`DELPHI-Q01`, `Q02`, `Q03`, `Q04`, `Q06`, `Q08`, `Q10`, `Q21`, `Q27`) as cataloged in [delphi_round_1_review_log.csv](file:///D:/ML_Projects/adrab/adrab/data/surveys/delphi_round_1_review_log.csv):
1. *Primary Selector:* Standard 5-point Likert scale (1 = Strongly Disagree to 5 = Strongly Agree) rating agreement with the proposed candidate cutoff.
2. *Secondary Selector:* Discrete categorical radio-button selector for preferred alternative threshold (e.g. for MIO: $\ge 35\text{ mm}$, $\ge 40\text{ mm}$, continuous $\%$ baseline, or oppose cutoff).
3. *Tertiary Field:* Mandatory qualitative clinical rationale text box.

#### 2. Evidence-Supported Findings (Published Literature)
- Methodological reporting standards (CREDES, Jünger et al. 2017; *Palliat Med* 31:684-706) emphasize that Delphi instruments must collect both quantitative consensus ratings and qualitative justifications to enable meaningful feedback synthesis.
- Standard Likert scales suffer from well-documented psychometric ambiguity when evaluating numerical thresholds: a low score indicates disagreement but fails to reveal whether the panelist considers the threshold too strict, too lenient, or opposes discrete discretization entirely.

#### 3. What Remains an ADRAB Proposal
- **Architecture Implementation:** Pairing a 5-point Likert primary rating with a structured secondary alternative selector while strictly preserving the original item wording in `delphi_round_1_items.json` is an **ADRAB Operational Proposal (`PROJECT_PROPOSAL`)**.

#### 4. Clinical Decisions Requiring Expert Judgment
- Confirmation that the pre-populated alternative options in the secondary selector (e.g., RMSD < 1.5 mm vs < 2.0 mm vs < 2.5 mm) capture the clinically meaningful spectrum of surgical reconstructive tolerances.

#### 5. Recommended Option and Rationale
- **Option 3A (Recommended): Approve Dual-Format Architecture for 9 Numerical Threshold Items.**
  - *Rationale:* Provides immediate, unambiguous direction for Round 2 item recalibration without altering the canonical questionnaire text or violating schema stability.

#### 6. Consequences of Approval vs Rejection
- **Consequences of Approval:** The electronic survey programming template (REDCap/Qualtrics) will be structured with secondary selectors for the 9 numerical threshold items.
- **Consequences of Rejection:** The survey will deploy with pure 5-point Likert scales across all 35 items. In the event of disagreement on cutoffs, Round 2 re-drafting will rely entirely on unstructured free-text commentary.

#### 7. Project Lead Action Field
- **Current Status:** `PENDING PROJECT LEAD APPROVAL`
- **Project Lead Determination:** `[ ] APPROVED   [ ] REJECTED (PURE 5-POINT LIKERT)   [ ] REVISE`
- **Approval Date:** `[ PENDING ]`
- **Project Lead Notes / Signature:** `[ PENDING MANUAL SIGN-OFF ]`

---

### [DEC-DELPHI-04] Formal Abstention Handling & Specialty Quorum Standard

#### 1. Exact Decision Statement
Formal adoption of an explicit abstention mechanism and quorum standard for subspecialized survey questions:
- Panelists may select `"Unable to Assess / Outside Scope of Clinical Practice"`.
- Agreement percentage is calculated strictly over evaluable responses:
  $$\text{Agreement (\%)} = \frac{n_{\text{agree}}}{N_{\text{evaluable respondents (excluding abstentions)}}} \times 100$$
- *Mandatory Quorum Requirement:* An item must receive a minimum of **$\ge 6$ evaluable responses** (in an 8-surgeon panel; 75.0%) or **$\ge 7$ evaluable responses** (in a 10-surgeon panel; 70.0%) to declare consensus. If evaluable responses fall below quorum, consensus cannot be declared regardless of agreement percentage.

#### 2. Evidence-Supported Findings (Published Literature)
- Methodological guidelines (CREDES, Jünger et al. 2017; COMET Handbook, Williamson et al. 2017) explicitly recommend offering an "Unable to score / No expertise" option to prevent panellists from making ungrounded guesses on niche subtopics outside their immediate clinical domain.
- Methodological literature (Keeney et al. 2011; Diamond et al. 2014) recommends maintaining an a priori response rate of 70% to 80% to preserve panel representativeness.

#### 3. What Remains an ADRAB Proposal
- **Mathematical Operationalization:** Setting the specific integer quorum floors at **$\ge 6/8$ (75%)** and **$\ge 7/10$ (70%)** is an **ADRAB Operational Rule (`PROJECT_PROPOSAL`)** mathematically operationalizing the 70%–75% response rate standard to protect against small-sample denominator instability (e.g. 2 of 2 agreeing = 100%).

#### 4. Clinical Decisions Requiring Expert Judgment
- Determining whether multidisciplinary CMF trauma panels (OMFS, PRS, Oto-HNS) require cross-specialty flexibility on niche items (e.g. detailed dental occlusion indices vs transconjunctival eyelid approach mechanics).

#### 5. Recommended Option and Rationale
- **Option 4A (Recommended): Approve Abstention Denominator Exclusion with Strict Quorum Floor.**
  - *Rationale:* Protects response validity by allowing surgeons to abstain on procedures they do not perform, while the strict quorum floor prevents high-stakes clinical consensus from being established by an unreliably small subgroup.

#### 6. Consequences of Approval vs Rejection
- **Consequences of Approval:** Survey engine and statistical analysis scripts calculate consensus on evaluable responses gated by quorum floors.
- **Consequences of Rejection:** If abstentions are treated as "disagreement", items will artificially fail consensus; if abstentions are excluded without quorum floors, small sub-specialty coalitions could force consensus.

#### 7. Project Lead Action Field
- **Current Status:** `PENDING PROJECT LEAD APPROVAL`
- **Project Lead Determination:** `[ ] APPROVED   [ ] REJECTED   [ ] REVISE`
- **Approval Date:** `[ PENDING ]`
- **Project Lead Notes / Signature:** `[ PENDING MANUAL SIGN-OFF ]`

---

### [DEC-DELPHI-05] Non-Consensus Divergence Retention & Disclosure Policy

#### 1. Exact Decision Statement
Formal adoption of a clinical governance policy governing candidate items that fail to achieve $\ge 80\%$ consensus following Round 2:
- Items in the non-consensus zone ($50\%\text{--}79\%$ agreement) will **never be forced into the deterministic scoring engine** or assigned arbitrary weights by developer fiat.
- The parameter will be preserved strictly as an **optional qualitative clinical monitoring field** (`SURGEON_DIVERGENCE_RESERVED`).
- All automated evaluation outputs referencing the parameter must display an explicit **Clinical Divergence & Uncertainty Disclosure** documenting the panel's split distribution.

#### 2. Evidence-Supported Findings (Published Literature)
- The RAND/UCLA Appropriateness Method (Fitch et al. 2001) explicitly classifies clinical indications with divergent panel ratings as "Uncertain / Disagreement", barring them from being mandated as quality criteria.
- CREDES reporting guidance (Jünger et al. 2017) emphasizes that Delphi studies must transparently document dissenting rationales and areas of persistent non-consensus rather than forcing artificial convergence.
- Clinical safety ethics dictate that automated decision-support systems must not penalize surgical performance based on criteria that lack expert consensus.

#### 3. What Remains an ADRAB Proposal
- **Software Implementation:** The specific parameter status naming (`SURGEON_DIVERGENCE_RESERVED`) and the automated rule-engine output disclaimer formatting are **ADRAB Operational Safety Proposals (`PROJECT_PROPOSAL`)** aligning with core architectural invariants (`DEC-WS-07`, `DEC-WS-09`).

#### 4. Clinical Decisions Requiring Expert Judgment
- Whether unvalidated candidate parameters should remain visible in clinical reporting as non-scoring contextual metrics or be hidden entirely from the final output payload.

#### 5. Recommended Option and Rationale
- **Option 5A (Recommended): Approve Divergence Retention & Mandatory Disclosure Policy.**
  - *Rationale:* Transparently retains valuable clinical observations without compromising patient safety, preventing developer overreach, and providing full medicolegal defensibility.

#### 6. Consequences of Approval vs Rejection
- **Consequences of Approval:** Ensures absolute clinical safety and architectural compliance; non-consensus items are safely isolated in the reporting pipeline.
- **Consequences of Rejection:** A secondary mechanism would be required to either discard non-consensus items completely or convene an in-person adjudication panel.

#### 7. Project Lead Action Field
- **Current Status:** `PENDING PROJECT LEAD APPROVAL`
- **Project Lead Determination:** `[ ] APPROVED   [ ] REJECTED   [ ] REVISE`
- **Approval Date:** `[ PENDING ]`
- **Project Lead Notes / Signature:** `[ PENDING MANUAL SIGN-OFF ]`

---

*Decision docket prepared under ADRAB Single-Owner Governance for Project Owner & Lead determination.*

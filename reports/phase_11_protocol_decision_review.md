# ADRAB: Phase 11 Delphi Protocol Decision & Instrument Review

**Document Identifier:** `REV-DELPHI-PROT-v1.0`  
**Review Date:** 2026-11-21  
**Author:** Technical & Research Partner (ChatGPT)  
**Governance Authority:** ADRAB Project Owner & Lead (User)  
**Operating Framework:** [ADRAB Single-Owner Execution Model](file:///D:/ML_Projects/adrab/adrab/reports/adrab_solo_execution_model.md)  
**Target Repositories:** `D:/ML_Projects/adrab/adrab` (Mirror: `D:/ML_Projects/adrab/sadie1`)  

---

## 1. Executive Summary & Objective

This review rigorously audits the **Phase 11A Delphi Preparation Package** prior to formal Project Lead approval. 

In strict adherence to project instructions:
- **Zero Live Recruitment or Deployment:** No external surgeons have been contacted, enrolled, or surveyed.
- **Zero Fabricated Feedback:** No surgeon responses, consensus tallies, or clinical validation claims have been invented.
- **Zero Evaluator Scoring Alterations:** Evaluator engine code (`src/*.py`) and candidate rubric files remain frozen and unaltered.
- **Purely Deliverable-Based Execution:** Progression is governed by milestone deliverables without calendar timelines.

### Scope of This Review:
1. Critical appraisal of the **Surgeon Panel Eligibility Criteria** against healthcare Delphi literature.
2. Comprehensive response format audit of all **35 questionnaire items** in `data/surveys/delphi_round_1_items.json`.
3. Methodological audit of the **80% consensus threshold**, two-round stopping rule, and abstention policies.
4. Structuring formal decision dockets for Project Owner & Lead review in [phase_11_project_lead_decisions.md](file:///D:/ML_Projects/adrab/adrab/reports/phase_11_project_lead_decisions.md).

---

## 2. Review & Appraisal of Surgeon Panel Eligibility Criteria

The proposed eligibility criteria established in [surgeon_eligibility_criteria.md](file:///D:/ML_Projects/adrab/adrab/data/surveys/surgeon_eligibility_criteria.md) were audited against established consensus methodologies (RAND/UCLA Appropriateness Method, Fitch et al. 2001; Diamond et al. 2014; Keeney et al. 2011).

```
┌──────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                 SURGEON ELIGIBILITY CRITERIA APPRAISAL MATRIX                                    │
├─────────────────────┬──────────────────────────┬───────────────────────┬─────────────────────────────────────────┤
│ Qualification Tier  │ Proposed Requirement     │ Literature Grounding  │ Review Determination & Recommendation   │
├─────────────────────┼──────────────────────────┼───────────────────────┼─────────────────────────────────────────┤
│ 1. Specialty Board  │ Board certification in   │ RAND/UCLA (Fitch 2001)│ MANDATORY: Non-negotiable for clinical  │
│    Certification    │ OMFS, PRS, or Oto-HNS    │ AO CMF Consensus      │ authority and peer-reviewed credibility │
├─────────────────────┼──────────────────────────┼───────────────────────┼─────────────────────────────────────────┤
│ 2. Post-Training    │ Minimum >= 5 years of    │ Surgical Quality      │ RECONSIDER / CONDITIONAL FLEXIBILITY:   │
│    Practice Time    │ independent practice     │ Expert Panel Standards│ Allow >= 3 years for fellowship-trained │
│                     │                          │ (Birkmeyer 2013)      │ trauma attendings at Level 1 centers    │
├─────────────────────┼──────────────────────────┼───────────────────────┼─────────────────────────────────────────┤
│ 3. Annual CMF Trauma│ Minimum >= 25 major adult│ High-Volume Surgical  │ MANDATORY: Critical to exclude purely   │
│    Case Volume      │ operative cases/year     │ Standards (ACS-COT)   │ elective or cosmetic practitioners      │
├─────────────────────┼──────────────────────────┼───────────────────────┼─────────────────────────────────────────┤
│ 4. Institutional    │ Level 1 or Level 2 Adult │ Regional Trauma Center│ MANDATORY: Guarantees active exposure   │
│    Trauma Center    │ Regional Trauma Center   │ Guidelines            │ to complex multi-compartment trauma     │
├─────────────────────┼──────────────────────────┼───────────────────────┼─────────────────────────────────────────┤
│ 5. Conflict of      │ Mandatory disclosure of  │ ICMJE Disclosure      │ MANDATORY: Transparent declaration of   │
│    Interest (COI)   │ commercial relationships │ Standards             │ hardware or VSP software affiliations   │
└─────────────────────┴──────────────────────────┴───────────────────────┴─────────────────────────────────────────┘
```

### Detailed Evaluation of Specific Criteria:
1. **Tier 1 (Specialty Board Certification):**
   - *Rationale:* Validates baseline foundational knowledge and surgical competence across accredited curricula.
   - *Literature Support:* Fitch et al. (2001) emphasize that specialty credentialing is the primary safeguard of Delphi content validity.
   - *Recommendation:* **Retain as Mandatory.**
2. **Tier 2 (Minimum 5 Years Post-Training Practice):**
   - *Rationale:* Ensures panelist has observed long-term complications (late enophthalmos, non-union, chronic pain) that manifest at 6–24 months.
   - *Literature Support & Bottleneck Analysis:* In academic Level 1 trauma centers, a substantial portion of high-volume acute facial trauma is managed by early-career attending surgeons (years 2–4 post-fellowship) who have completed dedicated Craniomaxillofacial Trauma Fellowships. Requiring a rigid 5-year floor risks excluding highly active, guideline-fluent trauma surgeons.
   - *Recommendation:* **Reconsider / Add Conditional Exception Clause.** Retain $\ge 5$ years as the primary standard, but empower the Project Lead to approve surgeons with **$\ge 3$ years of post-training practice** if they have completed an accredited CMF Trauma Fellowship and maintain an annual caseload $\ge 40$ operative cases.
3. **Tier 3 (Annual Major Operative Caseload $\ge 25$ Cases/Year):**
   - *Rationale:* Ensures current operative familiarity with panfacial sequencing, orbital reconstruction, and load-bearing fixation.
   - *Recommendation:* **Retain as Mandatory.** A panelist must be actively performing major trauma surgery.
4. **Tier 4 (Level 1 / 2 Trauma Center Affiliation):**
   - *Rationale:* Trauma centers treat high-energy polytrauma accompanied by Denis 3-column cervical spine fractures and traumatic brain injuries, validating Criterion 6 complexity modifiers.
   - *Recommendation:* **Retain as Mandatory.**
5. **Tier 5 (Conflict of Interest Disclosure):**
   - *Rationale:* Ensures transparency regarding consulting or royalty ties with osteosynthesis plate manufacturers.
   - *Recommendation:* **Retain as Mandatory.**

---

## 3. Response Format Audit Across All 35 Questionnaire Items

Every item in `data/surveys/delphi_round_1_items.json` was analyzed to assess whether a standard 5-point Likert scale (1 = Strongly Disagree to 5 = Strongly Agree) produces actionable consensus data.

### 3.1 Identification of Format Inefficiencies
A standard 5-point agreement scale is ideal for **methodological principles** and **qualitative rules**, but is **insufficient for calibrating specific numerical thresholds**:
- When a surgeon selects "Disagree" (2/5) on a numerical threshold question (e.g. `DELPHI-Q01`: *ZMC RMSD < 2.0 mm*), the study team cannot determine whether the surgeon believes:
  1. The cutoff is **too lenient** (e.g. prefers 1.5 mm),
  2. The cutoff is **too strict** (e.g. prefers 2.5 mm), OR
  3. There should be **no binary cutoff at all** (continuous reporting only).
- Relying exclusively on free-text rationales to extract alternative thresholds leads to high variance and unstandardized data that cannot be statistically aggregated for Round 2.

### 3.2 Proposed Dual-Format Response Architecture
To solve this without modifying original item text, a **Dual-Format Response Architecture** is recommended for 9 specific numerical threshold items:
1. **Primary Evaluation (Standard 5-Point Likert):** Panelist rates agreement with the proposed candidate baseline.
2. **Secondary Preferred Value Selector (Categorical Radio Button):** If a panelist does not strongly agree, they select their preferred alternative boundary from a structured list.
3. **Mandatory Qualitative Rationale:** Panelist provides brief clinical reasoning.

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                   DUAL-FORMAT RESPONSE ARCHITECTURE (RECOMMENDED)                      │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ [Primary] Rate your agreement with the proposed candidate cutoff (RMSD < 2.0 mm):      │
│   ( ) 1 - Strongly Disagree                                                            │
│   ( ) 2 - Disagree                                                                     │
│   ( ) 3 - Neutral / Equivocal                                                          │
│   ( ) 4 - Agree                                                                        │
│   ( ) 5 - Strongly Agree                                                               │
│                                                                                        │
│ [Secondary] Regardless of your rating, what is your preferred clinical threshold?      │
│   ( ) RMSD < 1.5 mm (Stricter reconstruction boundary)                                 │
│   ( ) RMSD < 2.0 mm (Proposed baseline monitoring threshold)                          │
│   ( ) RMSD < 2.5 mm (More lenient tolerance)                                          │
│   ( ) Continuous reporting only (Oppose discrete binary threshold)                     │
│   ( ) Other [specify in text below]                                                    │
│                                                                                        │
│ [Tertiary] Clinical Rationale / Commentary (Mandatory):                                │
│   [ Text Box: Enter clinical justification, literature citation, or caveats ]          │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

### 3.3 Summary Breakdown of Items by Format Suitability
All 35 items have been audited and logged in [data/surveys/delphi_round_1_review_log.csv](file:///D:/ML_Projects/adrab/adrab/data/surveys/delphi_round_1_review_log.csv):
- **Suitable with Standard 5-Point Likert (19 Items):** Items testing core architectural invariants, decoupling rules, psychometric properties, and qualitative classifications (`DELPHI-Q05`, `Q07`, `Q11`, `Q12`, `Q13`, `Q14`, `Q16`, `Q18`, `Q20`, `Q22`, `Q23`, `Q24`, `Q26`, `Q28`, `Q29`, `Q31`, `Q32`, `Q33`, `Q35`).
- **Suitable with Categorical Augmentation (7 Items):** Items where general agreement is high but tier boundaries benefit from specific feedback (`DELPHI-Q09`, `Q15`, `Q17`, `Q19`, `Q25`, `Q30`, `Q34`).
- **Recommended for Dual-Format Architecture (9 Items):** Numerical threshold items requiring discrete alternative selectors (`DELPHI-Q01`, `Q02`, `Q03`, `Q04`, `Q06`, `Q08`, `Q10`, `Q21`, `Q27`).

*Note:* In accordance with instructions, original item wording in `delphi_round_1_items.json` is strictly preserved. Recommendations are logged in `delphi_round_1_review_log.csv` awaiting Project Lead determination.

---

## 4. Audit of Proposed Consensus Methodology

The consensus parameters drafted in [adrab_delphi_study_protocol_draft.md](file:///D:/ML_Projects/adrab/adrab/reports/adrab_delphi_study_protocol_draft.md) were audited against healthcare consensus standards:

### 4.1 The $\ge 80\%$ Consensus Threshold
- **Literature Review:** Diamond et al. (2014) identified that consensus thresholds in healthcare Delphi studies range from 50% to 100%, with **75% to 80% representing the standard median benchmark** for clinical guidelines.
- **Sensitivity to Panel Size:**
  - With an **8-member panel**:
    - 7 of 8 agreeing = **87.5%** (clears $\ge 80\%$ threshold).
    - 6 of 8 agreeing = **75.0%** (fails $\ge 80\%$ threshold; near-consensus).
  - With a **10-member panel**:
    - 8 of 10 agreeing = **80.0%** (exactly clears $\ge 80\%$ threshold).
    - 7 of 10 agreeing = **70.0%** (fails $\ge 80\%$ threshold).
- **Audit Conclusion:** The 80% threshold provides high clinical credibility. If an item achieves 75% in an 8-member panel, it will be categorized as *Near-Consensus* and re-evaluated in Round 2 with peer feedback.

### 4.2 The Two-Round Stopping Rule
- **Literature Review:** Keeney et al. (2011) and Campbell et al. (2007) demonstrate that in specialized surgical groups, stability of opinions is reached by Round 2. Introducing Round 3 significantly increases panelist drop-out ($> 25\%$) without yielding proportional shifts in consensus.
- **Audit Conclusion:** Limiting the protocol strictly to two rounds protects surgeon engagement while securing rigorous consensus.

### 4.3 Handling of Abstentions & Area-of-Practice Exclusions
- **The Problem:** In a multidisciplinary panel (OMFS, PRS, ENT), certain items may be outside a surgeon's routine scope (e.g. an OMFS who does not perform coronal flaps for frontal sinus cranialization, or a Plastic Surgeon who does not manage dental occlusion).
- **Recommended Policy:** Include an explicit `"Unable to Assess / Outside Scope of Practice"` option.
- **Quorum & Percentage Calculation:**
  $$\text{Agreement (\%)} = \frac{n_{\text{agree}}}{N_{\text{evaluable respondents (excluding abstentions)}}} \times 100$$
  *Requirement:* A minimum quorum of **$\ge 6$ evaluable responses** (in an 8-member panel) or **$\ge 7$ evaluable responses** (in a 10-member panel) is mandatory to declare consensus. If fewer than the quorum evaluate an item, the item is labeled as *Insufficient Specialty Quorum* and cannot be adopted as a universal rule.

### 4.4 Handling of Persistent Divergence (50%–79% Agreement)
- Items failing to achieve $\ge 80\%$ consensus following Round 2 will **never be forced into the deterministic scoring engine**.
- Instead, the parameter will be preserved as an **optional qualitative monitoring metric**, and the framework output will explicitly disclose the clinical divergence.

---

## 5. Reviewer Summary & Gate Status

1. **Eligibility Criteria:** Verified as rigorous and evidence-grounded; recommend adding a conditional exception clause for early-career fellowship-trained trauma attendings.
2. **Questionnaire Formats:** 35 items fully verified; recommend adopting Dual-Format selectors for 9 numerical cutoff items during survey software programming.
3. **Consensus Protocol:** 80% consensus standard and 2-round stopping rule are scientifically sound.
4. **Governing Decisions:** Structured into [phase_11_project_lead_decisions.md](file:///D:/ML_Projects/adrab/adrab/reports/phase_11_project_lead_decisions.md) for explicit Project Lead approval.

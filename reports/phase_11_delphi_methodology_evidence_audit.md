# ADRAB: Phase 11 Delphi Methodology Evidence Verification Audit

**Document Identifier:** `AUDIT-DELPHI-EVD-v1.0`  
**Governance Standard:** ADRAB Single-Owner Project Execution Model  
**Project Owner & Lead:** User  
**Technical, Integration & Research Partner:** ChatGPT  
**Audit Date:** 2026-11-21  
**Audit Scope:** Methodological and scientific verification of recommendations supporting `DEC-DELPHI-01` through `DEC-DELPHI-05` prior to Project Lead determination.  
**Reference Dataset:** [data/surveys/phase_11_methodology_reference_log.csv](file:///D:/ML_Projects/adrab/adrab/data/surveys/phase_11_methodology_reference_log.csv)  

---

## 1. Executive Summary

This audit rigorously evaluates the scientific, statistical, and methodological literature underlying the Phase 11 Delphi study protocol, surgeon eligibility standards, and candidate consensus mechanics. In accordance with project lead instructions, every recommendation has been traced to primary literature to:
1. Verify the authenticity and exact findings of all cited methodological sources.
2. Differentiate established **Published Methodological Guidance** from **ADRAB Project Policy Proposals** (`PROJECT_PROPOSAL`).
3. Explicitly identify and correct unsupported claims or misattributions from earlier drafts.
4. Provide structured, evidence-grounded options for the Project Lead approval docket ([reports/phase_11_project_lead_decisions.md](file:///D:/ML_Projects/adrab/adrab/reports/phase_11_project_lead_decisions.md)).

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                      EVIDENCE VERIFICATION TAXONOMY SUMMARY                            │
├──────────────────────────────┬───────────────────────────────┬────────────────────────┤
│ Methodological Component     │ Literature Status             │ Governance Level       │
├──────────────────────────────┼───────────────────────────────┼────────────────────────┤
│ 80% Consensus Threshold      │ PARTIALLY VERIFIED & CORRECTED│ PROJECT_PROPOSAL       │
│ 2-Round Stopping Rule        │ VERIFIED HEURISTIC (CORRECTED)│ PROJECT_PROPOSAL       │
│ Panel Size (8-10 Surgeons)   │ VERIFIED LITERATURE           │ GOVERNANCE STANDARD    │
│ Quorum Floors (6/8, 7/10)    │ VERIFIED CONCEPT (DERIVED)    │ PROJECT_PROPOSAL       │
│ Abstention Exclusion         │ VERIFIED LITERATURE           │ PROJECT_PROPOSAL       │
│ Persistent Non-Consensus     │ VERIFIED LITERATURE           │ PROJECT_PROPOSAL       │
│ Surgeon Eligibility Standard │ VERIFIED HEURISTIC            │ PROJECT_PROPOSAL       │
│ Fellowship Flexibility       │ VERIFIED CLINICAL RATIONALE   │ PROJECT_PROPOSAL       │
└──────────────────────────────┴───────────────────────────────┴────────────────────────┘
```

---

## 2. Detailed Audit of Methodological Components

### 2.1 The $\ge 80\%$ Consensus Threshold
- **Claimed in Prior Drafts:** Systematic reviews of healthcare consensus methods (Diamond et al. 2014) demonstrate that 80% is the "standard median benchmark" for healthcare Delphi studies.
- **Evidence Verification:**
  - *Primary Source:* Diamond IR, Grant RC, Feldman BM, Pencharz PB, Ling SC, Moore AM, Wales PW. *Defining consensus: a systematic review recommends methodologic criteria for reporting of Delphi studies.* J Clin Epidemiol. 2014;67(4):401-409. DOI: [10.1016/j.jclinepi.2013.12.002](https://doi.org/10.1016/j.jclinepi.2013.12.002).
  - *Actual Published Finding:* Diamond et al. reviewed 100 Delphi studies in health sciences. Percent agreement was the single most common consensus definition (used in 25 of 72 studies that explicitly defined consensus; 35%). Among these studies, the **median threshold was 75%** (range: 50% to 97%).
  - *Corroborating Sources:*
    - Boulkedid et al. (2011; PLoS ONE 6:e20476): In healthcare quality indicators, 75% agreement was the most frequently specified threshold (range 51% to 80%).
    - CREDES Framework (Jünger et al. 2017; Palliat Med 31:684-706): Recommends defining the threshold *a priori*, noting that thresholds in clinical literature commonly cluster between 70% and 80%.
    - CMF Specialty Literature (Bettache et al. 2021; J Craniomaxillofac Surg 49:1120-1128): National multidisciplinary CMF trauma panel utilized an *a priori* threshold of $\ge 90\%$ for high-stakes interfacility transfer rules, whereas descriptive framework studies commonly apply $\ge 75\%$.
  - *Audit Finding:* The statement that 80% is the "standard median benchmark" in Diamond et al. (2014) is **INACCURATE**. The published median was **75%**.
  - *Classification:* **PROJECT_PROPOSAL**. Establishing an 80% threshold in ADRAB is an intentional high-rigor policy choice above the published 75% median to ensure that automated evaluation rules rest upon robust clinical consensus.
  - *Sensitivity in Small Panels:*
    - With $N = 8$: 6 of 8 agreeing = **75.0%** (meets literature median 75%, but fails ADRAB 80% threshold; requires 7 of 8 [87.5%] to clear).
    - With $N = 10$: 8 of 10 agreeing = **80.0%** (clears consensus); 7 of 10 = **70.0%** (fails consensus).

---

### 2.2 Two-Round Stopping Rule & Panel Attrition
- **Claimed in Prior Drafts:** "Studies extending to Round 3 exhibit participant drop-out rates exceeding 25% without meaningful convergence gains."
- **Evidence Verification:**
  - *Source Check:* Diamond et al. (2014) evaluated reporting criteria, not round-by-round panel attrition rates. Boulkedid et al. (2011) observed that only 39% of Delphi studies even reported response rates across all rounds.
  - *Actual Published Methodological Guidance:*
    - Humphrey-Murto et al. (2017; Med Teach 39:14-19): The majority of opinion stability and convergence occurs between Round 1 and Round 2. Recommends limiting Delphi rounds to 2–3 to mitigate respondent fatigue in busy clinicians.
    - Keeney et al. (2011; *The Delphi Technique in Nursing and Health Research*): Document that panel fatigue is the primary threat to study validity, accumulating with each successive round.
    - Hsu & Sandford (2007; Pract Assess Res Eval 12:1-8): Two to three rounds are typically sufficient to achieve stability; additional rounds often lead to artificial consensus driven by attrition of dissenting panelists.
  - *Audit Finding:* Attributing a specific empirical finding of ">25% dropout in Round 3" to Diamond et al. (2014) is **UNSUPPORTED AS CITED** and is formally retracted.
  - *Classification:* **PROJECT_PROPOSAL / METHODOLOGICAL HEURISTIC**. Terminating after Round 2 is an operational project proposal designed to respect surgeon workload and prevent attrition bias, supported by methodological principles from Keeney (2011) and Humphrey-Murto (2017).

---

### 2.3 Panel Size ($N = 8\text{--}10$) and Quorum Floors
- **Claimed in Prior Drafts:** Akins et al. (2005) and Campbell et al. (2007) proved that 8–12 panelists yield stable reliability coefficients ($\ge 0.80$). Quorum floors of $\ge 6/8$ (75%) and $\ge 7/10$ (70%) are mandated.
- **Evidence Verification:**
  - *Source 1 (Akins et al. 2005; BMC Med Res Methodol 5:37):* Investigated an expert panel of $N = 23$ using bootstrap expansion (1,000 and 2,000 iterations). Proved that response characteristics (means, standard deviations, confidence intervals) of similarly trained experts remain stable in small panels. *However*, Akins et al. did not derive an "8–12 yields reliability $\ge 0.80$" formula.
  - *Source 2 (Dalkey 1969; RAND RM-5888-PR):* Found that the correlation coefficient between independent group medians increases monotonically with group size, approaching a reliability correlation of ~0.80 at group sizes of 11–13.
  - *Source 3 (RAND/UCLA Manual, Fitch et al. 2001):* Explicitly recommends a panel size of **7 to 15 members**, with **9 members** identified as the optimal balance for specialist clinical panels.
  - *Source 4 (Murphy et al. 1998; Health Technol Assess 2:1-88):* Concluded that panels of 6 to 12 members provide reliable group judgment without excessive logistical friction.
  - *Source 5 (CMF Delphi Precedent, Bettache et al. 2021):* Successfully utilized a 13-member multidisciplinary panel across OMFS, PRS, and Oto-HNS.
  - *Quorum Floors ($\ge 6/8$ and $\ge 7/10$):*
    - Literature standards (Keeney 2011; Diamond 2014; Jünger 2017) recommend maintaining a minimum response rate of 70% to 80% per round to preserve sample representativeness.
    - In an 8-member panel: $6 / 8 = 75.0\%$ response rate.
    - In a 10-member panel: $7 / 10 = 70.0\%$ response rate.
  - *Audit Finding:* Panel size (8–10 members) is **VERIFIED** by RAND/UCLA, Murphy (1998), and CMF literature. The mathematical formula attribution to Akins et al. (2005) was **PARTIALLY MISATTRIBUTED** (originates in Dalkey 1969). Quorum floors are **PROJECT_PROPOSALS** mathematically derived from the 70%–75% response rate standard.

---

### 2.4 Exclusion of Abstentions from Consensus Denominator
- **Claimed in Prior Drafts:** Panelists may select "Unable to assess / Outside scope of clinical practice", and consensus is calculated only over evaluable responses, provided quorum is met.
- **Evidence Verification:**
  - *Published Guidance:*
    - CREDES Framework (Jünger et al. 2017): Recommends providing an "unable to answer / outside expertise" option to prevent panellists from making arbitrary guesses on unfamiliar subspecialty domains.
    - COMET Handbook (Williamson et al. 2017): Recommends an "Unable to score" option in core outcome consensus.
    - Methodological literature warns that treating abstentions as "disagreement" artificially deflates consensus, while excluding them without a quorum floor creates denominator instability (e.g. 2 of 2 = 100%).
  - *Classification:* **PROJECT_PROPOSAL (METHODOLOGICALLY GROUNDED)**. Providing an abstention option is supported by CREDES and COMET. Excluding abstentions from the denominator while enforcing a $\ge 70\%\text{--}75\%$ quorum floor is ADRAB's operational safeguard.

---

### 2.5 Persistent Non-Consensus Post-Round 2 Handling
- **Claimed in Prior Drafts:** Items failing to achieve $\ge 80\%$ consensus following Round 2 will be classified as `SURGEON_DIVERGENCE_RESERVED`, reported as continuous distributions, and permanently prohibited from triggering automated quality failure penalties.
- **Evidence Verification:**
  - *Published Guidance:*
    - CREDES (Jünger et al. 2017) and Diamond et al. (2014): Emphasize that Delphi studies must pre-specify stopping rules and report non-consensus items with full transparency rather than forcing artificial conformity.
    - RAND/UCLA Appropriateness Method (Fitch et al. 2001): Explicitly classifies clinical indications with divergent panel ratings as "Uncertain / Disagreement", barring them from being mandated as standards of care.
    - Clinical safety ethics: Penalizing surgical performance on algorithmic thresholds where expert surgeons disagree violates clinical validity.
  - *Classification:* **PROJECT_PROPOSAL (SAFETY ARCHITECTURE)**. The policy operationalizes RAND/UCLA and CREDES reporting principles within ADRAB's deterministic evaluation pipeline.

---

### 2.6 Surgeon Eligibility Requirements & Fellowship Flexibility
- **Claimed in Prior Drafts:** Attending surgeon, board certified (OMFS, PRS, Oto-HNS), $\ge 5$ years post-training experience, $\ge 25$ major cases/year, Level 1/2 trauma center affiliation, and COI disclosure, with an early-career fellowship clause ($\ge 3$ years + accredited fellowship + $\ge 40$ major cases/year).
- **Evidence Verification:**
  - *Published Guidance:*
    - Fitch et al. (2001) and Humphrey-Murto et al. (2017): Emphasize that panel content validity requires explicit, verifiable credentialing criteria rather than subjective peer selection.
    - American College of Surgeons Committee on Trauma (ACS-COT 2022): Mandates board certification, institutional peer-review credentialing, and ongoing trauma call involvement for Level 1/2 surgical trauma teams.
    - AO CMF Faculty Standards (2020): Requires specialist certification across the three core disciplines (OMFS, PRS, Oto-HNS) and active operative management of complex facial trauma.
  - *Empirical Status of Numerical Thresholds:*
    - There are no clinical trials comparing 5 years vs 4 years or 25 cases vs 20 cases for Delphi panel accuracy. These thresholds represent **Clinical Credentialing Heuristics**.
    - Fellowship Flexibility Clause: In academic trauma centers, early-career surgeons who completed specialized CMF Trauma Fellowships often manage disproportionately high operative caseloads ($\ge 40$ cases/year). Permitting Project Lead discretion for candidates with $\ge 3$ years experience prevents recruitment bottlenecks while maintaining superior clinical expertise.
  - *Classification:* **PROJECT_PROPOSAL (CREDENTIALING HEURISTIC)** grounded in surgical society standards (ACS-COT, AO CMF).

---

## 3. Retraction and Correction Register

The following corrections have been formalized in project governance documentation:

| Issue ID | Previous Claim in Draft Reports | Verified Literature Reality | Governance Correction |
| :---: | :--- | :--- | :--- |
| **CORR-01** | Diamond et al. (2014) established 80% as the standard median benchmark in healthcare Delphi studies. | Diamond et al. (2014) reported that percent agreement was used in 35% of studies, with a **median threshold of 75%** (range 50%–97%). | Reclassified 80% as an **ADRAB Project Proposal** setting a high-rigor standard above the published 75% median. |
| **CORR-02** | Round 3 exhibits participant drop-out rates exceeding 25% without meaningful convergence gains (attributed to Diamond 2014). | Diamond et al. (2014) did not evaluate round-by-round attrition. Multi-round fatigue is a general heuristic (Keeney 2011, Humphrey-Murto 2017). | Retracted attribution to Diamond 2014. Reclassified 2-round stopping rule as an operational **ADRAB Project Proposal**. |
| **CORR-03** | Akins et al. (2005) proved that 8–12 panelists yield reliability coefficients $\ge 0.80$. | Akins et al. (2005) demonstrated bootstrap stability in $N = 23$. Group reliability reaching ~0.80 at group sizes of 11–13 was derived by Dalkey (1969). | Corrected citation attribution from Akins (2005) to Dalkey (1969) / Fitch (2001). Maintained Akins for homogeneous panel stability. |
| **CORR-04** | Quorum floors of 6/8 and 7/10 are published international standards. | Literature recommends minimum response rates of 70%–80% (Keeney 2011, CREDES 2017). Exact integer floors are mathematically derived. | Explicitly classified quorum floors as an **ADRAB Operational Rule (`PROJECT_PROPOSAL`)**. |

---

## 4. Master Reference Log Summary

The complete evidence base is cataloged in [data/surveys/phase_11_methodology_reference_log.csv](file:///D:/ML_Projects/adrab/adrab/data/surveys/phase_11_methodology_reference_log.csv):

| Reference ID | Primary Citation | Study Type | Domain | Evidence Status |
| :---: | :--- | :--- | :--- | :---: |
| **REF-METH-01** | Diamond et al. (2014) *J Clin Epidemiol* | Systematic Review ($N=100$) | Consensus Definition | `PARTIALLY_VERIFIED_AND_CORRECTED` |
| **REF-METH-02** | Boulkedid et al. (2011) *PLoS ONE* | Systematic Review ($N=80$) | Quality Indicators | `VERIFIED_LITERATURE` |
| **REF-METH-03** | Jünger et al. (2017) *Palliat Med* (CREDES) | Reporting Framework | Study Conduct & Reporting | `VERIFIED_LITERATURE` |
| **REF-METH-04** | Fitch et al. (2001) *RAND/UCLA Manual* | Methodology Manual | Panel Size (9) & Disagreement | `VERIFIED_LITERATURE` |
| **REF-METH-05** | Dalkey NC (1969) *RAND Corporation* | Experimental Study | Group Size & Reliability (0.80) | `VERIFIED_LITERATURE` |
| **REF-METH-06** | Akins, Tolson, Cole (2005) *BMC Med Res* | Bootstrap Simulation ($N=23$) | Homogeneous Panel Stability | `PARTIALLY_VERIFIED_AND_CORRECTED` |
| **REF-METH-07** | Murphy et al. (1998) *Health Technol Assess* | Technology Assessment | Clinical Guideline Panels | `VERIFIED_LITERATURE` |
| **REF-METH-08** | Humphrey-Murto et al. (2017) *Med Teach* | Methodological Review | Rounds, Fatigue & Experts | `VERIFIED_LITERATURE` |
| **REF-METH-09** | Williamson et al. (2017) *Trials* (COMET) | Guideline Manual | Outcome Sets & Abstentions | `VERIFIED_LITERATURE` |
| **REF-METH-10** | Keeney, Hasson, McKenna (2011) *Textbook* | Methodology Textbook | Attrition & Response Rates | `VERIFIED_LITERATURE` |
| **REF-METH-11** | Hsu & Sandford (2007) *Pract Assess Res* | Methodological Tutorial | Stopping Rules & Rounds | `VERIFIED_LITERATURE` |
| **REF-METH-12** | ACS Committee on Trauma (2022) | Credentialing Standard | Level 1/2 Trauma Privileges | `VERIFIED_LITERATURE` |
| **REF-METH-13** | AO Foundation (AO CMF Standards 2020) | Specialist Society Standard | CMF Surgical Qualifications | `VERIFIED_LITERATURE` |
| **REF-METH-14** | Bettache et al. (2021) *J Craniomaxillofac Surg*| CMF Delphi Study ($N=13$) | Tri-Specialty Panel & Cutoffs | `VERIFIED_LITERATURE` |

---

## 5. Recommended Policy Determinations for the Project Lead

Based on this evidence audit, the following determinations are recommended for the Project Lead Decision Docket ([reports/phase_11_project_lead_decisions.md](file:///D:/ML_Projects/adrab/adrab/reports/phase_11_project_lead_decisions.md)):

1. **On `DEC-DELPHI-01` (80% Consensus & 2-Round Stopping Rule):**
   - *Recommendation:* **APPROVE AS PROJECT PROPOSAL**. Ground the 80% threshold as an ADRAB high-rigor policy choice above the published 75% median (Diamond 2014, Boulkedid 2011). Adopt the 2-round stopping rule as an operational standard to mitigate panel fatigue (Keeney 2011, Humphrey-Murto 2017), with the understanding that items achieving 75% in Round 1 will be re-evaluated in Round 2.
2. **On `DEC-DELPHI-02` (Surgeon Eligibility & Fellowship Flexibility):**
   - *Recommendation:* **APPROVE WITH FELLOWSHIP CLAUSE**. Ground the 5 criteria in ACS-COT and AO CMF credentialing standards. The fellowship clause provides necessary recruitment flexibility without lowering operative competence standards.
3. **On `DEC-DELPHI-03` (Dual-Format Response Architecture):**
   - *Recommendation:* **APPROVE**. Resolves the interpretive ambiguity of 5-point Likert disagreement on numerical thresholds, while preserving original survey text in `delphi_round_1_items.json`.
4. **On `DEC-DELPHI-04` (Abstentions & Quorum Floor):**
   - *Recommendation:* **APPROVE**. Aligns with CREDES (Jünger 2017) and COMET (Williamson 2017) guidelines to prevent forced guessing, while the $\ge 6/8$ (75%) and $\ge 7/10$ (70%) quorum floors safeguard statistical stability.
5. **On `DEC-DELPHI-05` (Non-Consensus Retention Policy):**
   - *Recommendation:* **APPROVE**. Directly operationalizes RAND/UCLA (Fitch 2001) uncertainty principles, ensuring clinical divergence is reported transparently without triggering algorithmic failure penalties.

---

*Certified under ADRAB Single-Owner Governance by Technical & Integration Partner.*


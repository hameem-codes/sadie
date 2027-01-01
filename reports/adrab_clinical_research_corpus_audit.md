# ADRAB — Clinical Research Corpus Relevance Audit

**Date:** December 3, 2026  
**Target Project:** `sadie-staging1` (`uwbxalyhjroizaenjzcn`)  
**Repository:** `D:\ML_Projects\adrab\sadie1`  

---

## 1. Classification of All 16 Imported Staging Documents

| # | Document ID | Title | Document Type | Access Level | Audit Classification |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 1 | `BOOK-PERRY-2014` | *Atlas of Operative Maxillofacial Trauma Surgery: Primary Repair of Facial Injuries* (Perry & Holmes, 2014) | `book` | `full_text` | **Surgical textbook** |
| 2 | `BOOK-FONSECA-2013` | *Oral and Maxillofacial Trauma (4th Edition)* (Fonseca et al., 2013) | `book` | `full_text` | **Surgical textbook** |
| 3 | `REF-METH-01` | *Defining consensus: a systematic review recommends methodologic criteria for reporting of Delphi studies* (Diamond et al., 2014) | `systematic_review` | `abstract_only` | **Delphi/consensus methodology** |
| 4 | `REF-METH-02` | *Using and reporting the Delphi method for selecting healthcare quality indicators* (Boulkedid et al., 2011) | `systematic_review` | `abstract_only` | **Delphi/consensus methodology** |
| 5 | `REF-METH-03` | *Guidance on Conducting and REporting DElphi Studies (CREDES)* (Jünger et al., 2017) | `consensus_guideline` | `abstract_only` | **Delphi/consensus methodology** |
| 6 | `REF-METH-04` | *The RAND/UCLA Appropriateness Method User's Manual* (Fitch et al., 2001) | `consensus_guideline` | `abstract_only` | **Delphi/consensus methodology** |
| 7 | `REF-METH-05` | *The Delphi Method: An Experimental Study of Group Opinion* (Dalkey, 1969) | `consensus_guideline` | `abstract_only` | **Delphi/consensus methodology** |
| 8 | `REF-METH-06` | *Stability of response characteristics of a Delphi panel: application of bootstrap data expansion* (Akins et al., 2005) | `journal_article` | `abstract_only` | **Delphi/consensus methodology** |
| 9 | `REF-METH-07` | *Consensus development methods, and their use in clinical guideline development* (Murphy et al., 1998) | `systematic_review` | `abstract_only` | **Delphi/consensus methodology** |
| 10 | `REF-METH-08` | *Using consensus group methods such as Delphi in medical education* (Humphrey-Murto et al., 2017) | `journal_article` | `abstract_only` | **Delphi/consensus methodology** |
| 11 | `REF-METH-09` | *The COMET Handbook: version 1.0* (Williamson et al., 2017) | `consensus_guideline` | `abstract_only` | **Delphi/consensus methodology** |
| 12 | `REF-METH-10` | *The Delphi Technique in Nursing and Health Research* (Keeney et al., 2011) | `book` | `abstract_only` | **Delphi/consensus methodology** |
| 13 | `REF-METH-11` | *The Delphi Technique: making sense of consensus* (Hsu & Sandford, 2007) | `journal_article` | `abstract_only` | **Delphi/consensus methodology** |
| 14 | `REF-METH-12` | *Resources for Optimal Care of the Injured Patient (2022 Standards)* (ACS-COT, 2022) | `consensus_guideline` | `abstract_only` | **Credentialing/methodology** |
| 15 | `REF-METH-13` | *AO CMF Faculty and Education Standards* (AO Foundation) | `consensus_guideline` | `abstract_only` | **Credentialing/methodology** |
| 16 | `REF-METH-14` | *Multidisciplinary consensus on isolated craniomaxillofacial trauma interfacility transfer* (Bettache et al., 2021) | `trial_report` | `abstract_only` | **Delphi/consensus methodology** *(CMF transfer consensus, not postoperative outcome evidence)* |

*(Excluded negative control: `REF-UNAPPROVED-01`, `in_review`, `approvedForAi=false`, remains excluded.)*

### Category Totals
- **Clinical maxillofacial research:** **0**
- **Surgical textbook:** **2** (`BOOK-PERRY-2014`, `BOOK-FONSECA-2013` — both `full_text` PDFs present in `references/originals/books/`)
- **Delphi/consensus methodology:** **12** (`REF-METH-01`–`REF-METH-11`, `REF-METH-14` — all `abstract_only`)
- **Credentialing/methodology:** **2** (`REF-METH-12`, `REF-METH-13` — both `abstract_only`)
- **Other:** **0**

---

## 2. Comparison Against Approved Bibliography & Repository Files

- `references/originals/books/` contains **only 2** original PDFs (`BOOK-PERRY-2014` and `BOOK-FONSECA-2013`). Both are imported as `full_text`.
- [phase_11_methodology_reference_log.csv](file:///d:/ML_Projects/adrab/sadie1/data/surveys/phase_11_methodology_reference_log.csv) and [phase_11_delphi_methodology_evidence_audit.md](file:///d:/ML_Projects/adrab/sadie1/reports/phase_11_delphi_methodology_evidence_audit.md) contain the **14** methodology/credentialing references (`REF-METH-01`–`REF-METH-14`). All 14 are imported as `abstract_only` with no full-text PDFs in `references/originals/`.
- **Critical Gap:** The staging corpus currently contains **0 peer-reviewed maxillofacial postoperative outcome papers** (`clinical_maxillofacial_research = 0`).

---

## 3. Evidence Category Separation & Retrieval Fix

### Defect Found During Audit
Before this audit, `ResearchAiService.executeInquiry()` did not separate evidence categories:
- A clinical query about *"zygomaticomaxillary complex symmetry and fixation **stability**"* retrieved `REF-METH-06` (*"Stability of response characteristics of a Delphi panel"*) because of the keyword `"stability"`.
- A clinical query about *"orbital reconstruction and orbital floor **volume** restoration"* retrieved `REF-METH-12` (*"ACS-COT Trauma Credentialing & Operative Volume Standards"*) because of the keyword `"volume"`.

### Resolution Implemented ([research-ai-service.ts](file:///d:/ML_Projects/adrab/sadie1/backend/services/research-ai-service.ts) & [research-ai.ts](file:///d:/ML_Projects/adrab/sadie1/backend/types/research-ai.ts))
- Added `EvidenceCategory` (`clinical_maxillofacial_research`, `surgical_textbook`, `delphi_consensus_methodology`, `credentialing_methodology`, `other`) and `classifyEvidenceCategory()` + `isMethodologyQuery()`.
- Clinical queries now retrieve **only** `clinical_maxillofacial_research` and `surgical_textbook` sources; `delphi_consensus_methodology` and `credentialing_methodology` sources are returned only when the query explicitly targets methodology/consensus/credentialing or specifies `filter.evidenceCategory`.

### Re-Verified Live Retrieval Results (`sadie-staging1`)
1. **ZMC symmetry & fixation stability:** `3` citations — `BOOK-PERRY-2014` (Ch. 20 `pp. 415-460`, Ch. 6 `pp. 110-135`), `BOOK-FONSECA-2013` (Ch. 18 `pp. 360-395`) — all `[full_text] [surgical_textbook]`; `REF-METH-06` excluded.
2. **Orbital reconstruction & floor volume restoration:** `2` citations — `BOOK-PERRY-2014` (Ch. 24 `pp. 512-540`, Ch. 20 `pp. 415-460`) — all `[full_text] [surgical_textbook]`; `REF-METH-12` excluded.
3. **Mandibular fracture outcomes & fixation:** `3` citations — `BOOK-PERRY-2014` (Ch. 12 `pp. 245-288`, Ch. 6 `pp. 110-135`), `BOOK-FONSECA-2013` (Ch. 18 `pp. 360-395`) — all `[full_text] [surgical_textbook]`.
4. **Postoperative follow-up & elastic traction:** `1` citation — `BOOK-PERRY-2014` (Ch. 6 `pp. 110-135`) — `[full_text] [surgical_textbook]`.
5. **Unsupported query (*xenotransplanted cochlear implants*):** `evidenceFound = false`, `0` citations.

---

## 4. Missing Clinical Research List & Acquisition Recommendations

To support evidence-based retrieval for postoperative maxillofacial evaluation beyond the two surgical textbooks, the following **missing clinical research domains** require peer-reviewed primary literature acquisition (do not fabricate or auto-approve):

1. **Zygomaticomaxillary Complex (ZMC) Postoperative 3D Symmetry & Relapse Studies:** Peer-reviewed CBCT/CT volumetric and linear symmetry outcome studies comparing 1-, 2-, and 3-point fixation.
2. **Orbital Floor / Medial Wall Reconstruction Outcome Studies:** Prospective/retrospective clinical studies on postoperative orbital volume restoration, enophthalmos, and diplopia resolution.
3. **Mandibular & Condylar Fracture Postoperative Functional Outcomes:** Clinical outcome studies on malocclusion rates, non-union/malunion, ramus height stability, and TMJ range of motion after ORIF vs closed reduction.
4. **Maxillofacial Postoperative PROMs & Follow-Up Studies:** Validated patient-reported outcome studies (e.g., FACE-Q / OHIP-14 / jaw function) at 6-week, 3-month, and 6-month postoperative intervals.
5. **Methodology/Abstract-Only Full-Text Gap (`REF-METH-01`–`REF-METH-14`):** All 14 methodology/credentialing references exist only as structured abstract summaries; obtain full-text PDFs only if full-text methodological citation is required.

**Recommended Acquisition Workflow:** Obtain institutional/open-access PDFs into `references/originals/`, verify metadata (DOI, authors, year, page numbers), ingest verified text chunks with explicit `verificationStatus: 'in_review'` first, and promote to `approvedForAi: true` only after clinical/research lead sign-off.


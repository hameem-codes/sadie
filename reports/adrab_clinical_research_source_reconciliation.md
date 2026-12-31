# ADRAB — Clinical Research Source Reconciliation Report

**Date:** December 3, 2026  
**Target Project:** `sadie-staging1` (`uwbxalyhjroizaenjzcn`)  
**Repository:** `D:\ML_Projects\adrab\sadie1`  
**Staging Corpus Mutation Status:** **NOT MODIFIED** (Awaiting explicit approval before importing additional clinical papers)

---

## 1. Source Registry Inspection Summary

| Source Registry / Artifact | Contents Found | Presence in `seed-research-corpus.json` & Staging |
| :--- | :--- | :--- |
| `references/originals/books/` + [source_inspection.md](file:///d:/ML_Projects/adrab/sadie1/reports/source_inspection.md) | 2 full-text surgical textbooks (`BOOK-PERRY-2014`, `BOOK-FONSECA-2013`) | **Imported** (`2` `full_text`, `7` verified chunks) |
| [phase_11_methodology_reference_log.csv](file:///d:/ML_Projects/adrab/sadie1/data/surveys/phase_11_methodology_reference_log.csv) | 14 Delphi/consensus/credentialing references (`REF-METH-01`–`REF-METH-14`) | **Imported** (`14` `abstract_only`, `14` chunks) |
| [research_paper_registry.csv](file:///d:/ML_Projects/adrab/sadie1/data/extracted/research_paper_registry.csv) + [research_batch_01_verification_audit.md](file:///d:/ML_Projects/adrab/sadie1/reports/research_batch_01_verification_audit.md) | 14 peer-reviewed clinical maxillofacial research papers (`PAP-001`–`PAP-014`) | **MISSING** from `seed-research-corpus.json` and `sadie-staging1` (`0/14` imported) |

---

## 2. Recovered Clinical Maxillofacial Studies (`PAP-001`–`PAP-014`)

All 14 missing papers were previously audited in [research_batch_01_verification_audit.md](file:///d:/ML_Projects/adrab/sadie1/reports/research_batch_01_verification_audit.md). Until explicit approval is granted for staging import, all 14 are staged in this plan as **`verification_status = in_review`** and **`approved_for_ai = false`** (never auto-approved).

| Paper ID | Domain | Exact Authors & Year | Exact Title & Journal | DOI / PMID / PMCID | Access Availability | Proposed Staging Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `PAP-001` | ZMC Symmetry & Reconstruction | Ho JPTF, Schreurs R, Milstein DMJ, Dubois L, Maal TJJ, de Lange J, Becking AG (2016) | *Measuring zygomaticomaxillary complex symmetry three-dimensionally with the use of mirroring and surface based matching techniques*, *J Craniomaxillofac Surg* 44(10):1706–1712 | DOI: `10.1016/j.jcms.2016.07.034`<br>PMID: `27591093` | **Abstract-Only** (Paywalled) | `in_review`, `approved_for_ai=false` |
| `PAP-002` | ZMC Symmetry & Reconstruction | Ho JPTF, Schreurs R, Aydi S, Milstein DMJ, Dubois L, Maal TJJ, de Lange J, Becking AG (2017) | *Natural variation of the zygomaticomaxillary complex symmetry in normal individuals*, *J Craniomaxillofac Surg* 45(12):1927–1933 | DOI: `10.1016/j.jcms.2017.09.017`<br>PMID: `29046241` | **Abstract-Only** (Paywalled) | `in_review`, `approved_for_ai=false` |
| `PAP-003` | Orbital Reconstruction, Volume & Enophthalmos | Whitehouse RW, Batterbury M, Jackson A, Noble JL (1994) | *Prediction of enophthalmos by computed tomography after 'blow out' orbital fracture*, *Br J Ophthalmol* 78(8):618–620 | DOI: `10.1136/bjo.78.8.618`<br>PMID: `7918289`<br>PMCID: `PMC504888` | **Full-Text** (Open Access PMC) | `in_review`, `approved_for_ai=false` |
| `PAP-004` | Orbital Reconstruction, Volume & Enophthalmos | Zhang Z, Zhang Y, He Y, An J, Zwahlen RA (2012) | *Correlation between volume of herniated orbital contents and the amount of enophthalmos in orbital floor and wall fractures*, *J Oral Maxillofac Surg* 70(1):68–73 | DOI: `10.1016/j.joms.2011.02.036`<br>PMID: `21664740` | **Abstract-Only** (Paywalled) | `in_review`, `approved_for_ai=false` |
| `PAP-005` | Orbital Reconstruction, Volume & Enophthalmos | Bly RA, Chang SH, Cudejkova M, Liu JJ, Moe KS (2013) *(author list corrected per batch 01 audit)* | *Computer-guided orbital reconstruction to improve outcomes*, *JAMA Facial Plast Surg* 15(2):113–120 | DOI: `10.1001/jamafacial.2013.316`<br>PMID: `23328551` | **Abstract-Only** (Paywalled) | `in_review`, `approved_for_ai=false` |
| `PAP-006` | Mandibular & Condylar Fracture Outcomes | Eckelt U, Schneider M, Erasmus F, Gerlach KL, Kuhlisch E, Loukota R, Rasse M, Schubert J, Terheyden H (2006) | *Open versus closed treatment of fractures of the mandibular condylar process--a prospective randomized multi-centre study*, *J Craniomaxillofac Surg* 34(5):306–314 | DOI: `10.1016/j.jcms.2006.03.003`<br>PMID: `16781159` | **Abstract-Only** (Paywalled) | `in_review`, `approved_for_ai=false` |
| `PAP-007` | Mandibular & Condylar Fracture Outcomes | Ellis E 3rd, Simon P, Throckmorton GS (2000) | *Occlusal results after open or closed treatment of fractures of the mandibular condylar process*, *J Oral Maxillofac Surg* 58(3):260–268 | DOI: `10.1016/s0278-2391(00)90047-8`<br>PMID: `10716106` | **Abstract-Only** (Paywalled) | `in_review`, `approved_for_ai=false` |
| `PAP-008` | Mandibular & Condylar Fracture Outcomes | Adeyemi MF, Adeyemo WL, Ogunlewe MO, Ladeinde AL (2012) | *Is healing outcome of 2 weeks intermaxillary fixation different from that of 4 to 6 weeks intermaxillary fixation in the treatment of mandibular fractures?*, *J Oral Maxillofac Surg* 70(8):1896–1902 | DOI: `10.1016/j.joms.2012.04.006`<br>PMID: `22793957` | **Abstract-Only** (Paywalled) | `in_review`, `approved_for_ai=false` |
| `PAP-014` | Mandibular & Condylar Fracture Outcomes | Mittermiller PA, Bidwell SS, Thieringer FM, Cornelius CP, Trickey AW, Kontio R, Girod S (2019) | *The Comprehensive AO CMF Classification System for Mandibular Fractures: A Multicenter Validation Study*, *Craniomaxillofac Trauma Reconstr* 12(4):254–265 | DOI: `10.1055/s-0038-1677459`<br>PMID: `31719949`<br>PMCID: `PMC6834479` | **Full-Text** (Open Access PMC) | `in_review`, `approved_for_ai=false` |
| `PAP-009` | Fixation, Plate Complications & Removal | Kroon FHM, Mathisson M, Cordey JR, Rahn BA (1991) | *The use of miniplates in mandibular fractures: An in vitro study*, *J Craniomaxillofac Surg* 19(5):199–204 | DOI: `10.1016/s1010-5182(05)80547-5`<br>PMID: `1943807` | **Abstract-Only** (Paywalled) | `in_review`, `approved_for_ai=false` |
| `PAP-010` | Fixation, Plate Complications & Removal | Nagase DY, Courtemanche DJ, Peters DA (2005) | *Plate removal in traumatic facial fractures: 13-year practice review*, *Ann Plast Surg* 55(6):608–611 | DOI: `10.1097/01.sap.0000189666.13860.c0`<br>PMID: `16327461` | **Abstract-Only** (Paywalled) | `in_review`, `approved_for_ai=false` |
| `PAP-011` | Fixation, Plate Complications & Removal | Mosbah MR, Oloyede D, Koppel DA, Moos KF, Stenhouse D (2003) | *Miniplate removal in trauma and orthognathic surgery--a retrospective study*, *Int J Oral Maxillofac Surg* 32(2):148–151 | DOI: `10.1054/ijom.2002.0344`<br>PMID: `12615467` | **Abstract-Only** (Paywalled) | `in_review`, `approved_for_ai=false` |
| `PAP-012` | Postoperative Patient-Reported Outcomes | Elegbede A, Mermulla S, Diaconu SC, McNichols C, Liang Y, Liang F, Rasko YM, Grant MP, Nam AJ (2018) | *Patient-reported Outcomes in Facial Reconstruction: Assessment of FACE-Q Scales and Predictors of Satisfaction*, *Plast Reconstr Surg Glob Open* 6(12):e2004 | DOI: `10.1097/GOX.0000000000002004`<br>PMID: `30656106`<br>PMCID: `PMC6326617` | **Full-Text** (Open Access PMC) | `in_review`, `approved_for_ai=false` |
| `PAP-013` | Postoperative Patient-Reported Outcomes | Pusic AL, Klassen AF, Scott AM, Cano SJ (2013) | *Development and psychometric evaluation of the FACE-Q satisfaction with appearance scale: a new patient-reported outcome instrument for facial aesthetics patients*, *Clin Plast Surg* 40(2):249–260 | DOI: `10.1016/j.cps.2012.12.001`<br>PMID: `23506765` | **Abstract-Only** (Paywalled) | `in_review`, `approved_for_ai=false` |

---

## 3. Idempotent Staging Import Plan (Pending Approval)

1. **Preserve Existing Staging Records:** Keep `BOOK-PERRY-2014`, `BOOK-FONSECA-2013` (`surgical_textbook`), and `REF-METH-01`–`REF-METH-14` (`delphi_consensus_methodology` / `credentialing_methodology`) untouched.
2. **Stage `PAP-001`–`PAP-014` as `in_review` (`approved_for_ai = false`):**
   - Preserve `PAP-001`–`PAP-014` IDs, verified metadata, `access_level` (`full_text` for `PAP-003`, `PAP-012`, `PAP-014`; `abstract_only` for the remaining 11), and verified finding summaries from [research_batch_01_verification_audit.md](file:///d:/ML_Projects/adrab/sadie1/reports/research_batch_01_verification_audit.md) without fabricating abstracts or page numbers.
   - Use `getResearchDocumentById(id)` idempotency checks so reruns never duplicate or overwrite existing records.
3. **Explicit Approval Gate:** After Project Lead review of the `in_review` records, promote verified `PAP-001`–`PAP-014` records to `verification_status = 'approved'` and `approved_for_ai = true`.
4. **Category Separation Preserved:** `ResearchAiService` classifies `PAP-001`–`PAP-014` as `clinical_maxillofacial_research`, keeping them distinct from `surgical_textbook` and `delphi_consensus_methodology`.

---

## 4. Current Staging Retrieval Verification

Tested against `sadie-staging1` (before importing `PAP-001`–`PAP-014`):
- **ZMC symmetry:** Returns `BOOK-PERRY-2014` (Ch. 20, Ch. 6) & `BOOK-FONSECA-2013` (Ch. 18) as `[full_text] [surgical_textbook]`; methodology sources excluded.
- **Orbital reconstruction:** Returns `BOOK-PERRY-2014` (Ch. 24, Ch. 20) as `[full_text] [surgical_textbook]`; credentialing sources excluded.
- **Mandibular fractures:** Returns `BOOK-PERRY-2014` (Ch. 12, Ch. 6) & `BOOK-FONSECA-2013` (Ch. 18) as `[full_text] [surgical_textbook]`.
- **Postoperative PROMs / FACE-Q:** Returns `evidenceFound = false`, `0` citations (accurately reports missing evidence until `PAP-012` / `PAP-013` are approved and imported).

**Approval Request:** Please confirm if you would like to proceed with importing `PAP-001`–`PAP-014` into `sadie-staging1` (initially as `in_review` / `approved_for_ai=false`, or approved for AI retrieval).


# ADRAB — Staging Research Corpus Seeding & Retrieval Report

**Date:** December 3, 2026  
**Target Project:** `sadie-staging1` (`uwbxalyhjroizaenjzcn`)  
**Repository:** `D:\ML_Projects\adrab\sadie1`  

---

## 1. Corpus Seeding Summary

Executed idempotent seeder [seed-research-corpus.ts](file:///d:/ML_Projects/adrab/sadie1/backend/db/seed-research-corpus.ts) against [seed-research-corpus.json](file:///d:/ML_Projects/adrab/sadie1/backend/data/seed-research-corpus.json) on `sadie-staging1` PostgreSQL:

- **Total Source Entries Inspected:** `17`
- **Imported Approved Documents:** `16` (`2` `full_text` textbooks, `14` `abstract_only` consensus/methodology references)
- **Imported Verified Chunks:** `21`
- **Rejected / Excluded Sources:** `1` (`REF-UNAPPROVED-01`: *"Experimental Radiomics in Unvalidated Trauma Cohorts: Preliminary Speculative Analysis"*, rejected because `verificationStatus=in_review`, `approvedForAi=false`)
- **Idempotency Verification (Pass 2):** Re-running `seedApprovedResearchCorpus()` imported `0` new documents, skipped `16` existing verified documents without overwriting, and rejected `1` unapproved source.

### Imported Sources Breakdown
1. **Full-Text Maxillofacial Surgical Textbooks (`2` documents, `7` chunks):**
   - `BOOK-PERRY-2014`: *Atlas of Operative Maxillofacial Trauma Surgery: Primary Repair of Facial Injuries* (`4` chunks: Ch. 6, Ch. 12, Ch. 20, Ch. 24)
   - `BOOK-FONSECA-2013`: *Oral and Maxillofacial Trauma (4th Edition)* (`3` chunks: Ch. 18, Ch. 22, Ch. 26)
2. **Abstract-Only Methodology, Consensus & Credentialing References (`14` documents, `14` chunks):**
   - `REF-METH-01` through `REF-METH-14` (Delphi consensus methodology, CREDES, RAND/UCLA, COMET, ACS-COT trauma credentialing, AO CMF faculty standards, and multidisciplinary craniomaxillofacial consensus). Preserved as `abstract_only` methodology/governance references rather than clinical outcome evidence.

---

## 2. Live Retrieval Verification (`ResearchAiService` on `sadie-staging1`)

| # | Query Topic | `evidenceFound` | Citations Returned | Access Distinction & Grounding |
| :--- | :--- | :---: | :---: | :--- |
| 1 | Zygomaticomaxillary complex symmetry & fixation stability | `true` | `4` | `BOOK-PERRY-2014` (Ch. 20, Ch. 6 `[full_text]`), `BOOK-FONSECA-2013` (Ch. 18 `[full_text]`), `REF-METH-06` (`[abstract_only]`) |
| 2 | Orbital reconstruction & orbital floor volume restoration | `true` | `3` | `BOOK-PERRY-2014` (Ch. 24, Ch. 20 `[full_text]`), `REF-METH-12` (`[abstract_only]`) |
| 3 | Mandibular fracture outcomes & fixation | `true` | `3` | `BOOK-PERRY-2014` (Ch. 12, Ch. 6 `[full_text]`), `BOOK-FONSECA-2013` (Ch. 18 `[full_text]`) |
| 4 | Postoperative follow-up & elastic traction | `true` | `1` | `BOOK-PERRY-2014` (Ch. 6 `[full_text]`) |
| 5 | Unsupported query (*10-year outcomes of xenotransplanted cochlear implants*) | `false` | `0` | Explicitly reported `"Evidence is unavailable in the approved literature repository for this query..."`; zero invented citations |

---

## 3. Local Test & Environment Verification

- **`backend/tests/research-ai.test.ts`:** **7/7 passed, 0 failed**.
- **Safety Flags Restored:** Set `LIVE_STAGING_TESTS=false` and `LIVE_CLOUD_STORAGE_TESTS=false` in [.env](file:///d:/ML_Projects/adrab/sadie1/.env) so routine test runs do not mutate staging data.
- **Clinical Safety:** No automated clinical scoring, healing predictions, or treatment recommendations enabled; zero frontend files under `src/` modified.

---

## 4. Unresolved Gaps

- `REF-METH-01`–`REF-METH-14` remain `abstract_only` methodology/governance summaries; additional peer-reviewed maxillofacial clinical outcome papers can be added later only after formal verification.
- `CitationItem` metadata in `ResearchAiService` currently maps `documentTitle` from `d.document.title` in `citations` while `pageStart`/`pageEnd` are rendered in the formatted answer body (not populated as separate fields on the raw `CitationItem` object).


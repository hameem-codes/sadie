# ADRAB — Staging Clinical Papers Import Report (`PAP-001`–`PAP-014`)

**Date:** December 3, 2026  
**Target Project:** `sadie-staging1` (`uwbxalyhjroizaenjzcn`)  
**Repository:** `D:\ML_Projects\adrab\sadie1`  
**Importer Script:** [seed-clinical-papers-review.ts](file:///d:/ML_Projects/adrab/sadie1/backend/db/seed-clinical-papers-review.ts)  

---

## 1. Import Summary & Governance Compliance

- **Papers Imported:** `14` (`PAP-001` through `PAP-014`)
- **Verification Status:** **`in_review`** for all `14/14` papers
- **AI Retrieval Approval (`approved_for_ai`):** **`false` (`0`)** for all `14/14` papers (none auto-approved)
- **Existing 16 Staging Documents:** Preserved unchanged (`BOOK-PERRY-2014`, `BOOK-FONSECA-2013`, `REF-METH-01`–`REF-METH-14`; `approvedForAiCount = 16` unchanged)
- **Idempotency Pass 2:** `0` imported, `14` skipped without duplicating or overwriting
- **Total Staging Corpus Counts:** `30` documents (`16` approved, `14` `in_review`, `1` `REF-UNAPPROVED-01` still excluded), `35` chunks (`21` existing + `14` verified evidence summary chunks)

---

## 2. Imported Records & Source Content Availability

| Paper ID | Clinical Category | Access Level | Source Content Available | Unavailable Content | Status in Staging |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `PAP-001` | ZMC symmetry and reconstruction | `abstract_only` | Verified metadata + [research_evidence_batch_01.csv](file:///d:/ML_Projects/adrab/sadie1/data/extracted/research_evidence_batch_01.csv) summary (`RES-EVD-001`) | Full-text PDF (paywalled) | `in_review`, `approved_for_ai=false` |
| `PAP-002` | ZMC symmetry and reconstruction | `abstract_only` | Verified metadata + summary (`RES-EVD-002`) | Full-text PDF (paywalled) | `in_review`, `approved_for_ai=false` |
| `PAP-003` | Orbital reconstruction and enophthalmos | `full_text` | Verified metadata + PMC504888 summary (`RES-EVD-003`) | Local PDF not in `references/originals/` | `in_review`, `approved_for_ai=false` |
| `PAP-004` | Orbital reconstruction and enophthalmos | `abstract_only` | Verified metadata + summary (`RES-EVD-004`) | Full-text PDF (paywalled) | `in_review`, `approved_for_ai=false` |
| `PAP-005` | Orbital reconstruction and enophthalmos | `abstract_only` | Verified metadata (corrected authors per batch 01 audit) + summary (`RES-EVD-005`) | Full-text PDF (paywalled) | `in_review`, `approved_for_ai=false` |
| `PAP-006` | Mandibular and condylar fracture outcomes | `abstract_only` | Verified metadata + summary (`RES-EVD-006`) | Full-text PDF (paywalled) | `in_review`, `approved_for_ai=false` |
| `PAP-007` | Mandibular and condylar fracture outcomes | `abstract_only` | Verified metadata + summary (`RES-EVD-007`) | Full-text PDF (paywalled) | `in_review`, `approved_for_ai=false` |
| `PAP-008` | Mandibular and condylar fracture outcomes | `abstract_only` | Verified metadata + summary (`RES-EVD-008`) | Full-text PDF (paywalled) | `in_review`, `approved_for_ai=false` |
| `PAP-009` | Fixation and plate complications | `abstract_only` | Verified metadata + summary (`RES-EVD-009`) | Full-text PDF (paywalled) | `in_review`, `approved_for_ai=false` |
| `PAP-010` | Fixation and plate complications | `abstract_only` | Verified metadata + summary (`RES-EVD-010`) | Full-text PDF (paywalled) | `in_review`, `approved_for_ai=false` |
| `PAP-011` | Fixation and plate complications | `abstract_only` | Verified metadata + summary (`RES-EVD-011`) | Full-text PDF (paywalled) | `in_review`, `approved_for_ai=false` |
| `PAP-012` | Postoperative patient-reported outcomes | `full_text` | Verified metadata + PMC6326617 summary (`RES-EVD-012`) | Local PDF not in `references/originals/` | `in_review`, `approved_for_ai=false` |
| `PAP-013` | Postoperative patient-reported outcomes | `abstract_only` | Verified metadata + summary (`RES-EVD-013`) | Full-text PDF (paywalled) | `in_review`, `approved_for_ai=false` |
| `PAP-014` | Mandibular and condylar fracture outcomes | `full_text` | Verified metadata + PMC6834479 summary (`RES-EVD-014`) | Local PDF not in `references/originals/` | `in_review`, `approved_for_ai=false` |

---

## 3. Verification Results

- **PostgreSQL Verification (`sadie-staging1`):**
  - `count = 14`, `allInReview = true`, `allUnapproved = true` (`approved_for_ai = 0`).
  - `fullTextIds = ["PAP-003", "PAP-012", "PAP-014"]`, `abstractOnlyCount = 11`.
  - Existing 16 documents (`BOOK-PERRY-2014`, `BOOK-FONSECA-2013`, `REF-METH-01`–`REF-METH-14`) remain intact.
- **AI Retrieval Gating Verification:**
  - Live `ResearchAiService` queries on `sadie-staging1` (including the FACE-Q/PROMs query targeting `PAP-012`/`PAP-013`) returned **0** `PAP-*` records, confirming `in_review` / `approved_for_ai = false` papers are strictly excluded from AI retrieval until surgeon approval.
- **Automated Research Tests:**
  - `backend/tests/research-ai.test.ts`: **7/7 passed, 0 failed**.
- **Safety:** Zero frontend files (`src/`) or clinical rubric/scoring files were modified.


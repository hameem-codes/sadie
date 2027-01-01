# ADRAB — Staging End-to-End Demo Verification Report

**Date:** December 3, 2026  
**Target Environment:** `sadie-staging1` (`uwbxalyhjroizaenjzcn`) via live `createDevApiServer()` (`DB_DRIVER=postgres`, `STORAGE_PROVIDER=supabase`)  
**Repository:** `D:\ML_Projects\adrab\sadie1`  

---

## 1. End-to-End Workflow Results (Live Staging Services)

| Step | Scope & Endpoints Exercised | Service Used | Result |
| :--- | :--- | :--- | :---: |
| **1. Authentication** | Unauthenticated `GET /api/cases` → `401`; `signInWithPassword` → `signOut` → `signInWithPassword` (`staging-surgeon@example.com`); `GET /api/users` profile & role (`Chief Surgeon`) | Live Supabase Auth + Staging PostgreSQL | **PASS** |
| **2. Case Workflow** | `POST /api/cases` (`201`) → `PATCH /api/cases/:id` (`200`) → `GET /api/cases` & `GET /api/cases/:id` (`200`, verified updated stage & notes persisted) | Live Staging PostgreSQL | **PASS** |
| **3. File Workflow** | Synthetic 67-byte PNG → `POST /api/cases/:id/files/upload-url` (`201`) → direct `PUT` to signed URL → `POST /api/cases/:id/files/confirm` (`200`, atomic RPC) → `GET /api/cases/:id/files` (`bucketName=case-files`) → `POST /api/cases/:id/files/:fileId/sign` + signed download SHA-256 match → `DELETE /api/cases/:id/files/:fileId` (`200`) | Live Staging PostgreSQL + Live `case-files` Private Bucket | **PASS** |
| **4. Clinical Records** | `POST /api/cases/:id/clinical/examinations` (`201`), `POST .../questionnaires` (`201`), `POST .../radiology` (`201`), `PATCH .../radiology/:obsId/verify` (`200`, `verified`), and `GET` persistence checks | Live Staging PostgreSQL | **PASS** |
| **5. Copilot & Guardrails** | `POST /api/copilot/conversations` (`201`) → 5 messages (`201` each): greeting (`0` citations), general CBCT answer, orbital reconstruction research (`BOOK-PERRY-2014` only; `0` `PAP-*` and `0` `REF-METH-*`), case review, scoring/relapse refusal; `GET /api/copilot/conversations` persistence; `POST /api/cases/:id/analyze` → **`HTTP 501`** | Live Staging PostgreSQL + `ResearchAiService` | **PASS** |
| **6. Cleanup & Preservation** | Verified `casesLeft=0`, `convosLeft=0`, `filesLeft=0`, `profilesLeft=1` (`staging-surgeon@example.com`), `totalResearchDocs=30`, `papCount=14`, `allPapInReview=true` (`approved_for_ai=0`) | Live Staging PostgreSQL + Storage | **PASS** |

---

## 2. Defects Found & Fixed During Live E2E

1. **PostgreSQL UUID Generation in Clinical Records & Copilot Services:**
   - **Cause:** `ClinicalRecordsService` (`exam-...`, `prom-...`, `rad-...`) and `CopilotService` (`msg-...`) generated string-prefixed IDs that failed PostgreSQL `UUID` column validation (`22P02`).
   - **Fix:** Updated [clinical-records-service.ts](file:///d:/ML_Projects/adrab/sadie1/backend/services/clinical-records-service.ts) and [copilot-service.ts](file:///d:/ML_Projects/adrab/sadie1/backend/services/copilot-service.ts) to generate `crypto.randomUUID()` when `this.db.driver === 'postgres'` while preserving existing prefixed IDs in local SQLite tests.

---

## 3. Local Verification Suite Results

- **`npm run test:backend`:** **155 passed, 2 skipped, 0 failed** (157 total; `staging-live-integration.test.ts` and `storage-cloud-integration.test.ts` skipped because `LIVE_STAGING_TESTS=false` and `LIVE_CLOUD_STORAGE_TESTS=false` in [.env](file:///d:/ML_Projects/adrab/sadie1/.env)).
- **`npx oxlint backend/ api/`:** **0 errors** (4 pre-existing unused-import warnings).
- **`npm run build`:** **Passed** (`tsc -b && vite build` compiled 2,608 modules cleanly).

---

## 4. Safety & Governance Confirmation

- **All 14 Clinical Papers (`PAP-001`–`PAP-014`):** Confirmed `verification_status = 'in_review'` and `approved_for_ai = 0` (`false`), and strictly excluded from AI retrieval.
- **No Frontend / Rubric Changes:** Zero files under `src/` or clinical scoring/rubric logic were modified.
- **Environment Flags:** `LIVE_STAGING_TESTS=false` and `LIVE_CLOUD_STORAGE_TESTS=false` confirmed in [.env](file:///d:/ML_Projects/adrab/sadie1/.env).


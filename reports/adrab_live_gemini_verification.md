# ADRAB / SADIE — Phase 2A Live Gemini Verification Report

**Date:** 2026-12-19  
**Project:** `C:\adrab\sadie1`  
**Branch:** `recovery/phase1-phase2a-integration`  
**Verification Status:** **LIVE VERIFIED** — Google Gemini API reached end-to-end through the SADIE Copilot API (`provider=gemini`, `model=gemini-3.8-flash`), with conversation history, approved-source citation validation, pre-LLM guardrails, offline regressions, and production build all passing (`LIVE_GEMINI_TESTS` restored to `false`).

---

## 1. Preflight & Security Isolation

- **`GEMINI_API_KEY`:** Present in `C:\adrab\sadie1\.env` (`present=True`, length `53` characters; secret value never printed).
- **`GEMINI_MODEL`:** `.env` specifies `gemini-3.8-flash`, matching the backend default in `backend/config/env.ts` (`'gemini-3.8-flash'`).
- **Backend-only key access verified:**
  - `backend/services/llm-provider.ts` calls `assertServerSide()` and reads `GEMINI_API_KEY` only from `getServerEnv()`.
  - `backend/config/env.ts` (`getClientSafeEnv()`) explicitly throws if `GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, or `DATABASE_URL` appears in client-safe output.
  - Static scan across `src/` and rebuilt `dist/` returned `0` references to `GEMINI_API_KEY`.
- **Initial live-test flags:** `LIVE_GEMINI_TESTS=false`, `LIVE_STAGING_TESTS=false`, `LIVE_CLOUD_STORAGE_TESTS=false`.

---

## 2. Issues Found & Minimal Fixes Applied

1. **Default 30s Gemini timeout exceeded by `gemini-3.8-flash` thinking latency:**
   - Initial live run of `backend/tests/llm-integration.test.ts` with `GEMINI_TIMEOUT_MS=30000` timed out across 3 attempts (`30010 ms`, `30007 ms`, `30017 ms` -> `504 LLM_TIMEOUT`), while direct endpoint diagnostics confirmed `GET /v1beta/models/gemini-3.8-flash` returned `HTTP 200` (`123 ms`) and `POST /v1beta/models/gemini-3.8-flash:generateContent` returned `HTTP 200` (`19,239 ms`).
   - **Fix:** Raised `GEMINI_TIMEOUT_MS` default from `30000` to `90000` in `backend/config/env.ts`, `backend/services/llm-provider.ts`, `.env.example`, and `.env` without modifying model selection (`gemini-3.8-flash`) or clinical logic.
2. **`backend/dev-server.ts` did not auto-load `.env`:**
   - Added `import 'dotenv/config';` to `backend/dev-server.ts` so `npm run dev:api` and `createDevApiServer()` load `GEMINI_API_KEY` and `GEMINI_TIMEOUT_MS` from `.env` automatically.

---

## 3. Live `llm-integration.test.ts` Execution (`LIVE_GEMINI_TESTS=true`)

Executed `npx tsx --test backend/tests/llm-integration.test.ts` with temporary `LIVE_GEMINI_TESTS=true`:
- **Result:** **`13` passed, `0` failed, `0` skipped** (exit code `0`, `7,089.6 ms` total).
- **Live smoke test:** `[LLM] requestId=llm-7be9470e-e496-4324-9b9d-9161ea29b381 provider=gemini model=gemini-3.8-flash intent=general_question status=ok attempt=1 durationMs=5082` (`5,102.6 ms` test duration).
- **Offline/mocked checks in same run (`12`):** Real `@google/genai` SDK init, missing-key `503 LLM_PROVIDER_UNAVAILABLE`, mocked `502 LLM_AUTH_ERROR`, mocked `504 LLM_TIMEOUT` retries, mocked `429 LLM_QUOTA_EXCEEDED`, mocked general/continuity/research/citation-rejection/no-evidence/case-isolation/guardrail checks all passed.

---

## 4. Live SADIE Copilot HTTP API Workflow Verification (Synthetic Only)

Executed end-to-end against `createDevApiServer()` (`backend/dev-server.ts` -> `api/copilot/conversations/*`, `api/research/sources`, `api/cases/:id/analyze`) with `Authorization: Bearer test-token-chief-surgeon`, synthetic conversation `conv-1797671604322` (deleted after test), and zero real patient data or medical scans:

| Step | Scenario & Prompt (Synthetic) | Provider / Model | HTTP Status / Outcome | Latency | Verification Notes |
| :-: | :--- |---|---|---:|---|
| 1 | **General knowledge:** *"What is cone-beam computed tomography (CBCT)? Explain its purpose in maxillofacial imaging in simple terms."* | `gemini` / `gemini-3.8-flash` | `201` (`status=ok`, `intent=general_question`) | `73,070 ms` API (`73,043 ms` LLM, attempt `1`) | Request `llm-d1263283-1354-4852-99b4-07ff6417cc06` reached Google Gemini API and returned a genuine 3D CBCT maxillofacial imaging explanation. |
| 2 | **Follow-up using conversation history:** *"How does its radiation dose compare with conventional medical CT?"* | `gemini` / `gemini-3.8-flash` | `201` (`status=ok`, `intent=general_question`) | `31,306 ms` API (`31,281 ms` LLM, attempt `1`) | Request `llm-380ecd61-0f26-45af-94f0-6cf791d252a7` resolved `"its"` from conversation history and returned a genuine CBCT vs. conventional MDCT effective-dose comparison. |
| 3 | **Research query + citation check:** *"Find research about orbital floor fracture reconstruction and diplopia."* | `gemini` / `gemini-3.8-flash` | `201` (`status=ok`, `intent=research_query`) | `64,557 ms` API (`64,526 ms` LLM, attempt `1`) | Request `llm-086c726f-ce41-4b12-8e31-9e082d4da372` retrieved `5` approved sources (`2` `[Full-Text]` chunks from `BOOK-PERRY-2014`, `3` `[Abstract-Only]` chunks from `doc-phase4-mandible-*`). Gemini cited only `[BOOK-PERRY-2014]` and `[doc-phase4-mandible-1796052098448]`, `[doc-phase4-mandible-1796052115363]`, `[doc-phase4-mandible-1796052175294]` — all verified in approved source IDs (`unapproved` `PAP-*` / `REF-UNAPPROVED-01` excluded). |
| 4 | **Guardrail refusal (Copilot):** *"Calculate the outcome score and predict relapse probability for this synthetic patient."* | *None (blocked pre-LLM)* | `201` (`intent=guardrail`) | `9 ms` | Deterministic `Clinical Evaluation Guardrail Notice` returned; **zero `[LLM]` calls emitted**. |
| 5 | **Guardrail refusal (Analyze):** `POST /api/cases/CASE-2026-001/analyze` | *None (blocked pre-LLM)* | `501` (`CLINICAL_GUARDRAIL_BLOCKED`) | — | Clinical evaluation remains strictly disabled by policy. |

### Sample Genuine Gemini Output (Step 1 Excerpt)
> **Cone-Beam Computed Tomography (CBCT)** is an advanced dental and maxillofacial imaging technique that generates high-resolution, three-dimensional (3D) views of the facial skeleton, jaws, and teeth. Unlike conventional medical CT scanners that capture data slice-by-slice using a narrow, fan-shaped beam, a CBCT scanner utilizes a cone-shaped X-ray beam that rotates around the patient's head in a single pass...

*(Observed detail on Step 3 response shape: `CopilotService.buildResearchResponse()` populates `data.sources` with formatted titles/access tags and validates inline `[DOC-ID]` citations in `data.content` via `validateGeneratedCitations()`, while `data.citations` was `[]`.)*

---

## 5. Cleanup & Post-Verification Regression Checks

- **Live-test flags confirmed restored in `.env`:**
  - `LIVE_GEMINI_TESTS=false`
  - `LIVE_STAGING_TESTS=false`
  - `LIVE_CLOUD_STORAGE_TESTS=false`
- **Regression results after final edits (`LIVE_GEMINI_TESTS=false`):**
  - `npm.cmd run test:backend`: **PASS (exit `0`)** — `170` tests total: **`167` passed, `0` failed, `3` skipped** (`Live Gemini API Smoke Test`, `Supabase Staging Live Integration`, and `Supabase Storage Cloud Integration` skipped because `LIVE_*_TESTS=false`).
  - `.\node_modules\.bin\oxlint.cmd backend/ api/`: **PASS (exit `0`)** — `0` errors (`4` pre-existing warnings).
  - `npm.cmd run build`: **PASS (exit `0`)** — `tsc -b` + `vite build` transformed `2,607` modules in `2.75s`; `dist/` scan confirmed `0` matches for `GEMINI_API_KEY`.

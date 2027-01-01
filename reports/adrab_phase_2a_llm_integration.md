# SADIE / ADRAB — Phase 2A: Genuine LLM Integration Report

**Project Root:** `D:\ML_Projects\adrab\sadie1`  
**Provider:** Google Gemini API (`@google/genai` v3.8.0)  
**Default Model:** `gemini-3.8-flash` (configurable via `GEMINI_MODEL`)  
**Status:** Offline Implementation & Mocked/Regression Verification Complete; Live Gemini Verification Pending `GEMINI_API_KEY`

---

## 1. Provider & Model

- **Provider:** Google Gemini API via the official `@google/genai` Node.js SDK (`3.8.0`).
- **Default Model:** `gemini-3.8-flash` (overridable via `GEMINI_MODEL`).
- **Server-Side Only:** `GeminiLlmProvider` calls `assertServerSide()` and reads `GEMINI_API_KEY` solely from `getServerEnv()`. `getClientSafeEnv()` explicitly blocks `GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `DATABASE_URL` from ever reaching Vite or browser bundles.
- **Explicit Unavailable State:** When `GEMINI_API_KEY` is absent, `GeminiLlmProvider.generate()` throws `LlmProviderUnavailableError` (HTTP `503`, code `LLM_PROVIDER_UNAVAILABLE`). It never silently substitutes a fabricated answer.

---

## 2. Real Inference Request Flow

1. Client calls `POST /api/copilot/conversations/:id/messages` (protected by `requireAuth`).
2. `CopilotService.processMessage()` persists the user message and calls `classifyIntent(cleanText, priorHistory)` deterministically:
   - **`guardrail` (Highest Priority):** Enforced *before* any LLM call. Returns the deterministic ADRAB safety refusal. `POST /api/cases/:id/analyze` continues returning HTTP `501 CLINICAL_GUARDRAIL_BLOCKED`.
   - **`conversational`:** Calls `LlmProvider.generate()` with sanitized conversation history and brief-assistant instructions; returns zero retrieval or dossier bloat.
   - **`general_question`:** Calls `LlmProvider.generate()` with concept-explanation instructions; no case evaluation or fabricated citations.
   - **`research_query`:** First calls `ResearchAiService.executeInquiry()` (`approved_for_ai = 1 AND verification_status = 'approved'`, preserving `EvidenceCategory` and excluding `PAP-001`..`PAP-014` and `REF-UNAPPROVED-01`). If `evidenceFound === false`, returns the deterministic evidence-unavailable message without calling the LLM. When approved evidence is found, passes `documentId`, access level (`[Full-Text]` / `[Abstract-Only]`), and excerpts to `LlmProvider.generate()`, then validates every returned citation ID via `validateGeneratedCitations()`.
   - **`case_review`:** Enforces `CasesService.canViewCase(targetCase, actor)` (throwing `403 ForbiddenError` for unauthorized users) before loading persisted case metadata, files, examinations, PROMs, and radiological observations, then calls `LlmProvider.generate()` to distinguish **Recorded Observations** from **Interpretation** and flag **Missing or Conflicting Information**.

---

## 3. Environment Variables

Added/configured in `backend/config/env.ts` (server-side only):

| Variable | Default | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | `(unset)` | Google Gemini API key (server-side only; never exposed to client) |
| `GEMINI_MODEL` | `gemini-3.8-flash` | Target Gemini model name |
| `GEMINI_TIMEOUT_MS` | `30000` | Per-request timeout in milliseconds |
| `GEMINI_MAX_OUTPUT_TOKENS` | `1024` | Maximum output token limit per generation |
| `GEMINI_MAX_RETRIES` | `2` | Controlled retries on transient 5xx/timeout errors |
| `LIVE_GEMINI_TESTS` | `false` | Enables live Gemini API smoke test when set to `true` |

---

## 4. Architecture Changes

- **New:** [llm-provider.ts](file:///d:/ML_Projects/adrab/sadie1/backend/services/llm-provider.ts) — `LlmProvider` interface, `GeminiLlmProvider`, structured error hierarchy (`503 LLM_PROVIDER_UNAVAILABLE`, `502 LLM_AUTH_ERROR`, `429 LLM_QUOTA_EXCEEDED`, `504 LLM_TIMEOUT`, `502 LLM_UPSTREAM_ERROR`, `502 LLM_CITATION_VALIDATION_FAILED`), input/history sanitization, output sanitization (strips hidden `<thought>`/`<thinking>` blocks), `validateGeneratedCitations()`, timeout + controlled retry logic, and non-sensitive operational logging (`requestId`, `provider`, `model`, `intent`, `status`, `attempt`, `durationMs`).
- **Updated:** [env.ts](file:///d:/ML_Projects/adrab/sadie1/backend/config/env.ts) — added Gemini configuration and `LIVE_GEMINI_TESTS`.
- **Updated:** [research-ai.ts](file:///d:/ML_Projects/adrab/sadie1/backend/types/research-ai.ts) & [research-ai-service.ts](file:///d:/ML_Projects/adrab/sadie1/backend/services/research-ai-service.ts) — included retrieved `excerpts` on `ResearchQueryResult` for grounded LLM synthesis.
- **Updated:** [copilot-service.ts](file:///d:/ML_Projects/adrab/sadie1/backend/services/copilot-service.ts) — integrated `LlmProvider` across generative intents, enforced `CasesService.canViewCase()` on `case_review` and `createConversation`, and enforced `validateGeneratedCitations()` on `research_query`.
- **Updated:** [frontend-copilot-routing.test.ts](file:///d:/ML_Projects/adrab/sadie1/backend/tests/frontend-copilot-routing.test.ts) — injects an offline mocked test-double `LlmProvider` during Phase 4 routing/persistence tests so the ordinary test suite remains offline-capable.
- **New:** [llm-integration.test.ts](file:///d:/ML_Projects/adrab/sadie1/backend/tests/llm-integration.test.ts) — Phase 2A unit, mocked integration, and optional live smoke tests.

---

## 5. Security Controls

- `GEMINI_API_KEY` is never exposed to Vite, browser code, API responses, or logs.
- Operational logs emit only `requestId`, `provider`, `model`, `intent`, `status`, `attempt`, and `durationMs` — never prompts, patient data, clinical records, or credentials.
- Clinical guardrails execute before LLM generation; `POST /api/cases/:id/analyze` remains HTTP `501`.
- Raw DICOM scans and identifiable real patient data are not transmitted to Gemini.
- `CasesService.canViewCase()` enforces case-context isolation on `case_review`.

---

## 6. Tests & Results

### Offline & Mocked Verification
- `npx tsx --test backend/tests/llm-integration.test.ts`: **12 passed, 0 failed, 1 skipped** (`Live Gemini API Smoke Test` skipped because `LIVE_GEMINI_TESTS` is disabled by default and `GEMINI_API_KEY` is not configured).
  - Real `@google/genai` SDK initialization: **Passed**
  - Missing API key -> `503 LLM_PROVIDER_UNAVAILABLE` (both provider-level and `CopilotService` end-to-end): **Passed**
  - `[Mocked]` Invalid API credentials -> `502 LLM_AUTH_ERROR` without secret leak: **Passed**
  - `[Mocked]` Provider timeout -> controlled retry + `504 LLM_TIMEOUT`: **Passed**
  - `[Mocked]` Quota exhaustion -> `429 LLM_QUOTA_EXCEEDED`: **Passed**
  - `[Mocked]` General question generation & conversation continuity: **Passed**
  - `[Mocked]` Research answer with valid citations & unapproved exclusion: **Passed**
  - `[Mocked]` Fabricated citation rejection (`[PAP-001]`, `[DOC-FAKE-999]`): **Passed**
  - `[Mocked]` No-evidence response without LLM call: **Passed**
  - `[Mocked]` Case-context isolation (`403 ForbiddenError` for unauthorized resident): **Passed**
  - `[Mocked]` Guardrail refusal before LLM generation: **Passed**
- `npm run lint` (Oxlint): **0 errors** (170 pre-existing warnings).
- `npm run build` (`tsc -b && vite build`): **Passed** (exit code 0).

### Live Gemini Inference Verification
- **Status:** **BLOCKED BY MISSING CREDENTIAL** (`GEMINI_API_KEY` is currently unset in `.env`).
- Once `GEMINI_API_KEY` is configured in `.env`, run:
  ```powershell
  $env:LIVE_GEMINI_TESTS='true'; npx tsx --test backend/tests/llm-integration.test.ts
  ```

---

## 7. Remaining Limitations

- Live end-to-end Gemini inference has not yet been executed in this environment because `GEMINI_API_KEY` is not configured in `.env`.
- SADIE has not been trained or fine-tuned; it uses prompt-level grounding and deterministic post-generation citation validation over `gemini-3.8-flash`.
- Medical imaging segmentation and 3D Slicer integration are deferred to subsequent Phase Two milestones.


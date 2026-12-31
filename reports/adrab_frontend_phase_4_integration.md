# ADRAB — Phase 4: Copilot, Research AI & Intelligent Conversation Routing

**Date:** November 30, 2026  
**Repository:** `d:/ML_Projects/adrab/sadie1`  
**Branch:** `main`  
**Phase:** Phase 4 (Copilot, Research AI & Intelligent Conversation Routing)  
**Status:** Completed & Verified  

---

## 1. Copilot Operations Connected

Replaced all in-memory `conversationsState` mocks in [src/services/api.ts](file:///d:/ML_Projects/adrab/sadie1/src/services/api.ts) and wired [src/pages/Copilot.tsx](file:///d:/ML_Projects/adrab/sadie1/src/pages/Copilot.tsx) and [src/components/copilot/ContextSourcesPanel.tsx](file:///d:/ML_Projects/adrab/sadie1/src/components/copilot/ContextSourcesPanel.tsx) to the persistent backend API:

- `GET /api/copilot/conversations` — `api.getConversations()`
- `GET /api/copilot/conversations/:id` — `api.getConversation(id)`
- `POST /api/copilot/conversations` — `api.createConversation(title, caseId?)`
- `PATCH /api/copilot/conversations/:id` — `api.renameConversation(id, title)`
- `DELETE /api/copilot/conversations/:id` — `api.deleteConversation(id)`
- `POST /api/copilot/conversations/:id/messages` — `api.sendMessage(convoId, text, { caseId? })`

---

## 2. Intent-Routing Behavior Implemented

Implemented a lightweight intent classification and context-resolution stage (`classifyIntent` and `resolveFollowUpTopic`) in [backend/services/copilot-service.ts](file:///d:/ML_Projects/adrab/sadie1/backend/services/copilot-service.ts) with four primary response modes plus clinical safety guardrails:

1. **Conversational (`conversational`):** High-confidence greeting, pleasantry, and acknowledgment detection (`"Hey!"`, `"Thanks!"`, `"How are you?"`). Responds naturally and briefly with **zero** research retrieval calls, **zero** case record queries, and no `thinkingTrace`, `clinicalDossier`, or `sources` cards.
2. **General Questions (`general_question`):** Answers definitional/terminology questions (`"What does CBCT mean?"`, `"Explain mandibular fractures."`) directly without triggering case evaluations.
3. **Research Queries (`research_query`):** Detects explicit research requests (`"Find research about mandibular fractures"`, or follow-ups like `"Find research about it"` resolved via conversation history) and routes them to `ResearchAiService`.
4. **Case Review (`case_review`):** Retrieves persisted case metadata, attached files, clinical examinations, PROMs, and radiological observations strictly for the explicitly selected case, explicitly noting missing/unrecorded items without fabricating operative notes or pathology reports.
5. **Conditional UI Rendering:** Updated [src/components/ui/ClinicalMessageView.tsx](file:///d:/ML_Projects/adrab/sadie1/src/components/ui/ClinicalMessageView.tsx) to remove hardcoded fallback `trace` and `dossier` mocks and render reasoning traces, primary sources, and citations only when present.

---

## 3. Research Retrieval Behavior

- Routes `research_query` messages through [backend/services/research-ai-service.ts](file:///d:/ML_Projects/adrab/sadie1/backend/services/research-ai-service.ts) (`executeInquiry`), querying **only** documents marked `approved_for_ai = true` and `verification_status = 'approved'`.
- Preserves `[Full-Text]` vs `[Abstract-Only]` access-level distinction in citations.
- Unapproved/pending documents remain strictly inaccessible.
- When no approved evidence matches, explicitly states that evidence is unavailable without inventing citations.

---

## 4. Conversation Persistence

- Conversations and user/assistant messages persist in the backend database (`copilot_conversations` and `copilot_messages`).
- Creating, renaming, deleting, switching threads, and refreshing the browser preserve full conversation history and context.

---

## 5. Clinical Safety Verification

- Prohibited requests (clinical outcome scoring, healing grades, relapse forecasting, automated CT/CBCT interpretation, treatment recommendations) are blocked by the `guardrail` intent mode without generating synthetic scores or predictions.
- `POST /api/cases/:id/analyze` continues to enforce `HTTP 501 CLINICAL_GUARDRAIL_BLOCKED`.

---

## 6. Tests & Verification Results

- **Phase 4 Copilot & Intent Routing Suite** ([backend/tests/frontend-copilot-routing.test.ts](file:///d:/ML_Projects/adrab/sadie1/backend/tests/frontend-copilot-routing.test.ts)): **6 passed, 0 failed** (covering all 14 Phase 4 test requirements, including the multi-turn sequence `"Hey!"` $\rightarrow$ `"What is CBCT?"` $\rightarrow$ `"Find research about it."` $\rightarrow$ `"Now summarize this case."`).
- **Full Backend Test Suite** (`npm run test:backend`): **145 passed, 0 failed, 1 skipped** (live Supabase cloud storage test skipped due to unconfigured live credentials).
- **Python Clinical Suite** (`python -m pytest tests/`): **107 passed, 0 failed**.
- **Lint** (`npx oxlint backend/ api/ src/`): **0 errors** (167 pre-existing warnings).
- **Production Build** (`npm run build` — `tsc -b && vite build`): **Passed** (exit code 0).

---

## 7. Remaining External Blockers

- **P0 Authentication Provider (Scheduled for Phase 5):** Production login UI, OAuth callback, and token refresh remain pending Phase 5; offline development/testing uses deterministic test role tokens.
- **Live Cloud Credentials:** Live Supabase Storage integration tests remain `[BLOCKED BY CONFIGURATION]` until live Supabase credentials are configured.


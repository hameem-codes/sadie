# ADRAB / SADIE — Project Recovery Investigation Report

**Investigation timestamp:** 2026-12-18 11:47–11:51 (+05:30)  
**Target workspace:** `C:\adrab\sadie1`  
**Scope constraint:** Read-only investigation; no source files, branches, tags, or repository state were modified or rewritten, and no missing source code was recreated.

---

## 1. Current Repository and Commit

- **Local repository path:** `C:\adrab\sadie1`
- **Remote `origin`:** `https://github.com/sadiyasyed28/sadie1.git` (fetch and push)
- **Active local branch:** `main` (tracking `origin/main`)
- **Current `HEAD` commit:** `b9255b044d4c28cce284e55658022d93718b17cb` (`b9255b0`) — *"Clarify surgeon review questions for overlapping rubric thresholds"* (2026-11-24 17:32:01 +0530, author: `sadiee`)
- **Working tree status:** Clean at start of investigation (`## main...origin/main`)
- **Total reachable commits across all fetched refs:** 65
- **Tags / Stashes / Unreachable objects:** None (`git tag -l` empty, `git stash list` empty, `git fsck --full --unreachable --no-reflogs` returned no unreachable commits or objects)
- **Reflog (`git reflog --all`):** Only the initial clone on `2026-12-16` pointing `HEAD`, `refs/heads/main`, and `refs/remotes/origin/HEAD` to `b9255b0`.

---

## 2. All Available Branches and Tags

### Local Branches (`C:\adrab\sadie1`)
- `* main` → `b9255b0` (`origin/main`)

### Remote Branches on `origin` (`https://github.com/sadiyasyed28/sadie1.git`)
| Branch | Tip Commit | Summary |
|---|---|---|
| `origin/main` (`HEAD`) | `b9255b044d4c28cce284e55658022d93718b17cb` | Clarify surgeon review questions for overlapping rubric thresholds |
| `origin/feature/backend-foundation` | `14e54c6a7c7eca40f50a7adf0febd65fc8a327cc` | Add secure sign-in page |
| `origin/feature/backend-foundation-and-safe-copilot` | `9589f60cf3f9bf7bb1f2404ae676a2959bc3e162` | Clarify that prototype state is in-memory and not persistent |
| `origin/feature/backend-integration-foundation` | `6decc649af01105d42b36c0ac6cb5871164ff449` | Document source PDF availability limitations for surgeon handoff |
| `origin/feature/immediate-postop-assessment-capture` | `892c2882ba7510daa81985f5eb3ac323257d2fd7` | Add surgeon-facing research paper reference list |

### Remote PR Refs (`git ls-remote origin`) & GitHub API Check
- **Open PR #2** (`feature/backend-foundation` → `main`): head `14e54c6a7c7eca40f50a7adf0febd65fc8a327cc` (`refs/pull/2/head`, merge ref `1b4edacfe0d7e8852f8fc9e67a509c6559e56a01`)
- **Open PR #1** (`feature/backend-foundation-and-safe-copilot` → `main`): head `9589f60cf3f9bf7bb1f2404ae676a2959bc3e162` (`refs/pull/1/head`, merge ref `043dd602afb9f5795208a3e72c4910d926a24b74`)
- **GitHub Tags / Releases / Forks on `origin`:** 0 tags, 0 releases, 0 forks (`pushed_at: 2026-11-24T13:34:50Z`).

### Upstream Repository Check (`https://github.com/hameem-codes/sadie.git`)
Discovered configured as `upstream` in the secondary local clone at `C:\Users\sadiy\OneDrive\Documents\GitHub`:
- `main` (`HEAD`): `46d28a0fb4ffde18e2189572f6c9245924f5a724` (older than `origin/main`)
- PR #1 (closed): head `b7d4a585bfedeba3db033cb3c9d6c1d426baa46d`
- PR #2 (open): head `b9255b044d4c28cce284e55658022d93718b17cb` (matches `origin/main`)
- 0 tags, 0 releases; only fork is `sadiyasyed28/sadie1`.

---

## 3. Relevant Commits Discovered

No commits anywhere in `origin`, `upstream`, or local Git objects contain the Phase One backend service layer or Phase 2A Gemini integration files. However, two unmerged feature branches on `origin` contain **partial foundational / audit / auth-scaffolding commits** dated `2026-11-24`:

### A. `origin/feature/backend-foundation` (Open PR #2, branched off `main` at `b9255b0`)
Contains 10 commits adding initial Supabase schema, auth scaffolding, and a health endpoint (6 files changed vs `main`):
- `a02da44` — `Add Supabase schema for secure non-scoring case data` → `supabase/migrations/202611240001_initial_backend.sql`
- `072edc3` — `Document backend setup and integration boundaries` → `backend/README.md`
- `2573fe6` — `Add backend health endpoint` → `api/v1/health.ts`
- `93155d9` — `Harden backend role and access controls`
- `18e2bd1` — `Add append-only audit triggers and private file deletion policy`
- `ec1f40d` — `Handle audit logging safely during cascading case deletion`
- `097238c` — `Use explicit trigger row return for PostgreSQL compatibility`
- `5a63bb8` — `Add Supabase authentication REST service` → `src/services/auth.ts`
- `76bbcb5` — `Add authenticated session context` → `src/components/auth/AuthProvider.tsx`
- `14e54c6` — `Add secure sign-in page` → `src/pages/Login.tsx`

### B. `origin/feature/backend-foundation-and-safe-copilot` (Open PR #1, branched off `46d28a0`)
Contains 11 commits removing simulated clinical Copilot behavior and documenting the backend plan:
- `3ef4277` — `Disable mock clinical scoring and route Copilot through backend contract`
- `9d20867` — `Remove simulated clinical Copilot behaviour and clarify non-clinical status`
- `9bc6e0e` — `Remove fabricated patient dossier content from context panel`
- `ce929aa` — `Render plain assistant answers without synthetic dossiers or reasoning traces`
- `3132194` — `Add fail-closed Copilot API route until authentication and model setup are complete` → `api/copilot.js` (returns HTTP 503 stub)
- `3f2bf7f` — `Document backend audit and non-clinical implementation plan` → `reports/BACKEND_AUDIT_AND_IMPLEMENTATION_PLAN.md`
- `a38f1f2` — `Document backend environment variables without secrets` → `.env.example` (lists placeholder variable names including `GEMINI_API_KEY=` and `GEMINI_MODEL=`)
- `43a3ffc`, `be7e925`, `319bd58`, `9589f60` — Frontend cleanup / in-memory prototype clarifications

### C. Target Files Searched Across All Commits and Git Objects
All 65 commits and `git rev-list --all --objects` were searched for the target files:
- `backend/services/copilot-service.ts` — **Not found**
- `backend/services/llm-provider.ts` — **Not found**
- `backend/services/research-ai-service.ts` — **Not found**
- `backend/tests/llm-integration.test.ts` — **Not found**
- `backend/config/env.ts` — **Not found**
- `reports/adrab_phase_2a_llm_integration.md` — **Not found**
- `reports/adrab_phase_one_final_acceptance.md` — **Not found**

---

## 4. Can the Phase One Backend Be Recovered?

- **Full Phase One backend:** **No — not from this machine or GitHub.** The verified Phase One backend services, tests, and `reports/adrab_phase_one_final_acceptance.md` are not in `origin`, `upstream`, or any local folder on `C:`.
- **Partial foundational artifacts recoverable from Git:** **Yes (partial only).** `origin/feature/backend-foundation` (`14e54c6`) preserves:
  - `supabase/migrations/202611240001_initial_backend.sql`
  - `api/v1/health.ts`
  - `backend/README.md`
  - `src/services/auth.ts`, `src/components/auth/AuthProvider.tsx`, `src/pages/Login.tsx`
  - And `origin/feature/backend-foundation-and-safe-copilot` (`9589f60`) preserves `api/copilot.js` (HTTP 503 fail-closed stub), `reports/BACKEND_AUDIT_AND_IMPLEMENTATION_PLAN.md`, and `.env.example` variable names.

---

## 5. Can Phase 2A (Gemini Integration) Be Recovered?

- **No — cannot be recovered from `C:\` or GitHub.**
- Neither `backend/services/llm-provider.ts`, `backend/services/copilot-service.ts`, `backend/services/research-ai-service.ts`, `backend/config/env.ts`, `backend/tests/llm-integration.test.ts`, nor `reports/adrab_phase_2a_llm_integration.md` exists in any local branch, remote branch, PR, tag, reflog, stash, unreachable Git object, or local directory on `C:`.
- Only `.env.example` on `origin/feature/backend-foundation-and-safe-copilot` mentions the placeholder keys `GEMINI_API_KEY=` and `GEMINI_MODEL=`, with no implementation behind them.

---

## 6. Local Backups Discovered

Searched `C:\adrab`, `C:\Users\sadiy\Documents`, `C:\Users\sadiy\Downloads`, `C:\Users\sadiy\OneDrive` (including `Desktop`, `Documents`, `Attachments`, `Microsoft Copilot Chat Files`), `C:\Users\sadiy\.gemini\antigravity`, and `C:\Users\sadiy\Documents\Codex`.

1. **Drive / Original Machine Absence:**
   - Only `C:\` is mounted on this system (`Get-PSDrive -PSProvider FileSystem` shows `C:\` only; no `D:\` drive exists).
   - User profile folders in `C:\Users\sadiy` were created on `2026-12-16`, indicating the Phase One / Phase 2A work referenced at `D:\ML_Projects\adrab\sadie1` was performed on another drive or previous machine/OS installation that is not present locally.
2. **Other Local Clone Found:**
   - `C:\Users\sadiy\OneDrive\Documents\GitHub` (cloned `2026-12-16`) is a duplicate clone of `https://github.com/sadiyasyed28/sadie1.git` with `upstream` set to `https://github.com/hameem-codes/sadie.git`.
   - It is on the exact same `main` commit (`b9255b0`), has the exact same remote branches, empty stashes, empty tags, no unreachable objects, and no `backend/services/` or Phase 2A files.
3. **Project ZIP Archives / Exports / Backups:**
   - **None found** in Desktop, Documents, Downloads, OneDrive, `C:\adrab`, or Antigravity/Codex workspace folders.

---

## 7. Exact Recommended Recovery Method

Because the missing Phase One backend and Phase 2A Gemini integration were never pushed to `sadiyasyed28/sadie1` or `hameem-codes/sadie` and do not exist on `C:\`:

1. **Locate the original `D:\ML_Projects\adrab\sadie1` storage medium or previous machine:**
   - Check the physical `D:` drive, external hard drive/SSD, old laptop/PC, or cloud drive (Google Drive / un-synced OneDrive account / Recycle Bin on the original machine) where `D:\ML_Projects\adrab\sadie1` lived.
   - If found, inspect `git status`, `git branch -a`, `git log -n 20 --oneline`, and `git stash list` inside `D:\ML_Projects\adrab\sadie1`, and push all local branches/commits to a new recovery branch on `origin` (without force-pushing `main`).
2. **Check external AI / IDE / CI histories on the original machine (if the drive itself is inaccessible):**
   - Check any previous Antigravity / Cursor / Codex / GitHub account or branch under another GitHub username or private repository if the work was pushed to a separate private repo not visible under `sadiyasyed28`.
3. **Recover available partial backend foundation from `origin` (only if the original `D:\ML_Projects\adrab\sadie1` cannot be retrieved):**
   - Create a local integration branch from `main` (`b9255b0`) and review/cherry-pick or merge the partial Supabase/auth/health scaffolding from `origin/feature/backend-foundation` (`14e54c6`) and the fail-closed Copilot / audit documentation from `origin/feature/backend-foundation-and-safe-copilot` (`9589f60`). Note carefully that `origin/feature/backend-foundation-and-safe-copilot` is based on an older commit (`46d28a0`) and deletes newer rubric/evidence files relative to `main`, so it must not be merged blindly without resolving that divergence.

---

## 8. Missing Components That Cannot Be Recovered from `C:\` or GitHub

The following components do not exist anywhere in `C:\adrab\sadie1`, `C:\Users\sadiy\OneDrive\Documents\GitHub`, `sadiyasyed28/sadie1`, `hameem-codes/sadie`, or searched local folders on `C:\`:

1. `backend/config/env.ts`
2. `backend/services/copilot-service.ts`
3. `backend/services/llm-provider.ts`
4. `backend/services/research-ai-service.ts`
5. `backend/tests/llm-integration.test.ts` (and any `test:backend` npm script / backend test suite)
6. `reports/adrab_phase_one_final_acceptance.md`
7. `reports/adrab_phase_2a_llm_integration.md`
8. Any Phase One backend Express/Node API server routes, research-approval/citation verification services, and case authorization middleware beyond the partial `api/v1/health.ts`, `api/copilot.js` 503 stub, and Supabase SQL migration (`supabase/migrations/202611240001_initial_backend.sql`).
9. The local `.env` file previously located at `D:\ML_Projects\adrab\sadie1\.env`.

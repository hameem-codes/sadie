# ADRAB / SADIE — Local Development Environment Setup & Regression Report

**Date:** 2026-12-18  
**Project:** `C:\adrab\sadie1`  
**Branch:** `recovery/phase1-phase2a-integration` (branched from `main` at `b9255b0`)  
**Status:** Local backend API (`http://localhost:3000`) and Vite frontend (`http://localhost:5173`) are running and verified; all offline/mocked backend, LLM, lint, build, and Python regression suites pass (`LIVE_*_TESTS` remain `false`).

---

## 1. Branch & Environment Preflight

- **Git branch confirmed:** `recovery/phase1-phase2a-integration` (`87` `git status --porcelain` entries preserved intact prior to setup; `89` entries after runtime SQLite WAL files `data/adrab_cases.sqlite-shm` and `data/adrab_cases.sqlite-wal` were created by local `/api/cases` execution).
- **`.env` verification (keys only, zero secret values printed):**
  - `.env` exists at `C:\adrab\sadie1\.env`.
  - **Populated local/offline configuration keys:** `VITE_APP_TITLE`, `APP_VERSION`, `NODE_ENV`, `PORT`, `VITE_API_BASE_URL`, `DB_DRIVER`, `SUPABASE_STORAGE_BUCKET`, `STORAGE_PROVIDER`, `STORAGE_PLAN_TIER`, `GEMINI_MODEL`, `GEMINI_TIMEOUT_MS`, `GEMINI_MAX_OUTPUT_TOKENS`, `GEMINI_MAX_RETRIES`.
  - **Live-service test flags verified `false`:** `LIVE_GEMINI_TESTS=false`, `LIVE_STAGING_TESTS=false`, `LIVE_CLOUD_STORAGE_TESTS=false`.
  - **Empty (unconfigured) credential keys:** `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_TUS_ENDPOINT`, `STORAGE_SIGNING_SECRET`, `GEMINI_API_KEY`, and `TEST_LIVE_*`.

---

## 2. Runtime & Dependency Installation

### Node.js & npm
- **Issue encountered:** `node` and `npm` were not installed on the system initially (`node NOT FOUND`). `package-lock.json` (`lockfileVersion: 3`) requires Node `>=20.19.0 || >=22.13.0 || >=23.5.0`, and `backend/db/cases-db.ts` imports built-in `node:sqlite` (`DatabaseSync`).
- **Fix applied:** Installed `OpenJS.NodeJS.LTS` (`v26.15.1`, includes `npm 11.21.3`) via `winget install --id OpenJS.NodeJS.LTS --exact --silent`. Verified `node -v` (`v26.15.1`) and `import('node:sqlite')` (`DatabaseSync` available).
- **PowerShell script policy note:** Windows PowerShell blocks `npm.ps1` under the default execution policy (`PSSecurityException`). Invoking `npm.cmd` (and `.cmd` shims in `node_modules\.bin\`) executes cleanly without modifying system execution policy.
- **`npm.cmd ci` result:** Installed `315` packages (`audited 316 packages in 26s`, exit code `0`). Note: `npm` emitted `allowScripts` informational warnings for `esbuild@0.27.0`, `protobufjs@7.6.6`, and `esbuild@0.28.2`, and verified binaries (`tsx v4.23.15`, `vite/8.3.4`, `oxlint 1.87.0`) all executed cleanly.

### Python Virtual Environment
- **System Python:** `Python 3.15.3` (`C:\Users\sadiy\AppData\Local\Microsoft\WindowsApps\python.exe`).
- **Commands executed:**
  ```powershell
  python -m venv .venv
  .\.venv\Scripts\python.exe -m pip install --upgrade pip
  .\.venv\Scripts\python.exe -m pip install -r requirements.txt
  ```
- **Result:** `.venv/` created (already ignored by `.gitignore`) and `requirements.txt` packages installed (`pymupdf-1.28.2`, `pefile-2024.8.26`, `pytest-9.2.0`, plus dependencies `colorama-0.4.6`, `iniconfig-2.3.1`, `packaging-26.4`, `pluggy-1.7.0`, `pygments-2.21.0`).

---

## 3. Local Servers & Proxy Verification

Both servers were started in the background (daemons) and verified live:

1. **Backend API (`npm.cmd run dev:api` → `tsx backend/dev-server.ts`):**
   - Listening on `http://localhost:3000` (`Persistence Driver: sqlite`, PID `16112` on `0.0.0.0:3000`).
2. **Vite Frontend (`npm.cmd run dev` → `vite`):**
   - `VITE v8.3.4 ready in 1391 ms` on `http://localhost:5173/` (PID `620` on `[::1]:5173`).
3. **Endpoint & Proxy Verification:**
   - `GET http://localhost:3000/api/health` → **HTTP `200`** (`status: "unconfigured"`, `environment: "development"`, `database.configured: false`, all clinical guardrails `disabled_by_policy`).
   - `GET http://localhost:5173/` → **HTTP `200`** (`ContentLen: 957`).
   - `GET http://localhost:5173/api/health` (Vite proxy) → **HTTP `200`** (identical backend JSON envelope).
   - `GET http://localhost:5173/api/research/health` (Vite proxy, unauthenticated) → **HTTP `401 UNAUTHORIZED`** (`Missing or malformed Authorization header`), confirming auth middleware enforcement through the proxy.
   - `GET http://localhost:5173/api/cases` (Vite proxy with `Authorization: Bearer test-token-chief-surgeon`) → **HTTP `200`** (`342,170` bytes returned from local SQLite persistence).

---

## 4. Regression & Verification Results

| Check | Command | Result | Details |
|---|---|---|---|
| **Backend Test Suite (Offline + Mocked)** | `npm.cmd run test:backend` (`tsx --test backend/tests/*.test.ts`) | **PASS (exit 0)** | `170` tests total: **`167` passed, `0` failed, `3` skipped** (live tests skipped because `LIVE_GEMINI_TESTS=false`, `LIVE_STAGING_TESTS=false`, `LIVE_CLOUD_STORAGE_TESTS=false`). |
| **Gemini LLM Integration Tests** | `.\node_modules\.bin\tsx.cmd --test backend/tests/llm-integration.test.ts` | **PASS (exit 0)** | `13` tests total: **`12` passed** (SDK init, missing-key 503, mocked auth/timeout/quota, mocked Copilot routing/citations/isolation/guardrails), **`0` failed**, **`1` skipped** (`Live Gemini API Smoke Test` skipped because `LIVE_GEMINI_TESTS=false`). |
| **Frontend Lint** | `npm.cmd run lint` (`oxlint`) | **PASS (exit 0)** | `0` errors (`170` pre-existing warnings across `130` files). |
| **Backend & API Lint** | `.\node_modules\.bin\oxlint.cmd backend/ api/` | **PASS (exit 0)** | `0` errors (`4` pre-existing unused-import warnings across `72` files). |
| **TypeScript & Vite Build** | `npm.cmd run build` (`tsc -b && vite build`) | **PASS (exit 0)** | `tsc -b` clean; Vite transformed `2,608` modules and produced `dist/` bundle in `2.93s`. |
| **Python Clinical & Delphi Tests** | `.\.venv\Scripts\python.exe -m pytest tests/` | **PASS (exit 0)** | **`107` passed** in `1.02s` across all 11 test files (`test_delphi_round_1_survey.py`, `test_surgical_complexity_evaluator.py`, Phase 04–07 tests). |

---

## 5. Summary & Next Notes

- No application redesign, clinical logic edits, guardrail changes, database migrations, production connections, or Git commits/pushes were performed.
- Both `npm.cmd run dev:api` (`http://localhost:3000`) and `npm.cmd run dev` (`http://localhost:5173`) remain running locally in SQLite offline mode.
- Note: Running `/api/cases` against local SQLite created `data/adrab_cases.sqlite` (ignored by `.gitignore`) plus WAL auxiliary files `data/adrab_cases.sqlite-shm` and `data/adrab_cases.sqlite-wal` (currently untracked in `git status`).

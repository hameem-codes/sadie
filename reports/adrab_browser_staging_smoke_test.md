# ADRAB — Browser-Level Staging Smoke Test Report

**Date:** December 7, 2026  
**Target Environment:** React Vite UI (`http://localhost:5173`) → `createDevApiServer()` (`http://localhost:3000`, `DB_DRIVER=postgres`, `STORAGE_PROVIDER=supabase`) → `sadie-staging1` (`uwbxalyhjroizaenjzcn`)  
**Browser Engine:** Real headless Google Chrome via Playwright (`chromium.launch({ channel: 'chrome', headless: true })`)  

---

## 1. Prior E2E Coverage vs. Browser Coverage

- **Prior E2E Demo ([adrab_staging_e2e_demo.md](file:///d:/ML_Projects/adrab/sadie1/reports/adrab_staging_e2e_demo.md)):** Exercised HTTP APIs directly via Node `fetch` (API-only; no browser).
- **This Browser Smoke Test:** Exercised all 10 user-facing UI flows in a real Chrome browser against `sadie-staging1` with `0` uncaught `pageerror` exceptions.

---

## 2. Browser UI Verification Results (`10/10` Passed)

| Step | Actual UI Interaction & Assertion | Result |
| :---: | :--- | :---: |
| **1** | Navigated to `/cases` → redirected to `/login` → filled `#email-input` & `#password-input` (`staging-surgeon@example.com`) → clicked `Authenticate Session` → redirected to `/cases` | **PASS** |
| **2** | Navigated to `/dashboard` → verified clinician dashboard rendered with `Chief Surgeon` role badge | **PASS** |
| **3** | Navigated to `/cases` → clicked `New Case` → filled `Browser Smoke Synthetic` → clicked `Create & Open Workspace` → redirected to `/cases/00b9a27c-e4ad-48b1-b3cf-62ea4f67cd83` | **PASS** |
| **4** | Verified `CaseWorkspace` rendered `Browser Smoke Synthetic` details | **PASS** |
| **5** | Clicked `Imaging Files` tab → uploaded `synthetic_browser_smoke.png` (67 bytes) via `input[type="file"]` → verified file appeared in UI list | **PASS** |
| **6** | Clicked `Clinical Records` tab → clicked `Record Examination` → filled `Occlusion`, `Post-op Week 1`, `Synthetic browser exam finding` → clicked `Save Examination` → verified persisted in UI | **PASS** |
| **7** | Navigated to `/copilot` → sent `"Hello"` and `"What is CBCT?"` → verified `"Cone-Beam"` response rendered | **PASS** |
| **8** | Reloaded `/copilot` (`page.reload()`) → opened `Threads` drawer → selected `Hello` thread → verified `"What is CBCT?"` persisted | **PASS** |
| **9** | Navigated to `/cases/00b9a27c-e4ad-48b1-b3cf-62ea4f67cd83` → reloaded (`page.reload()`) → verified `Browser Smoke Synthetic`, `Synthetic browser exam finding`, and `synthetic_browser_smoke.png` persisted | **PASS** |
| **10** | Clicked `button[aria-label="Sign Out"]` → redirected to `/login` → navigated to `/cases` → verified protected route redirected back to `/login` | **PASS** |

---

## 3. Defects Found & Resolved During Browser Smoke Test

1. **`VITE_SUPABASE_URL` Typo in Local `.env`:** `VITE_SUPABASE_URL` had a malformed scheme/host (`://uwbxalyhjrhttpsoizaenjzcn.supabase.co`), causing `isSupabaseConfigured` to fall back to offline dev mode. Synced `VITE_SUPABASE_URL` to `SUPABASE_URL` (`https://uwbxalyhjroizaenjzcn.supabase.co`).
2. **PostgreSQL `TIMESTAMPTZ` & `file_type` Mismatch on Small File Upload ([postgres-adapter.ts](file:///d:/ML_Projects/adrab/sadie1/backend/db/postgres-adapter.ts#L371-L401)):**
   - `StorageService.uploadSmallFile()` sets `uploadDate: 'Just now'`, which failed PostgreSQL `TIMESTAMPTZ` (`22007`) in `insertFileRecord()`.
   - `insertFileRecord()` also omitted `file_type` (`NOT NULL` in `001`).
   - Fixed `insertFileRecord()` to normalize non-ISO `uploadDate` to `nowIso` and map `file_type` to the allowed enum (`'other'` fallback).

---

## 4. Cleanup & Environment State Confirmed

- **Database & Storage Cleanup:** `cases = 0`, `case_files = 0`, `file_upload_sessions = 0`, `raw_clinical_examinations = 0`, `copilot_conversations = 0`, `copilot_messages = 0`, `BUCKET_ROOT_OBJECTS = 0`.
- **Preserved State:** `profiles = 1` (`staging-surgeon@example.com`), all `30` `research_documents` (`14` `PAP-*` remain `in_review` and `approved_for_ai = 0`), `adrab_meta.migration_history` (`001`–`007`).
- **Safe Flags:** `LIVE_STAGING_TESTS=false` and `LIVE_CLOUD_STORAGE_TESTS=false` remain set in [.env](file:///d:/ML_Projects/adrab/sadie1/.env).


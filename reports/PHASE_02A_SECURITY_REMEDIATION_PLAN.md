# PHASE 02A — Security Remediation Plan (READ-ONLY Audit)

**Date:** 2026-12-20  
**Repository:** `C:\adrab\sadie1`  
**Branch:** `recovery/phase1-phase2a-integration`  
**Mode:** Strictly read-only security audit and remediation plan. No application code, SQL migrations, Supabase policies, `.env` files, or frontend designs were modified.

---

## 1. Executive Summary

While SADI's Node.js backend enforces JWT verification and service-layer case authorization when accessed through `/api/*`, the underlying PostgreSQL Row-Level Security (RLS) policies, CORS configuration, browser service worker, and service-layer case-ownership checks contain **critical and high-severity gaps** that block production deployment:

1. **Critical RLS Bypass via Direct PostgREST:** Migrations `002`, `003`, and `007` define `USING (TRUE)` / `WITH CHECK (TRUE)` policies for `authenticated` on `cases` (`SELECT`), `case_findings`, `case_measurements`, `case_timeline_events`, `case_files`, `case_audit_logs` (`INSERT`), `raw_clinical_examinations`, `raw_patient_questionnaires`, `raw_radiological_observations`, and `file_upload_sessions`. Because `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are intentionally public in the frontend bundle, any signed-in user can bypass the Node API and read/modify other surgeons' private clinical records and upload tokens directly via Supabase PostgREST.
2. **Wildcard CORS with Credentials:** `backend/middleware/error-handler.ts` sets both `Access-Control-Allow-Origin: *` and `Access-Control-Allow-Credentials: true`, and `backend/dev-server.ts` duplicates `*`.
3. **Service Worker Caching Clinical API & Signed Downloads:** `public/sw.js` caches all same-origin `GET` `200` responses without excluding `/api/*`, storing clinical case records and signed file downloads in browser Cache Storage.
4. **Fragile Case Authorization:** `CasesService.canViewCase()` uses `c.primarySurgeon.toLowerCase().includes(user.name.toLowerCase())` (substring name matching) and `canUpdateCase()` allows any `Attending Surgeon` or `Fellow` to mutate another surgeon's private, unshared case.
5. **Unresolved Direct PostgreSQL Auth (`SQLSTATE 28P01`):** Direct TCP/TLS SCRAM-SHA-256 connection using `.env` `DATABASE_URL` fails with `FATAL: password authentication failed for user "postgres"`. Runtime PostgREST works (`SUPABASE_SERVICE_ROLE_KEY`), but direct PostgreSQL migration execution requires resolving `DATABASE_URL` (or applying migration `008` via Supabase Dashboard / fixed `DATABASE_URL`).

---

## 2. Critical & High-Risk Findings

| Severity | Finding | Location | Impact |
| :-: | :--- | :--- | :--- |
| **CRITICAL** | Permissive `USING (TRUE)` / `WITH CHECK (TRUE)` RLS policies on clinical & file tables | `002`, `003`, `007` SQL migrations | Any authenticated user with the public anon key can read or tamper with another surgeon's private cases, clinical records, upload tokens (`file_upload_sessions`), and audit logs directly via PostgREST. |
| **CRITICAL** | `confirm_file_upload_atomic` (`SECURITY DEFINER`) lacks `SET search_path` and caller/case authorization | `007_storage_and_atomic_transactions.sql` | If called via PostgREST RPC by an authenticated user, `SECURITY DEFINER` executes with owner privileges without verifying `auth.uid()` or case access. |
| **HIGH** | Wildcard `Access-Control-Allow-Origin: *` combined with `Access-Control-Allow-Credentials: true` | `backend/middleware/error-handler.ts`, `backend/dev-server.ts` | Invalid CORS combination per Fetch spec and overly permissive cross-origin access to API endpoints. |
| **HIGH** | Service worker caches same-origin `GET /api/*` responses (including clinical records & signed file downloads) | `public/sw.js` | Sensitive clinical JSON and patient file payloads persist in browser Cache Storage across sessions/users. |
| **HIGH** | Direct PostgreSQL authentication failure (`SQLSTATE 28P01`) on `DATABASE_URL` | `.env` / PostgreSQL pooler `5432` | Blocks automated PostgreSQL migration execution (`008`) and `psql` administration (does not block runtime PostgREST). |
| **HIGH** | `profiles_update_self_or_admin` allows self-update without column/role protection | `002_rls_security_policies.sql` | A user updating their own `profiles` row directly via PostgREST could modify their `role` or `active` column unless guarded. |
| **MEDIUM** | Substring name matching in `CasesService.canViewCase()` & blanket Attending/Fellow edit in `canUpdateCase()` | `backend/services/cases-service.ts` | Partial display-name collision grants unauthorized read access; unshared private cases can be modified by unrelated Fellows/Attendings. |
| **MEDIUM** | `raw_rad_verify_authorized` checks role only, not case access; `case_audit_logs` `ON DELETE CASCADE` | `003_raw_clinical_records.sql`, `001_initial_schema.sql` | Radiologist/Attending can update observations across unshared private cases via PostgREST; hard case deletion cascades and erases audit trail. |

---

## 3. Complete RLS Policy Inventory (`002`, `003`, `004`, `005`, `007`)

| Table | Current Policies | Current Access | Intended Access Model | Recommended Replacement Policy |
|---|---|---|---|---|
| `public.profiles` | `profiles_select_authenticated` (`SELECT`: `active = TRUE`); `profiles_update_self_or_admin` (`UPDATE`: `id = auth.uid() OR is_data_admin()`) | Any authenticated user sees active profiles; user can update **any column** on own row (including `role`!). | Active staff can read directory profiles; users may update non-privileged profile fields only (`name`, `department`, `avatar_url`), while `role`/`status`/`active` changes require `is_data_admin()` or `Chief Surgeon`. | Keep `SELECT`; tighten self-`UPDATE` with a `BEFORE UPDATE` trigger or column check blocking non-admin `role`/`active`/`status` changes. |
| `public.cases` | `cases_select_clinical_staff` (`SELECT`: **`USING (TRUE)`**); `cases_insert_surgical_staff` (`INSERT`: `is_surgical_staff() OR is_data_admin()`); `cases_update_authorized_staff` (`UPDATE`: `owner_id = auth.uid() OR is_surgical_staff() OR is_data_admin()`); `cases_delete_leadership_only` (`DELETE`: `is_data_admin() OR Chief Surgeon`) | **Any** authenticated user reads **all** cases; **any** surgical staff updates **any** private case. | `SELECT`: `is_data_admin() OR Chief Surgeon OR owner_id = auth.uid() OR primary_surgeon_id = auth.uid() OR is_shared = TRUE OR explicit case_members row`. `INSERT`: surgical staff/admin with `owner_id = auth.uid()`. `UPDATE`: owner, primary surgeon (`primary_surgeon_id`), explicit `case_members` with `editor`/`lead`, `Chief Surgeon`, or `Data Administrator`. `DELETE`: `owner_id = auth.uid()` or `Chief Surgeon` / `Data Administrator`. | Replace `cases_select_clinical_staff` and `cases_update_authorized_staff` using `public.can_access_case(id)` and `public.can_edit_case(id)`. |
| `public.case_findings` | `select`/`insert`/`update`: **`USING (TRUE)` / `WITH CHECK (TRUE)`**; `delete`: `is_surgical_staff() OR is_data_admin()` | Any authenticated user reads/inserts/updates findings on **any** case. | Scoped strictly to parent `case_id` access (`can_access_case(case_id)` for `SELECT`; `can_edit_case(case_id)` for `INSERT`/`UPDATE`; owner/leadership for `DELETE`). | Drop all 4 permissive policies; replace with parent `case_id` policies via `can_access_case` / `can_edit_case`. |
| `public.case_measurements` | `select`/`insert`/`update`: **`USING (TRUE)` / `WITH CHECK (TRUE)`**; `delete`: `is_surgical_staff() OR is_data_admin()` | Any authenticated user reads/inserts/updates measurements on **any** case. | Scoped strictly to parent `case_id` access. | Drop and replace with `can_access_case(case_id)` (`SELECT`) and `can_edit_case(case_id)` (`INSERT`/`UPDATE`/`DELETE`). |
| `public.case_timeline_events` | `select`/`insert`/`update`: **`USING (TRUE)` / `WITH CHECK (TRUE)`**; `delete`: `is_surgical_staff() OR is_data_admin()` | Any authenticated user reads/inserts/updates timeline events on **any** case. | Scoped to parent `case_id` access + `author_id = auth.uid()` on insert. | Drop and replace with `can_access_case(case_id)` (`SELECT`) and `can_edit_case(case_id)` (`INSERT`/`UPDATE`/`DELETE`). |
| `public.case_files` | `select`/`insert`: **`USING (TRUE)` / `WITH CHECK (TRUE)`**; `delete`: `is_surgical_staff() OR is_data_admin()` | Any authenticated user reads file metadata/paths or inserts file records on **any** case. | Scoped to parent `case_id` (`can_access_case(case_id)` for `SELECT`; `can_edit_case(case_id)` + `uploader_id = auth.uid()` for `INSERT`; uploader on own or `can_edit_case` leadership for `DELETE`). | Drop and replace with case-scoped policies (`can_access_case` / `can_edit_case`). |
| `public.case_audit_logs` | `audit_logs_select_leadership` (`Chief/Attending/Data Admin`); `audit_logs_insert_append_only` (**`WITH CHECK (TRUE)`**) | Any authenticated user can forge arbitrary `case_audit_logs` rows for any `case_id`/`user_id`. | Append-only; `SELECT` leadership/admin (or case owner/admin); `INSERT` must bind `user_id = auth.uid()` AND `can_access_case(case_id)` (or occur via `SECURITY DEFINER` RPC/service role). | Replace `audit_logs_insert_append_only` with `WITH CHECK (user_id = auth.uid() AND public.can_access_case(case_id))`. |
| `public.raw_clinical_examinations` | `raw_exams_select` (**`USING (TRUE)`**); `raw_exams_insert` (**`WITH CHECK (TRUE)`**) | Any authenticated user reads/inserts exams for **any** case or impersonates another `examiner_id`. | Scoped to `can_access_case(case_id)` on `SELECT`; `can_edit_case(case_id)` AND `examiner_id = auth.uid()` on `INSERT`. | Drop and replace both policies with case-scoped + actor-attributed checks. |
| `public.raw_patient_questionnaires` | `raw_quest_select` (**`USING (TRUE)`**); `raw_quest_insert` (**`WITH CHECK (TRUE)`**) | Any authenticated user reads/inserts PROMs for **any** case or impersonates `recorded_by`. | Scoped to `can_access_case(case_id)` on `SELECT`; `can_edit_case(case_id)` AND `recorded_by = auth.uid()` on `INSERT`. | Drop and replace both policies with case-scoped + actor-attributed checks. |
| `public.raw_radiological_observations` | `raw_rad_select` (**`USING (TRUE)`**); `raw_rad_insert` (**`WITH CHECK (TRUE)`**); `raw_rad_verify_authorized` (`UPDATE`: role check only, **no case check**) | Any authenticated user reads/inserts observations on **any** case; Radiologist/Attending can verify observations on private cases without case access. | `SELECT`: `can_access_case(case_id)`. `INSERT`: `can_edit_case(case_id) AND recorded_by = auth.uid()`. `UPDATE`: role in `('Radiologist', 'Chief Surgeon', 'Attending Surgeon')` **AND** `can_access_case(case_id)`. | Drop and replace all 3 policies to enforce both case access and role/actor attribution. |
| `public.file_upload_sessions` | `upload_sessions_authenticated_select` (**`USING (TRUE)`**); `..._insert` (**`WITH CHECK (TRUE)`**); `..._update` (**`USING (TRUE) WITH CHECK (TRUE)`**) | **Any** authenticated user can read `upload_token` & `signed_upload_url`, create sessions, or hijack/abort another surgeon's pending upload session. | Restricted to uploader (`uploader_id = auth.uid()`) or leadership/admin on accessible cases (`can_edit_case(case_id)`). | Drop all 3 permissive policies; require `(uploader_id = auth.uid() AND public.can_edit_case(case_id)) OR public.is_data_admin()`. |
| `public.knowledge_documents`, `rubric_criteria`, `rubric_versions` | `select_all` (`USING (TRUE)`); `admin_manage` (`is_data_admin()`) | All authenticated users read reference docs/rubrics; only Data Admin writes. | Reference documentation catalog for clinical staff. | **Keep unchanged** (intentional shared read-only reference catalog). |
| `public.copilot_conversations`, `copilot_messages` | `owner_id = auth.uid()` | Private per-user conversations. | Private to owner (and optional future case check). | **Keep** (`owner_id = auth.uid()` already enforced). |
| `public.research_documents`, `research_document_chunks`, `research_inquiry_logs` | `(approved_for_ai = 1 AND verification_status = 'approved') OR is_data_admin()`; logs `user_id = auth.uid()::text` | Approved research visible; unapproved gated; logs user-isolated. | Governance-gated literature & user-scoped inquiry logs. | **Keep unchanged** (preserve `PAP-001`–`PAP-014` exclusion). |

---

## 4. Recommended Access-Control Model

1. **Identity Authority:** `auth.uid()` mapped to `public.profiles(id)` (requiring `active = TRUE`). Support both `'Data Administrator'` and `'Administrator'` consistently in `is_data_admin()`, and recognize `'Chief Surgeon'` as surgical leadership.
2. **Explicit Case Ownership & Team Membership:**
   - Every case has `owner_id` (creator UUID), optional `primary_surgeon_id` (UUID FK to `profiles`), `is_shared` (boolean for unit-wide read sharing when enabled), and an explicit **`public.case_members`** join table (`case_id`, `user_id`, `role_in_case`: `'viewer' | 'editor' | 'lead'`).
3. **Read Access (`can_access_case(p_case_id UUID)`):** Granted if and only if active user is:
   - `Chief Surgeon` or `Data Administrator` / `Administrator`, **OR**
   - `cases.owner_id = auth.uid()`, **OR**
   - `cases.primary_surgeon_id = auth.uid()`, **OR**
   - `EXISTS` a `public.case_members` row for `(p_case_id, auth.uid())`, **OR**
   - `cases.is_shared = TRUE` (non-deleted cases shared with unit clinical staff).
4. **Write / Edit Access (`can_edit_case(p_case_id UUID)`):** Granted if and only if active user is:
   - `Chief Surgeon` or `Data Administrator` / `Administrator`, **OR**
   - `cases.owner_id = auth.uid()`, **OR**
   - `cases.primary_surgeon_id = auth.uid()`, **OR**
   - `EXISTS` a `public.case_members` row for `(p_case_id, auth.uid())` with `access_level IN ('editor', 'lead')`.
   - *(Note: `is_shared = TRUE` grants read visibility, **not** blanket mutation rights to unrelated clinicians.)*
5. **Upload Sessions & Files:** Only `uploader_id = auth.uid()` (within an editable case) or `Data Administrator` / `Chief Surgeon` may read/update `file_upload_sessions`; `confirm_file_upload_atomic` must bind `SET search_path = public` and verify `(auth.uid() IS NULL OR (auth.uid() = p_actor_id AND public.can_edit_case(v_session.case_id)) OR public.is_data_admin())` (so `service_role` calls with `auth.uid() IS NULL` continue working while direct user RPC calls are strictly gated).

---

## 5. Proposed Additive Migration `008` (Blueprint Only — NOT Created or Executed)

To preserve existing migrations `001`–`007` verbatim, all PostgreSQL hardening should go into an **additive** `backend/db/migrations/008_rls_case_isolation_hardening.sql` (draft SQL below for review):

```sql
-- Proposed 008_rls_case_isolation_hardening.sql (NOT YET CREATED OR EXECUTED)

-- 1. Add primary_surgeon_id to cases & explicit case_members join table
ALTER TABLE public.cases
  ADD COLUMN IF NOT EXISTS primary_surgeon_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.case_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  access_level TEXT NOT NULL DEFAULT 'viewer' CHECK (access_level IN ('viewer', 'editor', 'lead')),
  added_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  UNIQUE (case_id, user_id)
);
ALTER TABLE public.case_members ENABLE ROW LEVEL SECURITY;

-- 2. Harden admin/access helper functions (SECURITY DEFINER, locked search_path)
CREATE OR REPLACE FUNCTION public.is_data_admin()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role IN ('Data Administrator', 'Administrator') AND active = TRUE
  );
$$;

CREATE OR REPLACE FUNCTION public.is_chief_surgeon()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'Chief Surgeon' AND active = TRUE
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_case(p_case_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.cases c
    WHERE c.id = p_case_id
      AND COALESCE(c.is_deleted, FALSE) = FALSE
      AND (
        public.is_data_admin()
        OR public.is_chief_surgeon()
        OR c.owner_id = auth.uid()
        OR c.primary_surgeon_id = auth.uid()
        OR c.is_shared = TRUE
        OR EXISTS (
          SELECT 1 FROM public.case_members m
          WHERE m.case_id = c.id AND m.user_id = auth.uid()
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_edit_case(p_case_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.cases c
    WHERE c.id = p_case_id
      AND COALESCE(c.is_deleted, FALSE) = FALSE
      AND (
        public.is_data_admin()
        OR public.is_chief_surgeon()
        OR c.owner_id = auth.uid()
        OR c.primary_surgeon_id = auth.uid()
        OR EXISTS (
          SELECT 1 FROM public.case_members m
          WHERE m.case_id = c.id AND m.user_id = auth.uid() AND m.access_level IN ('editor', 'lead')
        )
      )
  );
$$;

-- 3. Prevent non-admin self-escalation on public.profiles
CREATE OR REPLACE FUNCTION public.prevent_profile_privilege_escalation()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_data_admin() THEN
    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.active IS DISTINCT FROM OLD.active
       OR NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'Only Data Administrators may modify profile role, active, or status.' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_prevent_escalation ON public.profiles;
CREATE TRIGGER trg_profiles_prevent_escalation
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.prevent_profile_privilege_escalation();

-- 4. Drop permissive policies & recreate case-scoped policies on:
--    cases, case_members, case_findings, case_measurements, case_timeline_events,
--    case_files, case_audit_logs, raw_clinical_examinations,
--    raw_patient_questionnaires, raw_radiological_observations, file_upload_sessions
--    (plus update confirm_file_upload_atomic with SET search_path = public and actor/case guard).
```

---

## 6. CORS Security Remediation Plan

- **Current Defect:**
  - `backend/middleware/error-handler.ts` lines 110–111 set `Access-Control-Allow-Credentials: true` alongside `Access-Control-Allow-Origin: *` and return `200` on `OPTIONS`.
  - `backend/dev-server.ts` lines 46–48 unconditionally set `Access-Control-Allow-Origin: *` before delegating to `withApiHandler()`.
- **Remediation Plan:**
  1. Add `CORS_ALLOWED_ORIGINS` (comma-separated list) to `backend/config/env.ts`:
     - **Development/Test default:** `http://localhost:5173`, `http://127.0.0.1:5173`, `http://localhost:3000`, `http://127.0.0.1:3000`.
     - **Staging/Production:** Require explicit configured origin(s) (e.g., staging/production Vercel URLs; auto-include `https://${process.env.VERCEL_URL}` only if explicitly enabled/configured, never `*`).
  2. Update `setCorsAndSecurityHeaders(res, req)` in `backend/middleware/error-handler.ts`:
     - Read `req.headers.origin`.
     - Always set `Vary: Origin`.
     - Only emit `Access-Control-Allow-Origin: <origin>` and `Access-Control-Allow-Credentials: true` when `origin` is present and matches the allowlist.
     - Omit `Access-Control-Allow-Origin` for non-allowlisted origins; on `OPTIONS` preflight, return `204` if origin is allowed (or `403` if a disallowed browser origin sends preflight).
     - Add `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Cache-Control: no-store` on `/api/*` responses.
  3. Remove duplicate `Access-Control-Allow-Origin: *` headers in `backend/dev-server.ts` so `withApiHandler` is the single source of truth (handling `OPTIONS` preflight consistently).

---

## 7. Service Worker Remediation Plan (`public/sw.js`)

- **Current Defect:** `public/sw.js` intercepts all same-origin `GET` requests (`if (url.origin === location.origin)`) and caches every `200` response into `sadie-omfs-v1`, including `/api/cases`, `/api/cases/:id/clinical/*`, `/api/copilot/*`, and `/api/cases/:id/files/:fileId/download` (patient files/scans).
- **Remediation Plan:**
  1. Bump `CACHE_NAME` from `'sadie-omfs-v1'` to `'sadie-omfs-v2'` so the `activate` handler purges any previously cached API/clinical responses from `sadie-omfs-v1`.
  2. At the top of the `fetch` listener in `public/sw.js`, **return immediately without `event.respondWith`** whenever:
     - `event.request.method !== 'GET'`
     - `url.origin !== location.origin`
     - `url.pathname.startsWith('/api/')` (never intercept or cache any API call, health check, clinical record, or file download)
     - `event.request.headers.has('Authorization')` or `url.searchParams.has('token')`
     - `url.pathname.startsWith('/storage/')`
  3. Restrict Cache Storage writes strictly to static frontend bundle assets (`/`, `/index.html`, `/assets/*`, `/favicon.svg`, `/icons.svg`, fonts/CSS/JS) so offline static UI shell loading continues working cleanly.

---

## 8. Database Connection Investigation (`DATABASE_URL` `SQLSTATE 28P01`)

- **Observed Architecture:**
  - **Application runtime (`PostgresDatabaseAdapter` & `backend/db/client.ts`):** Uses `@supabase/supabase-js` (PostgREST over HTTPS) authenticated with `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` (admin) or `SUPABASE_ANON_KEY` + user JWT. It **does NOT connect via `DATABASE_URL`** (`DATABASE_URL` is only validated/guarded in `backend/config/env.ts`).
  - **Direct PostgreSQL connection (`DATABASE_URL`):** Used by administrative SQL migration tooling / `psql` / Python `psycopg` when applying SQL files (`001`–`007`, and upcoming `008`) outside the Supabase Dashboard SQL Editor.
- **Observed `DATABASE_URL` Failure:**
  - Parsed `.env` `DATABASE_URL`: `postgresql:` protocol, host `aws-0-ap-south-1.pooler.supabase.com`, port `5432`, user `postgres.uwbxalyhjroizaenjzcn`, database `/postgres`, password length `22` (no secrets printed).
  - Read-only TCP + SSL (`S`) + SCRAM-SHA-256 (`authCode: 10`) handshake succeeded to the pooler and returned **`SQLSTATE 28P01`: `FATAL: password authentication failed for user "postgres"`**.
- **Verification & Resolution Steps (Pending Approval):**
  1. Confirm or reset the database password in Supabase Dashboard (`sadie-staging1` → **Project Settings → Database → Database password**).
  2. Verify the exact pooler vs direct connection string copied from Supabase **Connect** dialog (for session mode pooler on IPv4 networks: `postgresql://postgres.uwbxalyhjroizaenjzcn:<URL_ENCODED_PASSWORD>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres`; URL-encode any reserved characters such as `@`, `#`, `%`, `:`, `/`, `?`, `&`, `+`).
  3. Test read-only `SELECT current_database(), current_user;` before executing migration `008` (or apply `008` safely via the Supabase Dashboard SQL Editor / CLI if direct port `5432` remains password-locked).

---

## 9. Case Authorization Remediation Plan (`backend/services/cases-service.ts`)

- **Current Defects in `CasesService`:**
  1. `canViewCase()` (line 62): `c.primarySurgeon.toLowerCase().includes(user.name.toLowerCase())` allows false positives on substring display-name collisions.
  2. `canUpdateCase()` (line 81): `if (user.role === 'Attending Surgeon' || user.role === 'Fellow') return true;` grants blanket edit access to **all** cases—even private, unshared cases owned by another surgeon.
  3. No `primarySurgeonId` or `case_members` / `sharedWithIds` ID-based membership exists in `CaseItem` / `IDatabaseAdapter`.
- **Remediation Plan:**
  1. Add optional `primarySurgeonId?: string` and `sharedWithIds?: string[]` (or `members?: CaseMember[]`) to `CaseItem` and `cases` persistence (`cases-db.ts` + `postgres-adapter.ts` + migration `008`).
  2. Update `CasesService.canViewCase(c, user)`:
     - Allow `Chief Surgeon` or `Data Administrator` / `Administrator`.
     - Allow `c.ownerId === user.id` or `c.primarySurgeonId === user.id`.
     - Allow explicit membership (`c.sharedWithIds?.includes(user.id)` or `case_members`).
     - Allow `Boolean(c.isShared)` (unit-wide read sharing when explicitly enabled).
     - **Remove** `primarySurgeon.toLowerCase().includes(user.name.toLowerCase())`.
  3. Update `CasesService.canUpdateCase(c, user)`:
     - Allow `Chief Surgeon` or `Data Administrator` / `Administrator`.
     - Allow `c.ownerId === user.id` or `c.primarySurgeonId === user.id`.
     - Allow explicit `editor`/`lead` case members (`c.editableByIds?.includes(user.id)`).
     - **Remove** blanket `Attending Surgeon` / `Fellow` edit access on private unshared cases.
  4. Keep `canDeleteCase(c, user)` restricted to `Chief Surgeon`, `Data Administrator` / `Administrator`, or `c.ownerId === user.id`.
  5. Note `StorageService` and `ClinicalRecordsService` delegate case access checks to `CasesService.getCaseById()` / `canViewCase()` / `canUpdateCase()`, so tightening `CasesService` automatically secures file uploads/downloads and clinical records endpoints too. (Also restrict `recordExamination` / `recordQuestionnaire` / `recordRadiologyObservation` to `canUpdateCase` or explicit clinician assignment rather than read-only viewers.)

---

## 10. Multi-User Security Test Plan (Synthetic Users Only)

Use strictly synthetic accounts (`Surgeon A` = `Attending Surgeon`, `Surgeon B` = `Attending Surgeon`, `Admin` = `Data Administrator`, plus optional `Junior Resident` for non-verifying role checks):

### Layer 1 — Backend API Tests (SQLite & `CasesService` / `StorageService` / `ClinicalRecordsService`)
1. **Case Read Isolation:** `Surgeon B` creates a private case (`isShared: false`). `Surgeon A` calls `GET /api/cases` (absent from list) and `GET /api/cases/:id` (receives `403 ForbiddenError`).
2. **Substring Name Spoof Regression:** `Surgeon B` sets `primarySurgeon: "Dr. Lee"` or `"Dr. Evelyn Vance"`; `Surgeon A` named `"Dr. Lee"` (or `"Lee"`) with a **different `user.id`** still receives `403 ForbiddenError` (proving `includes(user.name)` is gone).
3. **Clinical Records Write Isolation:** `Surgeon A` attempts `POST /api/cases/:bCaseId/clinical/{examinations,questionnaires,radiology}` and `PATCH .../verify` -> all return `403 ForbiddenError`.
4. **File & Upload Session Isolation:** `Surgeon A` attempts `GET /api/cases/:bCaseId/files`, `POST .../upload-url`, `POST .../confirm`, `POST .../files/:fId/sign`, `GET .../download`, `DELETE .../files/:fId` -> all return `403 ForbiddenError`.
5. **CORS & Security Header Assertions:** Browser preflight `OPTIONS` from `http://localhost:5173` returns `204` with exact `Access-Control-Allow-Origin: http://localhost:5173`; preflight/request from `https://evil.example` omits `Access-Control-Allow-Origin` and never returns `*` with `Allow-Credentials: true`.
6. **Service Worker Unit/Static Check:** Verify `public/sw.js` skips `/api/`, `Authorization` headers, and `?token=` URLs, and uses `sadie-omfs-v2`.
7. **Admin & Legitimate Workflows:** `Admin` (`Data Administrator`) and `Surgeon B` (owner) retain access; explicitly shared (`isShared: true` or `case_members`) read workflows and all existing 167 offline tests continue passing.

### Layer 2 — Direct Supabase / PostgREST RLS Verification (Staging, Synthetic Accounts Only)
Using two user-scoped Supabase clients (`getSupabaseUserClient(tokenA)` and `getSupabaseUserClient(tokenB)` with `SUPABASE_ANON_KEY`, **never** `service_role`):
1. `Surgeon B` inserts a synthetic private case (`cases`), exam (`raw_clinical_examinations`), PROM (`raw_patient_questionnaires`), radiology obs (`raw_radiological_observations`), and upload session (`file_upload_sessions`).
2. `Surgeon A` queries PostgREST directly for `cases`, `case_findings`, `case_measurements`, `case_timeline_events`, `case_files`, `raw_*`, and `file_upload_sessions` -> returns `0` rows on `SELECT` and rejects `INSERT`/`UPDATE`/`DELETE` with RLS error (`42501` / empty affected rows).
3. `Surgeon A` attempts `UPDATE public.profiles SET role = 'Data Administrator'` on own profile -> rejected by `trg_profiles_prevent_escalation`.
4. `Surgeon A` attempts `POST /rest/v1/rpc/confirm_file_upload_atomic` for `Surgeon B`'s session -> rejected.
5. `Admin` client and `Surgeon B` (own case) succeed; all synthetic test data is cleaned up afterward.

---

## 11. Files Expected to Change (Upon Approval)

- `backend/db/migrations/008_rls_case_isolation_hardening.sql` *(new additive migration)*
- `backend/middleware/error-handler.ts` *(CORS allowlist & headers)*
- `backend/dev-server.ts` *(remove duplicate `Access-Control-Allow-Origin: *`)*
- `backend/config/env.ts` & `.env.example` *(add `CORS_ALLOWED_ORIGINS`)*
- `public/sw.js` *(bypass `/api/*`, `Authorization`, `?token=`; bump cache `sadie-omfs-v2`)*
- `src/types/index.ts` *(add `primarySurgeonId`, `sharedWithIds` / `editableByIds`)*
- `backend/services/cases-service.ts`, `backend/db/cases-db.ts`, `backend/db/postgres-adapter.ts` *(ID-based case authorization & `case_members` support)*
- `backend/services/clinical-records-service.ts` *(enforce edit permission on clinical record creation)*
- `backend/tests/cases-auth.test.ts`, `backend/tests/error-handler.test.ts`, `backend/tests/migrations.test.ts`, and new `backend/tests/security-isolation.test.ts` (plus staging multi-user RLS verification)

---

## 12. Recommended Implementation Sequence (After Approval)

1. **Resolve `DATABASE_URL` (`28P01`)** in staging environment (by user/admin) so direct SQL verification & migration `008` execution can run safely.
2. **Author & test `008_rls_case_isolation_hardening.sql`** locally (update `migrations.test.ts` to assert all `008` invariants).
3. **Remediate `CasesService` + DB adapters (`cases-db.ts`, `postgres-adapter.ts`)** to remove `primarySurgeon.includes(user.name)` and blanket Attending/Fellow edits.
4. **Remediate CORS (`error-handler.ts`, `dev-server.ts`, `env.ts`) and Service Worker (`public/sw.js`)**.
5. **Apply additive migration `008` to `sadie-staging1`** (non-destructive; preserve all `30` research docs and `1` profile).
6. **Run full offline regression + multi-user API & PostgREST RLS security tests** (`Surgeon A` vs `Surgeon B` vs `Admin`), verify `npm run build` & `lint`, and clean up synthetic test records.

---

## 13. Risks & Rollback Strategy

- **Risk 1 — Existing staging/demo queries rely on `is_shared = FALSE` without `owner_id`:** Some seeded cases in SQLite have `ownerId` unassigned or legacy IDs.
  - *Mitigation:* In `CasesService` and `008`, ensure seeded cases have explicit `owner_id` or `is_shared = TRUE` where intended for demo, while newly created cases always bind `owner_id = user.id`.
- **Risk 2 — CORS allowlist breaks local dev or Vercel preview URLs:**
  - *Mitigation:* Default `CORS_ALLOWED_ORIGINS` in `development`/`test` to `localhost:5173`/`127.0.0.1:5173`/`localhost:3000`, and support comma-separated `CORS_ALLOWED_ORIGINS` for staging/Vercel previews.
- **Risk 3 — `confirm_file_upload_atomic` fails if `service_role` sets `auth.uid() IS NULL`:**
  - *Mitigation:* Explicitly check `IF auth.uid() IS NOT NULL THEN ...` inside `confirm_file_upload_atomic` so trusted backend `service_role` calls work seamlessly while direct PostgREST user RPC calls are gated.
- **Rollback Strategy:**
  - All code edits reside on branch `recovery/phase1-phase2a-integration` and can be reverted cleanly per file via Git.
  - Because `008` is additive (`case_members`, `primary_surgeon_id`, `DROP POLICY IF EXISTS` + `CREATE POLICY`), a paired rollback SQL script restoring `002`/`003`/`007` policies can be kept ready if staging behavior regresses (without dropping any data tables).

---

**Audit complete. No files, policies, migrations, or `.env` entries were modified. Awaiting your approval before implementing Phase 02A.**

# PHASE 02A STEP 02 — Implementation Report (Service Worker & CORS Security)

**Date:** 2026-12-20  
**Repository:** `C:\adrab\sadie1`  
**Branch:** `recovery/phase1-phase2a-integration`  
**Scope:** Task 1 (Service Worker cache isolation) & Task 2 (Strict CORS origin allowlist). Database migrations were not applied, nothing was deployed, frontend UI design was unchanged, and clinical evaluation logic was untouched.

---

## 1. Exact Files Changed & Added

1. [public/sw.js](file:///c:/adrab/sadie1/public/sw.js) — Bumped cache version (`sadie-omfs-v1` → `sadie-omfs-v2`), excluded `/api/`, `Authorization`-bearing requests, signed URLs/tokens, Supabase Storage/cross-origin hosts, `/download` / `/sign` / `/storage/` paths, `Cache-Control: no-store`/`private`, and `Content-Disposition: attachment` responses from Cache Storage while preserving offline static asset caching and purging legacy caches on `activate`.
2. [backend/config/env.ts](file:///c:/adrab/sadie1/backend/config/env.ts) — Added `CORS_ALLOWED_ORIGINS` parsing (`normalizeCorsOrigin`, `resolveCorsAllowedOrigins`, `DEFAULT_DEV_CORS_ORIGINS`), rejecting wildcard `"*"` and malformed URLs, supporting explicit origins in development/staging, and failing closed (`[]`) in production unless `CORS_ALLOWED_ORIGINS` is explicitly set.
3. [.env.example](file:///c:/adrab/sadie1/.env.example) — Documented `CORS_ALLOWED_ORIGINS` (local dev example `http://localhost:5173,http://127.0.0.1:5173`, zero wildcards or production domains).
4. [backend/middleware/error-handler.ts](file:///c:/adrab/sadie1/backend/middleware/error-handler.ts) — Removed wildcard `Access-Control-Allow-Origin: *`, added `evaluateCorsOrigin` and `handleCorsPreflightOrRejection`, always sets `Vary: Origin`, returns exact allowlisted origin with `Access-Control-Allow-Credentials: true` only for approved origins, returns `204` on approved/same-origin `OPTIONS` preflight, returns `403 Forbidden` (without `Access-Control-Allow-Origin` or credentials) on unapproved origins, and sets `Cache-Control: no-store` and `Referrer-Policy: strict-origin-when-cross-origin`.
5. [backend/dev-server.ts](file:///c:/adrab/sadie1/backend/dev-server.ts) — Removed duplicate `Access-Control-Allow-Origin: *` and delegates CORS/preflight directly to `handleCorsPreflightOrRejection`.
6. [backend/tests/service-worker-security.test.ts](file:///c:/adrab/sadie1/backend/tests/service-worker-security.test.ts) *(new)* — Executes `public/sw.js` in an isolated Node `vm` Service Worker harness testing `/api/` bypass, `Authorization` header bypass, signed URL/token query param bypass, Supabase Storage URL bypass, `Cache-Control: no-store` response guard, static asset caching in `sadie-omfs-v2`, and deletion of `sadie-omfs-v1` on `activate`.
7. [backend/tests/error-handler.test.ts](file:///c:/adrab/sadie1/backend/tests/error-handler.test.ts) — Updated CORS header/preflight tests and added negative assertions for unapproved origins, production fail-closed behavior, and wildcard rejection in `validateEnv`.
8. [backend/tests/dev-server.test.ts](file:///c:/adrab/sadie1/backend/tests/dev-server.test.ts) — Verified end-to-end HTTP `OPTIONS` preflight (`204`, `Vary: Origin`, exact origin), unapproved-origin `403` rejection without `Access-Control-Allow-Origin`, and authenticated cross-origin `GET /api/cases` from `http://localhost:5173`.

---

## 2. Security Improvements Implemented

### Task 1 — Service Worker Security (`public/sw.js`)
- **Zero Clinical API Caching:** `shouldBypassCache()` skips `event.respondWith()` for all `/api` and `/api/*` paths, non-`GET` requests, `/storage/*`, `/rest/*`, `/auth/*`, `/functions/*`, `/download`, `/sign`, `/files/*`, and `.supabase.co`/`.supabase.in` hosts.
- **Zero Credentialed or Signed Download Caching:** Skips caching whenever `Authorization` header is present or any sensitive query parameter exists (`token`, `uploadtoken`, `access_token`, `refresh_token`, `id_token`, `sig`, `signature`, `x-signature`, `x-amz-signature`, `x-amz-credential`, `x-amz-security-token`, `x-amz-algorithm`, `x-amz-date`, `expires`, `expires_in`, `download`, `apikey`, `code`).
- **Response-Header Defense in Depth:** `isCacheableStaticResponse()` refuses caching if `status !== 200`, `response.type` is non-basic (when set), `Cache-Control` contains `no-store`/`private`, or `Content-Disposition` contains `attachment`.
- **Legacy Cache Purge & Static Preservation:** `CACHE_NAME` bumped to `sadie-omfs-v2`; `activate` deletes `sadie-omfs-v1` and any prior cache entries while preserving static shell assets (`/`, `/index.html`, `/favicon.svg`, `/icons.svg`, bundled assets).

### Task 2 — Strict CORS Allowlist (`backend/middleware/error-handler.ts`, `backend/dev-server.ts`, `backend/config/env.ts`)
- **Wildcard Eliminated:** Removed `Access-Control-Allow-Origin: *` across both middleware and the local Node HTTP server; `validateEnv()` flags any explicit `"*"` in `CORS_ALLOWED_ORIGINS` as a configuration error.
- **Environment-Aware Allowlist (`CORS_ALLOWED_ORIGINS`):**
  - `development` / `test`: accepts comma-separated normalized origins in `CORS_ALLOWED_ORIGINS` when configured, or defaults to `http://localhost:5173`, `http://127.0.0.1:5173`, `http://localhost:3000`, `http://127.0.0.1:3000`.
  - `production`: accepts **only** explicitly configured normalized HTTP/HTTPS origins in `CORS_ALLOWED_ORIGINS` (fails closed `[]` with a startup warning if unset).
- **Safe Origin Handling & Preflight:**
  - Always sets `Vary: Origin`.
  - Sets `Access-Control-Allow-Origin: <normalized-origin>` and `Access-Control-Allow-Credentials: true` only when a request includes an approved `Origin`.
  - Rejects unapproved or malformed cross-origin requests (both `OPTIONS` and standard HTTP methods) with HTTP `403 Forbidden` JSON and omits `Access-Control-Allow-Origin` and `Access-Control-Allow-Credentials`.
  - Same-origin / server-to-server requests without an `Origin` header continue executing normally (`204` on `OPTIONS`) without emitting wildcard CORS headers.

---

## 3. Test Results (Observed After Final Edit)

| Command | Scope | Result | Notes |
| --- | --- | --- | --- |
| `.\node_modules\.bin\tsx.cmd --test backend/tests/service-worker-security.test.ts backend/tests/error-handler.test.ts backend/tests/dev-server.test.ts backend/tests/env.test.ts` | Targeted Service Worker, CORS middleware, dev-server HTTP CORS, and env validation | **19 passed, 0 failed, 0 skipped** | Verifies all SW bypass/cleanup & CORS allowlist/preflight requirements. |
| `npm.cmd run test:backend` | Full offline backend suite (`backend/tests/*.test.ts`) | **175 passed, 0 failed, 4 skipped** | 179 tests total; 4 skipped suites are live external-service suites gated by `.env` (`LIVE_GEMINI_TESTS`, `LIVE_RLS_TESTS`, `LIVE_STAGING_TESTS`, `LIVE_CLOUD_STORAGE_TESTS`). |
| `.\node_modules\.bin\oxlint.cmd backend/ api/` | Static lint across 74 backend/API files | **0 errors, 4 warnings** | Pre-existing `no-unused-vars` imports in `frontend-auth.test.ts` and `frontend-case-management.test.ts`. |
| `npm.cmd run lint` | Repo-wide lint (`oxlint` across 132 files) | **0 errors, 170 warnings** | Pre-existing warnings in frontend `src/` components and older test imports. |
| `npm.cmd run build` (`tsc -b && vite build`) | TypeScript build & Vite production bundle | **Passed (0 errors, built in 2.93s)** | Confirms clean compilation without modifying frontend design. |

---

## 4. Remaining Limitations & Next Steps

1. **Deployment Environment Configuration Required Before Enabling Production Origins:** Production environments on Vercel must set `CORS_ALLOWED_ORIGINS` explicitly to the verified production/staging frontend origin(s) (no wildcard `"*"`), otherwise cross-origin browser API calls will fail closed with `403`.
2. **Real-Browser Service Worker Verification:** `service-worker-security.test.ts` verifies `public/sw.js` accurately inside a mocked `node:vm` Service Worker container (`caches`, `fetch`, `Headers`, `location`). End-to-end verification in a live Chrome DevTools Service Worker session against a running HTTPS/localhost preview can be executed when browser smoke testing resumes.
3. **Phase 02A Remaining Items:** Applying Migration `008` to `sadie-staging1` and resolving `DATABASE_URL` (`SQLSTATE 28P01`) remain pending from Step 01.

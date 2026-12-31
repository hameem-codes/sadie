# ADRAB — Production Readiness & Vercel Preflight Report

**Date:** December 1, 2026  
**Repository:** `d:\ML_Projects\adrab\sadie1` (`main`)  
**Verdict:** **NOT READY FOR PRODUCTION DEPLOYMENT** (Blocked by unconfigured live Supabase staging/prod environment and PostgreSQL schema alignment)

---

## 1. Vercel Configuration Audit

Inspected [vercel.json](file:///d:/ML_Projects/adrab/sadie1/vercel.json):
- **SPA Routing:** Rewrites `/((?!api/).*)` to `/index.html`, preserving `/api/*` serverless function routes under `api/`.
- **Asset Caching:** Sets `Cache-Control: public, max-age=31536000, immutable` on `/assets/(.*)`.
- **Clean URLs:** Enabled (`"cleanUrls": true`).
- **Build Command:** `npm run build` (`tsc -b && vite build`), producing `dist/`.

### Vercel Security Recommendations
- Ensure `NODE_ENV=production` is set in Vercel Production Environment Variables so [auth.ts](file:///d:/ML_Projects/adrab/sadie1/backend/middleware/auth.ts) rejects `test-token-*`, [db/index.ts](file:///d:/ML_Projects/adrab/sadie1/backend/db/index.ts) refuses SQLite fallback, and [storage-service.ts](file:///d:/ML_Projects/adrab/sadie1/backend/services/storage-service.ts) refuses local disk fallback.
- Never prefix `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `STORAGE_SIGNING_SECRET`, or `GEMINI_API_KEY` with `VITE_`.
- Restrict Vercel Preview Deployments from pointing to production `SUPABASE_URL` / `DATABASE_URL` (use the dedicated staging project for Preview).

---

## 2. Required Vercel Environment Variables

### Client-Exposed (`VITE_*`)
- `VITE_APP_TITLE=SADIE`
- `VITE_API_BASE_URL=/api`
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

### Server-Only (Encrypted Secrets — NO `VITE_` prefix)
- `NODE_ENV=production`
- `DB_DRIVER=postgres`
- `STORAGE_PROVIDER=supabase`
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `DATABASE_URL`
- `SUPABASE_STORAGE_BUCKET=case-files`
- `STORAGE_SIGNING_SECRET`
- `STORAGE_PLAN_TIER` (`free` | `pro` | `team` | `enterprise`)
- `GEMINI_API_KEY` (optional, non-clinical research synthesis only)

---

## 3. Security Configuration & Clinical Safety Status

- **Client Bundle Isolation:** Verified via [frontend-auth.test.ts](file:///d:/ML_Projects/adrab/sadie1/backend/tests/frontend-auth.test.ts) that `src/` contains zero references to `SUPABASE_SERVICE_ROLE_KEY` or `DATABASE_URL`.
- **Production Auth Hardening:** `test-token-*` Bearer tokens are explicitly rejected with `401 Unauthorized` when `NODE_ENV=production`.
- **Clinical Guardrails:** `POST /api/cases/:id/analyze` remains blocked with `HTTP 501 CLINICAL_GUARDRAIL_BLOCKED`. Automated scoring, healing predictions, and diagnostic conclusions remain disabled.

---

## 4. Remaining Deployment Blockers

1. **Database Schema Reconciliation Required Before Migration:** As detailed in [adrab_supabase_staging_setup.md](file:///d:/ML_Projects/adrab/sadie1/reports/adrab_supabase_staging_setup.md#L21-L50), migrations `001`–`007` have `UUID` vs `TEXT` ID mismatches, shadowed `CREATE TABLE IF NOT EXISTS` definitions (`001` vs `004`/`006`), missing `cases.notes`/`is_archived` columns, `case_audit_logs.timestamp` vs `created_at` mismatch in `007`, and `profiles` vs `users` table divergence with [postgres-adapter.ts](file:///d:/ML_Projects/adrab/sadie1/backend/db/postgres-adapter.ts). These must be reconciled before running migrations on staging or production.
2. **Live Staging Integration Blocked by Configuration:** Neither [staging-live-integration.test.ts](file:///d:/ML_Projects/adrab/sadie1/backend/tests/staging-live-integration.test.ts) (10 staging checks) nor [storage-cloud-integration.test.ts](file:///d:/ML_Projects/adrab/sadie1/backend/tests/storage-cloud-integration.test.ts) could execute against live cloud infrastructure because staging Supabase credentials are not configured locally.
3. **Research Corpus & Reference Data Not Yet Seeded in PostgreSQL:** Approved research documents and reference rubrics exist in local seed files and SQLite tests, but have not been seeded into a live PostgreSQL instance.
4. **Vercel Project Environment Not Provisioned:** Production and Preview environment variables and Supabase Auth redirect URLs have not been configured in Vercel.


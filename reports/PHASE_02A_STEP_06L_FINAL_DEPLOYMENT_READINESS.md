# SADIE / ADRAB — Phase 02A Step 06L: Final Staging Deployment Readiness Assessment (Migration 008)

- **Date (UTC):** `2026-12-26T17:39:42Z`
- **Repository:** `C:\adrab\sadie1` (`recovery/phase1-phase2a-integration`)
- **Target Project:** `sadie-staging1` (project ref: `uwbxalyhjroizaenjzcn`, `aws-0-ap-south-1.pooler.supabase.com:5432`, PostgreSQL `17.12`)
- **Migration Under Review:** [008_rls_security_hardening.sql](file:///c:/adrab/sadie1/backend/db/migrations/008_rls_security_hardening.sql)
- **Overall Deployment Readiness Result:** **`READY FOR EXPLICIT APPROVAL`**

> [!IMPORTANT]
> Migration `008` and its rollback script have **NOT** been executed against staging or production. Staging and production remain untouched, and no clinical scoring or rubric behavior was altered.

---

## 1. Evidence Reports Reviewed

All Step 06 artifacts from initial preparation through independent restore verification were reviewed and cross-checked:

1. [PHASE_02A_STEP_06_DEPLOYMENT_REPORT.md](file:///c:/adrab/sadie1/reports/PHASE_02A_STEP_06_DEPLOYMENT_REPORT.md) — Stage A pre-deployment checks & Stage B authorization gate.
2. [PHASE_02A_STEP_06B_BACKUP_ROLLBACK_REVIEW.md](file:///c:/adrab/sadie1/reports/PHASE_02A_STEP_06B_BACKUP_ROLLBACK_REVIEW.md) — Initial audit identifying missing backup, missing concrete rollback SQL, and runner hardening gaps.
3. [PHASE_02A_STEP_06C_IMPLEMENTATION_REPORT.md](file:///c:/adrab/sadie1/reports/PHASE_02A_STEP_06C_IMPLEMENTATION_REPORT.md) — Implementation of `008_rls_security_hardening_rollback.sql` and hardened `apply-migration-008.ts`.
4. [PHASE_02A_STEP_06D_POLICY_RECONCILIATION.md](file:///c:/adrab/sadie1/reports/PHASE_02A_STEP_06D_POLICY_RECONCILIATION.md) — Full reconciliation resolving Step 06B/06C count discrepancy (`37` `008` policies, `33` replaced pre-`008` policies, `47` total pre-`008` policies).
5. [PHASE_02A_STEP_06E_BACKUP_REPORT.md](file:///c:/adrab/sadie1/reports/PHASE_02A_STEP_06E_BACKUP_REPORT.md) — Earlier backup readiness gap analysis (subsequently resolved by `postgres:17` Docker + `prod-ca-2021.crt`).
6. [PHASE_02A_STEP_06F_TLS_REPORT.md](file:///c:/adrab/sadie1/reports/PHASE_02A_STEP_06F_TLS_REPORT.md) — Shared strict TLS CA configuration ([postgres-tls.ts](file:///c:/adrab/sadie1/backend/config/postgres-tls.ts)) and elimination of `rejectUnauthorized: false`.
7. [PHASE_02A_STEP_06I_BACKUP_PROCEDURE.md](file:///c:/adrab/sadie1/reports/PHASE_02A_STEP_06I_BACKUP_PROCEDURE.md) — Strict `verify-full` Docker `pg_dump` & isolated local `pg_restore` procedure.
8. [PHASE_02A_STEP_06J_BACKUP_EXECUTION_REPORT.md](file:///c:/adrab/sadie1/reports/PHASE_02A_STEP_06J_BACKUP_EXECUTION_REPORT.md) — Execution of full logical staging backup (`sadie_staging_pre008_20261226_173410Z.dump`) and `.gitignore` protection.
9. [PHASE_02A_STEP_06K_RESTORE_VERIFICATION_REPORT.md](file:///c:/adrab/sadie1/reports/PHASE_02A_STEP_06K_RESTORE_VERIFICATION_REPORT.md) — Isolated offline `postgres:17` restore verification (`RESTORE VERIFIED WITH DOCUMENTED LIMITATIONS`).

---

## 2. Ten-Point Verification Matrix

| # | Verification Area | Verified State & Live Evidence | Status |
| :-: | --- | --- | --- |
| 1 | **Backup Integrity & Restore Evidence** | Logical backup `reports/backups/sadie_staging_pre008_20261226_173410Z.dump` (`122,782` bytes, PostgreSQL `17.12` custom `gzip:6` archive) verified untouched with SHA-256 `1dfd9887854db0663468cbe8624226e95cc46ce473f3e808412534c7ae17155e`; ignored in `.gitignore` (`git check-ignore -v` confirmed). `pg_restore --list` exited `0` (`232` non-comment TOC entries). Offline `postgres:17` (`--network none`) restore verification in Step 06K succeeded with `exit 0` across `pre-data`, `data`, and `post-data` under `--exit-on-error` with documented Supabase stub prerequisites. | **VERIFIED** |
| 2 | **Exact Migration `008` Checksum** | Live SHA-256 of [008_rls_security_hardening.sql](file:///c:/adrab/sadie1/backend/db/migrations/008_rls_security_hardening.sql) (`26,703` bytes): `043425e3e540fbd5a157f8d536ca60a47bef44e909f4506d90efa19e262c7230`. Matches `EXPECTED_MIGRATION_008_SHA256` in [apply-migration-008.ts](file:///c:/adrab/sadie1/backend/scripts/apply-migration-008.ts) and dry-run output (`MODE: DRY-RUN VERIFIED`). | **VERIFIED** |
| 3 | **Strict TLS Configuration** | `PGSSLROOTCERT=C:\adrab\certificates\prod-ca-2021.crt` (`1` certificate, `CN=Supabase Root 2021 CA`) validated via [postgres-tls.ts](file:///c:/adrab/sadie1/backend/config/postgres-tls.ts) (`rejectUnauthorized: true`, `checkServerIdentity` active, zero insecure `rejectUnauthorized: false` fallbacks). Re-run of `npm.cmd run db:check` returned `Status: CONNECTED`, `TLS Handshake: OK (strict CA verified; source=PGSSLROOTCERT, certs=1)`, `Latency: 251ms`. | **VERIFIED** |
| 4 | **Project Reference & Target Database** | Both `DATABASE_URL` (`postgres.uwbxalyhjroizaenjzcn` @ `aws-0-ap-south-1.pooler.supabase.com:5432`, Supavisor session mode, DB `postgres`) and `SUPABASE_URL` resolve to `uwbxalyhjroizaenjzcn` (`Project Ref Match: true`, `sadie-staging1`). Runner aborts prior to network I/O on any mismatch. | **VERIFIED** |
| 5 | **Migration & Rollback Policy Inventories** | Pre-`008` staging snapshot & migrations `002`–`007`: `47` policies (`33` replaced by `008` + `14` untouched). Migration `008` `CREATE POLICY`: `37` = Rollback `DROP POLICY`: `37`. Pre-`008` replaced: `33` = Rollback `CREATE POLICY`: `33` (exact normalized SQL, command, and `{authenticated}` role parity asserted by `migration-runner-and-rollback.test.ts`). | **VERIFIED** |
| 6 | **Rollback Data-Preservation Behavior** | [008_rls_security_hardening_rollback.sql](file:///c:/adrab/sadie1/backend/db/rollback/008_rls_security_hardening_rollback.sql) runs transactionally (`BEGIN; ... COMMIT;`), contains zero `DROP TABLE`, `DROP COLUMN`, or `TRUNCATE` statements (preserving `public.case_members` and `cases.primary_surgeon_id`), drops `trg_profiles_prevent_escalation` + `5` new `008` functions, restores `4` original pre-`008` functions + `proacl` grants, and deletes only `'008'` from `adrab_meta.migration_history`. | **VERIFIED** |
| 7 | **Runner Transaction & Advisory Lock Behavior** | [apply-migration-008.ts](file:///c:/adrab/sadie1/backend/scripts/apply-migration-008.ts) enforces pre-connect project-ref & pinned SHA-256 verification, PostgreSQL session advisory lock `847291008` (`pg_try_advisory_lock`), duplicate `'008'` check, prerequisite `001`–`007` check (`cnt = 7`), explicit `BEGIN; ... COMMIT;` + automatic `ROLLBACK;` on SQL failure, `10s`/`30s` timeouts, and socket `close`/`end` failure rejection. | **VERIFIED** |
| 8 | **Latest Automated Test Results** | Freshly re-executed after all Step 06 changes:<br>- `npm.cmd run test:backend`: **`186` passed, `0` failed, `4` skipped** (`190` total; skipped suites are live-gated: `LIVE_GEMINI_TESTS`, `LIVE_RLS_TESTS`, `LIVE_STAGING_TESTS`, `LIVE_CLOUD_STORAGE_TESTS`).<br>- `tsx backend/scripts/apply-migration-008.ts` (dry-run): **Exit `0` (`DRY-RUN VERIFIED`)**.<br>- `npm.cmd run lint` (`oxlint`): **Exit `0`** (`0` errors, `170` pre-existing warnings across `138` files).<br>- `npm.cmd run build` (`tsc -b && vite build`): **Exit `0`** (`2,607` modules built in `2.81s`). | **VERIFIED** |
| 9 | **Current Staging Migration History** | Live read-only query on `sadie-staging1` confirmed `adrab_meta.migration_history` contains exactly `001`–`007` (applied `2026-12-03 07:26:14+00`–`07:26:15+00`, matching SHA-256 checksums); Migration `008` is **not** applied. | **VERIFIED** |
| 10 | **No Unexpected Staging Changes Since Backup** | Live read-only counts queried at `2026-12-26T17:39Z` (after Step 06J backup at `17:34:10Z` and Step 06K local restore) exactly match backup & snapshot counts: `public_tables=19`, `rls_policies=47`, `functions=4`, `triggers=0`, `profiles=1`, `cases=0`, `case_files=0`, `case_audit_logs=0`, `research_documents=30`, `pap_in_review=14`, `research_document_chunks=35`. | **VERIFIED** |

---

## 3. Remaining Blockers & Pre-Execution Gates

### Pre-Deployment Blockers
- **None (Technical Prerequisites Satisfied).** The missing backup, unverified restore path, rollback SQL gaps, runner hardening defects, and strict TLS CA configuration identified in Steps `06B`–`06E` have all been resolved and verified.

### Explicit Human & Operational Gates Remaining
1. **Explicit User Deployment Approval Required:** Execution requires explicit authorization before running:
   ```powershell
   $env:PGSSLROOTCERT = "C:\adrab\certificates\prod-ca-2021.crt"
   .\node_modules\.bin\tsx.cmd backend/scripts/apply-migration-008.ts --execute-staging-008
   ```
2. **Post-Deployment Blocker for Stage C Live Verification (`LIVE_RLS_TESTS`):** Live multi-user PostgREST RLS verification (`backend/tests/rls-security.test.ts` live block) remains blocked until (a) Migration `008` is applied to `sadie-staging1` and (b) `LIVE_RLS_TESTS=true` with synthetic `Surgeon A`, `Surgeon B`, and `Administrator` staging test accounts is configured for live verification.
3. **External Dashboard / Storage Scope Notes (Non-Blocking for Staging Pre-008):**
   - `SUPABASE_ACCESS_TOKEN` is not configured locally, so Supabase Dashboard physical PITR snapshot metadata was not queried via Management API; rollback protection relies on the verified full logical archive `reports/backups/sadie_staging_pre008_20261226_173410Z.dump` (`122,782` bytes) and transactional [008_rls_security_hardening_rollback.sql](file:///c:/adrab/sadie1/backend/db/rollback/008_rls_security_hardening_rollback.sql).
   - Binary objects in the private Supabase Storage `case-files` bucket reside outside PostgreSQL `pg_dump` (`public.case_files` count is currently `0` on staging).

---

## 4. Final Readiness Determination

- **Result:** **`READY FOR EXPLICIT APPROVAL`**
- **Scope:** Authorized for **staging (`sadie-staging1` / `uwbxalyhjroizaenjzcn`) only** once the user grants explicit approval to execute `apply-migration-008.ts --execute-staging-008`.

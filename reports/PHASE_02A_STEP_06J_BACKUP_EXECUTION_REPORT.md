# SADIE / ADRAB — Phase 02A Step 06J: Staging Logical Backup Execution Report

- **Date (UTC):** `2026-12-26T17:34:19Z`
- **Repository:** `C:\adrab\sadie1` (`recovery/phase1-phase2a-integration`)
- **Procedure Followed:** [PHASE_02A_STEP_06I_BACKUP_PROCEDURE.md](file:///c:/adrab/sadie1/reports/PHASE_02A_STEP_06I_BACKUP_PROCEDURE.md)
- **Target Database:** Supabase `sadie-staging1` (`uwbxalyhjroizaenjzcn`, `aws-0-ap-south-1.pooler.supabase.com:5432`, PostgreSQL `17.12`)
- **Execution Verdict:** **BACKUP SUCCEEDED & ARCHIVE READABILITY VERIFIED** (Independent restore verification onto a local PostgreSQL 17 instance remains **PENDING**).

---

## 1. Git-Ignore Artifact Protection (`.gitignore`)

Updated [`.gitignore`](file:///c:/adrab/sadie1/.gitignore) (lines `75`–`83`) to ignore raw backup archives, checksum sidecars, and backup execution manifests while continuing to track Markdown reports, SQL migrations/rollbacks, and the existing pre-`008` JSON snapshot:

- Added patterns: `*.dump`, `*.dump.sha256`, `reports/backups/*.dump`, `reports/backups/*.sha256`, `reports/backups/*.meta.json`, `reports/backups/*.sql`, `reports/backups/*.tar`, `reports/backups/*.gz`.
- Verified with `git check-ignore -v` on the actual created artifacts:
  - `.gitignore:78:reports/backups/*.dump` matched `reports/backups/sadie_staging_pre008_20261226_173410Z.dump`
  - `.gitignore:79:reports/backups/*.sha256` matched `reports/backups/sadie_staging_pre008_20261226_173410Z.dump.sha256`
  - `.gitignore:80:reports/backups/*.meta.json` matched `reports/backups/sadie_staging_pre008_20261226_173410Z.meta.json`
- Verified `git check-ignore -v` returned no match (unignored, exit `1`) for `reports/PHASE_02A_STEP_06I_BACKUP_PROCEDURE.md`, `reports/backups/staging_pre_008_snapshot.json`, and `backend/db/migrations/008_rls_security_hardening.sql`.
- Verified `git status --short --untracked-files=all reports/backups/` lists only `?? reports/backups/staging_pre_008_snapshot.json`; the `.dump`, `.sha256`, and `.meta.json` artifacts do not appear as committable files.

---

## 2. Preflight & TLS Verification

| Check | Result | Observed Evidence |
| --- | --- | --- |
| Client tooling (`postgres:17` Docker image) | **PASS** | `pg_dump (PostgreSQL) 17.12 (Debian 17.12-1.pgdg13+1)`, `pg_restore (PostgreSQL) 17.12`, `psql (PostgreSQL) 17.12` |
| Disk space (`C:`) | **PASS** | `821.89 GB` free |
| CA certificate file | **PASS** | `C:\adrab\certificates\prod-ca-2021.crt` verified (`certCount=1`, `CN=Supabase Root 2021 CA`) |
| Offline URL & project ref check | **PASS** | `aws-0-ap-south-1.pooler.supabase.com:5432`, user `postgres.uwbxalyhjroizaenjzcn`, `projectRefMatches: true` |
| Live TLS verification (`npm.cmd run db:check`) | **PASS** | `Status: CONNECTED`, `TLS Handshake: OK (strict CA verified; source=PGSSLROOTCERT, certs=1)`, `Auth Mechanism: SCRAM-SHA-256`, latency `256ms` |
| Docker `pg_dump` TLS mode | **`verify-full`** | Container configured with `PGSSLMODE=verify-full` and `PGSSLROOTCERT=/certs/prod-ca-2021.crt` (mounted `:ro`) |
| Credential hygiene | **PASS** | Transient `--env-file` in `$env:TEMP` written directly in memory without stdout output, scrubbed with zeros and removed in `finally` (`0` remaining `sadie_pgdump_*.env` files) |

---

## 3. Backup Execution, Checksum & `pg_restore --list` Results

| Field | Value |
| --- | --- |
| **Backup Filename** | `reports/backups/sadie_staging_pre008_20261226_173410Z.dump` |
| **Backup Size** | `122,782` bytes (`~119.9 KB`, custom archive with `gzip:6` compression) |
| **SHA-256 Checksum File** | `reports/backups/sadie_staging_pre008_20261226_173410Z.dump.sha256` (`108` bytes) |
| **SHA-256 Digest** | `1dfd9887854db0663468cbe8624226e95cc46ce473f3e808412534c7ae17155e` (re-verified `match=True`) |
| **Metadata Sidecar** | `reports/backups/sadie_staging_pre008_20261226_173410Z.meta.json` (`1,101` bytes, non-secret) |
| **`pg_dump` Exit Status** | **`0`** |
| **`pg_restore --list` Exit Status** | **`0`** |
| **Archive Header Metadata** | `Format: CUSTOM`, `Dump Version: 1.16-0`, `Compression: gzip`, `Dumped from database version: 17.12`, `Dumped by pg_dump version: 17.12 (Debian 17.12-1.pgdg13+1)`, `TOC Entries: 239` |
| **Non-Comment TOC Entries** | `232` total: `47` `POLICY`, `41` `INDEX`, `25` `FK CONSTRAINT`, `24` `ACL`, `23` `CONSTRAINT`, `20` `TABLE DATA`, `20` `TABLE`, `19` `ROW SECURITY`, `6` `DEFAULT`, `4` `FUNCTION`, `2` `SCHEMA` (`public`, `adrab_meta`), `1` `COMMENT` |

---

## 4. Excluded Schemas & Objects

By design (for secret safety and clean cross-environment restoration):
- **Excluded Supabase-managed schemas:** `auth`, `storage`, `vault`, `realtime`, `pgbouncer`, `extensions`, `graphql`, `graphql_public`, `pgsodium` (prevents exporting `auth.users` password hashes, MFA secrets, OTP tokens, and internal Supabase tables).
- **Excluded cluster-wide globals:** PostgreSQL cluster roles/passwords (`pg_roles` / `pg_authid` — not included in single-database `pg_dump`).
- **Excluded object ownership:** `--no-owner` omits Supabase-internal `OWNER TO` statements while keeping `--privileges` (`24` `ACL` entries preserved).
- **External binary storage:** Binary objects inside the private Supabase Storage `case-files` bucket reside outside PostgreSQL (their metadata rows in `public.case_files` and `public.file_upload_sessions` are included in the dump).

---

## 5. Staging Non-Mutation Verification

No SQL mutations, migrations, or rollback scripts were executed. A read-only PostgreSQL verification query (`openPostgresSession` with `requireExplicitCa: true`) run after backup completion confirmed `sadie-staging1` remains unchanged at the exact pre-`008` baseline:

- **`adrab_meta.migration_history`:** Versions `001` through `007` present (`008` not applied).
- **`public` tables:** `19` tables (`+1` `adrab_meta.migration_history` = `20` `TABLE` / `TABLE DATA` entries in archive).
- **`public` RLS policies:** `47` policies intact.
- **`public.research_documents`:** `30` total documents, with all `14` `PAP-001`–`PAP-014` records preserved as `verification_status='in_review'` and `approved_for_ai=0`.

---

## 6. Pending Follow-Up

- **Independent Restore Verification Status:** **PENDING.** The custom archive (`sadie_staging_pre008_20261226_173410Z.dump`) passed `pg_restore --list` structural validation and SHA-256 checksum verification, but has **not yet** been test-restored into a separate local `postgres:17` container (`Step 6` of [PHASE_02A_STEP_06I_BACKUP_PROCEDURE.md](file:///c:/adrab/sadie1/reports/PHASE_02A_STEP_06I_BACKUP_PROCEDURE.md)).

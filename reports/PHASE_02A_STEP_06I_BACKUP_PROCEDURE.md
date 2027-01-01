# SADIE / ADRAB — Phase 02A Step 06I: Staging Logical Backup & Local Restore Verification Procedure

- **Date:** 2026-12-26
- **Repository:** `C:\adrab\sadie1` (`recovery/phase1-phase2a-integration`)
- **Target Database:** Supabase `sadie-staging1` (project ref: `uwbxalyhjroizaenjzcn`, PostgreSQL `17.12`)
- **Tooling Baseline:** Docker `29.10.2` with local `postgres:17` image (`pg_dump`, `pg_restore`, `psql` `17.12`)
- **TLS Trust Anchor:** `C:\adrab\certificates\prod-ca-2021.crt` (`CN=Supabase Root 2021 CA`, verified via [postgres-tls.ts](file:///c:/adrab/sadie1/backend/config/postgres-tls.ts))
- **Execution Status:** **Procedure prepared only.** `pg_dump` was **not** executed, staging was **not** connected to or modified, Migration `008` was **not** executed, and TLS verification was **not** weakened.

---

## 1. Inspected Database Connection & Environment State

Non-secret metadata inspected locally from `.env` using `parseDatabaseUrlMetadata()` ([check-db-connection.ts](file:///c:/adrab/sadie1/backend/scripts/check-db-connection.ts)) and `loadStrictPostgresTlsConfig()` ([postgres-tls.ts](file:///c:/adrab/sadie1/backend/config/postgres-tls.ts)):

| Parameter | Observed Value / Status | Notes |
| --- | --- | --- |
| `DATABASE_URL` present & valid | `true` / `true` | `postgresql://` URI parses cleanly with zero whitespace/quote or `@`-encoding defects |
| Hostname | `aws-0-ap-south-1.pooler.supabase.com` | Supavisor pooler endpoint |
| Port & Mode | `5432` (`supavisor_session_5432`) | Session mode required for `pg_dump` repeatable-read snapshot (`6543` transaction mode is incompatible) |
| Database | `postgres` | Target staging database |
| Username | `postgres.uwbxalyhjroizaenjzcn` | `supavisor_project_scoped`; matches `SUPABASE_URL` ref (`uwbxalyhjroizaenjzcn`) |
| Password configured | `yes` (`length=16`, `percentEncoded=false`) | Value withheld; never printed or passed on CLI |
| TLS CA configuration | `PGSSLROOTCERT=C:\adrab\certificates\prod-ca-2021.crt` (`certCount=1`) | File verified present on disk |
| Local Docker / Image | Docker `29.10.2`; `postgres:17` cached (`sha256:00bac32e99d4...`) | Matches PostgreSQL `17.12` server major version |
| Existing artifacts in `reports/backups/` | [staging_pre_008_snapshot.json](file:///c:/adrab/sadie1/reports/backups/staging_pre_008_snapshot.json) | Metadata/policy JSON only (not a complete logical backup) |

---

## 2. Pre-Backup Safety & TLS Preflight

Run a **strictly offline** Node preflight check before invoking Docker so missing/invalid credentials or CA certificates fail fast without weakening TLS or leaking secrets:

```powershell
Set-Location C:\adrab\sadie1

$env:PGSSLROOTCERT = "C:\adrab\certificates\prod-ca-2021.crt"
$env:DATABASE_SSL_CA_PATH = "C:\adrab\certificates\prod-ca-2021.crt"

# 1. Verify strict CA certificate parsing + DATABASE_URL structure locally (zero DB writes, zero secrets printed)
.\node_modules\.bin\tsx.cmd --input-type=module -e "
import 'dotenv/config';
import { loadStrictPostgresTlsConfig } from './backend/config/postgres-tls.js';
import { parseDatabaseUrlMetadata } from './backend/scripts/check-db-connection.js';
const tlsCfg = loadStrictPostgresTlsConfig({ requireExplicitCa: true });
const meta = parseDatabaseUrlMetadata(process.env.DATABASE_URL, process.env.SUPABASE_URL);
if (!meta.validStructure || meta.projectRefFromUsername !== 'uwbxalyhjroizaenjzcn' || !meta.projectRefMatches) {
  throw new Error('Aborting: DATABASE_URL does not cleanly target uwbxalyhjroizaenjzcn.');
}
if (meta.port !== 5432) {
  throw new Error('Aborting: pg_dump requires Supavisor session mode port 5432, got ' + meta.port);
}
console.log(JSON.stringify({ tlsVerified: true, caSource: tlsCfg.caSource, certs: tlsCfg.certificateCount, host: meta.hostname, port: meta.port, projectRef: meta.projectRefFromUsername }));
"
```

---

## 3. Docker `pg_dump` Backup Command (Strict TLS, Custom Archive, Zero Secret Leaks)

### Design Choices
1. **Strict TLS (`PGSSLMODE=verify-full` + `PGSSLROOTCERT`):** Mounts `C:\adrab\certificates\prod-ca-2021.crt` read-only at `/certs/prod-ca-2021.crt:ro` and forces `PGSSLMODE=verify-full`, validating both the `Supabase Root 2021 CA` chain and server hostname (`aws-0-ap-south-1.pooler.supabase.com` against `*.pooler.supabase.com`). No fallback (`require`/`allow`/`disable`) is permitted.
2. **Custom Archive Format (`--format=custom`):** Produces a compressed binary `.dump` archive (`reports/backups/sadie_staging_pre008_<timestamp>.dump`) compatible with `pg_restore`, `--list`, `--exit-on-error`, and selective object/table restoration.
3. **Complete Application Scope (`--schema=public --schema=adrab_meta`):** Exports all `19` application tables and their row data, indexes, constraints, RLS policies (`47` pre-`008`), functions (`current_user_role`, `is_data_admin`, `is_surgical_staff`, `confirm_file_upload_atomic`), triggers, sequences, `GRANT`/`REVOKE` privileges, and `adrab_meta.migration_history` (`001`–`007`). Uses `--no-owner` so local restoration does not fail on Supabase-internal owners (`supabase_admin`), while retaining privileges (`ACLs`), functions, triggers, and sequences.
4. **No Unnecessary Credentials or Secrets:**
   - Excludes Supabase system schemas (`auth`, `storage`, `vault`, `realtime`, `pgbouncer`) so `auth.users` password hashes, MFA secrets, OTP tokens, and internal Supabase credentials are **never** written into the backup `.dump`.
   - Passes connection parameters (`PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`) via a temporary host env file removed immediately in `finally`—never on command-line arguments (`argv`), never printed to stdout/stderr, and never persisted inside `reports/backups/`.

### Procedure Script (Do Not Run Until Approved)

```powershell
Set-Location C:\adrab\sadie1

$timestamp = (Get-Date).ToUniversalTime().ToString("yyyyMMdd_HHmmssZ")
$backupDir = "C:\adrab\sadie1\reports\backups"
$dumpName = "sadie_staging_pre008_$timestamp.dump"
$dumpHostPath = Join-Path $backupDir $dumpName
$checksumPath = "$dumpHostPath.sha256"
$metaReportPath = Join-Path $backupDir "sadie_staging_pre008_$timestamp.meta.json"
$tmpEnvFile = Join-Path $env:TEMP ("sadie_pgdump_{0}.env" -f ([guid]::NewGuid().ToString("N")))

try {
  # Parse DATABASE_URL components cleanly without printing any secret
  $envLines = .\node_modules\.bin\tsx.cmd --input-type=module -e "
  import 'dotenv/config';
  import { loadStrictPostgresTlsConfig } from './backend/config/postgres-tls.js';
  loadStrictPostgresTlsConfig({ requireExplicitCa: true });
  const u = new URL((process.env.DATABASE_URL || '').trim());
  const user = decodeURIComponent(u.username);
  if (!user.endsWith('.uwbxalyhjroizaenjzcn')) throw new Error('Unexpected project ref');
  const lines = [
    'PGHOST=' + u.hostname,
    'PGPORT=' + (u.port || '5432'),
    'PGDATABASE=' + (u.pathname.replace(/^\/+/, '') || 'postgres'),
    'PGUSER=' + user,
    'PGPASSWORD=' + decodeURIComponent(u.password),
    'PGSSLMODE=verify-full',
    'PGSSLROOTCERT=/certs/prod-ca-2021.crt'
  ];
  process.stdout.write(lines.join('\n'));
  "
  if ($LASTEXITCODE -ne 0) { throw "Failed to prepare transient connection env file." }

  # Write UTF-8 without BOM so libpq/Docker parses PG* env variables cleanly
  [System.IO.File]::WriteAllText($tmpEnvFile, ($envLines -join "`n") + "`n", [System.Text.UTF8Encoding]::new($false))

  # Run read-only pg_dump inside ephemeral postgres:17 container (strict verify-full TLS)
  docker run --rm `
    --env-file "$tmpEnvFile" `
    -v "C:\adrab\certificates\prod-ca-2021.crt:/certs/prod-ca-2021.crt:ro" `
    -v "${backupDir}:/backups" `
    postgres:17 `
    pg_dump `
      --format=custom `
      --compress=6 `
      --schema=public `
      --schema=adrab_meta `
      --no-owner `
      --lock-wait-timeout=10000 `
      --file="/backups/$dumpName"

  if ($LASTEXITCODE -ne 0) { throw "docker pg_dump exited with code $LASTEXITCODE." }
}
finally {
  # Scrub and delete transient credential env file unconditionally
  if (Test-Path $tmpEnvFile) {
    [System.IO.File]::WriteAllText($tmpEnvFile, ("0" * 256), [System.Text.UTF8Encoding]::new($false))
    Remove-Item -Force $tmpEnvFile
  }
}
```

---

## 4. Checksum Generation & Archive Integrity Verification

Immediately after `pg_dump` finishes, generate a SHA-256 checksum sidecar and verify the custom archive Table of Contents (`pg_restore --list`) using `postgres:17` without touching staging:

```powershell
# 1. Generate SHA-256 checksum file
$hashObj = Get-FileHash -Algorithm SHA256 -Path $dumpHostPath
"$($hashObj.Hash.ToLowerInvariant())  $dumpName" | Out-File -FilePath $checksumPath -Encoding ascii -NoNewline

# 2. Verify archive readability & inspect TOC entries (no staging connection, no secrets)
$tocLines = docker run --rm `
  -v "${backupDir}:/backups:ro" `
  postgres:17 `
  pg_restore --list "/backups/$dumpName"

if ($LASTEXITCODE -ne 0) { throw "pg_restore --list failed on $dumpName" }

# 3. Save non-secret metadata manifest (sizes, checksum, TOC counts)
$metaSummary = [ordered]@{
  createdAtUtc      = (Get-Date).ToUniversalTime().ToString("o")
  projectRef        = "uwbxalyhjroizaenjzcn"
  pgServerVersion   = "17.12"
  format            = "custom"
  schemas           = @("public", "adrab_meta")
  sslMode           = "verify-full"
  caSubject         = "CN=Supabase Root 2021 CA"
  dumpFile          = $dumpName
  sizeBytes         = (Get-Item $dumpHostPath).Length
  sha256            = $hashObj.Hash.ToLowerInvariant()
  tocEntryCount     = @($tocLines | Where-Object { $_ -and -not $_.StartsWith(";") }).Count
}
$metaSummary | ConvertTo-Json -Depth 4 | Out-File -FilePath $metaReportPath -Encoding utf8
```

> [!WARNING]
> **Git Hygiene:** `git check-ignore` confirmed `reports/backups/` is **not** currently excluded by `.gitignore`. Because the `.dump` archive contains staging `public` table data (`profiles`, `cases`, `case_audit_logs`, etc.), keep `.dump` files out of Git commits and remote pushes (verify with `git status` and add `reports/backups/*.dump` before committing repository changes).

---

## 5. Supabase-Specific Dependencies & Local Restore Handling

Based on direct inspection of migrations `001`–`007` and [staging_pre_008_snapshot.json](file:///c:/adrab/sadie1/reports/backups/staging_pre_008_snapshot.json), restoring a `--schema=public --schema=adrab_meta` dump onto a clean local `postgres:17` instance requires pre-creating the following Supabase-managed dependencies before `pg_restore`:

| Dependency Category | Exact Staging Reference | Local `postgres:17` Handling |
| --- | --- | --- |
| **PostgreSQL Extensions** | `uuid-ossp`, `pgcrypto` (`001_initial_schema.sql`), `gen_random_uuid()` (`001`, `007`) | Create `extensions` schema + run `CREATE EXTENSION IF NOT EXISTS "uuid-ossp";` and `CREATE EXTENSION IF NOT EXISTS "pgcrypto";` before restore (because `--schema=public --schema=adrab_meta` omits Supabase's `extensions` schema DDL). |
| **Supabase Auth Roles** | Policies `TO authenticated` (`002`, `003`, `004`, `005`, `007`) and function ACLs granting `anon`, `authenticated`, `service_role` | Pre-create `anon`, `authenticated`, `service_role` (`NOLOGIN`), and `authenticator` roles before `pg_restore` so `CREATE POLICY` and `REVOKE`/`GRANT` succeed without `role does not exist` errors. |
| **`auth` Schema & `auth.uid()`** | `current_user_role()`, `is_data_admin()`, `is_surgical_staff()`, RLS policies referencing `auth.uid()` / `auth.uid()::text` | Pre-create `CREATE SCHEMA IF NOT EXISTS auth;` plus lightweight PL/pgSQL stub functions `auth.uid() RETURNS uuid`, `auth.role() RETURNS text`, and `auth.jwt() RETURNS jsonb`. |
| **`auth.users(id)` Foreign Key** | `public.profiles.id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE` (`001_initial_schema.sql:15`) | Pre-create stub `auth.users (id UUID PRIMARY KEY, email TEXT, created_at TIMESTAMPTZ DEFAULT now())`. **Important:** If restoring `public.profiles` rows, pre-seed matching UUIDs into stub `auth.users` after `--section=pre-data` (or restore `--section=data --disable-triggers` followed by `--section=post-data`) so foreign-key insertion into `profiles` does not fail with `SQLSTATE 23503`. |
| **Supabase Storage Objects** | `public.case_files` (`storage_path`, `bucket_name`, `sha256_hash`) and `public.file_upload_sessions` (`007_storage_and_atomic_transactions.sql`) | Logical `pg_dump` preserves file metadata rows only; actual binary objects in Supabase Storage bucket `case-files` live outside PostgreSQL and are unaffected/not included in `.dump`. |
| **`supabase_admin` / Internal Publications** | Supabase-owned globals and `supabase_realtime` publication | Handled safely by scoping `pg_dump` to `--schema=public --schema=adrab_meta --no-owner`, avoiding superuser/internal-publication conflicts during local restore. |

---

## 6. Local PostgreSQL 17 Restore Verification Procedure

Verify restore completeness against an **isolated ephemeral local `postgres:17` container**—never against `sadie-staging1` or production:

```powershell
Set-Location C:\adrab\sadie1

$restoreContainer = "sadie_restore_verify_$((Get-Date).ToString('yyyyMMdd_HHmmss'))"
$localPgUser = "postgres"
$localPgDb = "sadie_restore_test"
# Local-only ephemeral container password (never staging credentials)
$localPgPass = [Convert]::ToBase64String([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(18))

try {
  # 1. Start isolated local PostgreSQL 17 container (not exposed to host network unnecessarily)
  docker run -d `
    --name $restoreContainer `
    -e "POSTGRES_USER=$localPgUser" `
    -e "POSTGRES_PASSWORD=$localPgPass" `
    -e "POSTGRES_DB=$localPgDb" `
    -v "${backupDir}:/backups:ro" `
    postgres:17 | Out-Null

  # Wait until local PostgreSQL 17 accepts connections
  for ($i = 0; $i -lt 30; $i++) {
    docker exec $restoreContainer pg_isready -U $localPgUser -d $localPgDb | Out-Null
    if ($LASTEXITCODE -eq 0) { break }
    Start-Sleep -Seconds 1
  }
  if ($LASTEXITCODE -ne 0) { throw "Local verification postgres:17 container did not become ready." }

  # 2. Verify archive SHA-256 integrity before restore
  $actualHash = (Get-FileHash -Algorithm SHA256 -Path $dumpHostPath).Hash.ToLowerInvariant()
  $expectedHash = ((Get-Content $checksumPath -Raw).Trim() -split "\s+")[0].ToLowerInvariant()
  if ($actualHash -ne $expectedHash) { throw "SHA-256 mismatch before restore verification." }

  # 3. Pre-create Supabase stub roles, extensions, and auth stubs cleanly
  $supabaseStubSql = @'
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE SCHEMA IF NOT EXISTS auth;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN NOINHERIT; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN NOINHERIT; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator') THEN CREATE ROLE authenticator NOINHERIT LOGIN; END IF;
END $$;
GRANT anon, authenticated, service_role TO authenticator;

CREATE TABLE IF NOT EXISTS auth.users (
  id UUID PRIMARY KEY,
  email TEXT,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now())
);

CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
CREATE OR REPLACE FUNCTION auth.role() RETURNS TEXT LANGUAGE sql STABLE AS $$
  SELECT COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), 'authenticated');
$$;
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS JSONB LANGUAGE sql STABLE AS $$
  SELECT '{}'::jsonb;
$$;
'@
  $supabaseStubSql | docker exec -i $restoreContainer psql -v ON_ERROR_STOP=1 -U $localPgUser -d $localPgDb

  # 4. Restore in three deterministic phases so profiles->auth.users FK loads cleanly with --exit-on-error:
  # 4a. Restore pre-data DDL (tables, sequences, types, functions)
  docker exec $restoreContainer pg_restore `
    --exit-on-error --no-owner --section=pre-data `
    -U $localPgUser -d $localPgDb "/backups/$dumpName"

  # 4b. Restore table data (--disable-triggers avoids cross-schema auth.users FK failure when restoring profiles),
  #     then backfill matching stub auth.users(id) rows so all FK constraints remain valid post-restore.
  docker exec $restoreContainer pg_restore `
    --exit-on-error --no-owner --section=data --disable-triggers `
    -U $localPgUser -d $localPgDb "/backups/$dumpName"

  docker exec $restoreContainer psql -v ON_ERROR_STOP=1 -U $localPgUser -d $localPgDb -c `
    "INSERT INTO auth.users (id, email) SELECT id, 'stub-' || id::text || '@local.invalid' FROM public.profiles ON CONFLICT (id) DO NOTHING;"

  # 4c. Restore post-data objects (PKs, FKs, indexes, triggers, RLS policies, grants/ACLs)
  docker exec $restoreContainer pg_restore `
    --exit-on-error --no-owner --section=post-data `
    -U $localPgUser -d $localPgDb "/backups/$dumpName"

  # 5. Verify restored schema, data counts, policies, functions, sequences & migration_history
  $verifySql = @'
SELECT version, filename, checksum_sha256 FROM adrab_meta.migration_history ORDER BY version;
SELECT count(*) AS public_table_count FROM pg_tables WHERE schemaname = 'public';
SELECT count(*) AS rls_policy_count FROM pg_policies WHERE schemaname = 'public';
SELECT proname, prosecdef, proacl FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' ORDER BY proname;
SELECT count(*) AS trigger_count FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND NOT t.tgisinternal;
SELECT count(*) AS sequence_count FROM pg_sequences WHERE schemaname = 'public';
SELECT count(*) AS research_docs, count(*) FILTER (WHERE approval_status = 'in_review' AND approved_for_ai = false) AS pap_in_review FROM public.research_documents;
SELECT count(*) AS profiles_count FROM public.profiles;
SELECT count(*) AS cases_count FROM public.cases;
'@
  $verifySql | docker exec -i $restoreContainer psql -v ON_ERROR_STOP=1 -U $localPgUser -d $localPgDb
}
finally {
  # Destroy isolated local verification container cleanly
  docker rm -f $restoreContainer 2>$null | Out-Null
}
```

### Expected Verification Pass Criteria (Pre-008 Baseline)
- `adrab_meta.migration_history`: versions `001` through `007` present (`008` absent).
- `public_table_count`: `19` tables.
- `rls_policy_count`: `47` policies matching [staging_pre_008_snapshot.json](file:///c:/adrab/sadie1/reports/backups/staging_pre_008_snapshot.json).
- `pg_proc`: `confirm_file_upload_atomic`, `current_user_role`, `is_data_admin`, `is_surgical_staff` restored with expected `prosecdef` and `proacl`.
- `research_documents`: `30` total rows, including all `14` `PAP-001`–`PAP-014` rows preserved as `in_review` / `approved_for_ai=false`.

---

## 7. Non-Mutation Confirmation

This backup and verification procedure is **strictly non-destructive and migration-safe**:
1. **No migrations executed:** `apply-migration-008.ts` is never invoked, and no DDL/DML is sent to `sadie-staging1`.
2. **Read-only staging access:** `pg_dump` runs inside a `REPEATABLE READ` read-only snapshot transaction against `public` and `adrab_meta` and writes output solely to the local `reports/backups/` directory.
3. **Isolated restore test:** `pg_restore` and `psql` stub setup run exclusively against a temporary local `postgres:17` Docker container that is destroyed upon completion.
4. **TLS verification preserved:** `PGSSLMODE=verify-full` with `C:\adrab\certificates\prod-ca-2021.crt` is enforced throughout with no `rejectUnauthorized: false` or `sslmode=require` downgrade.

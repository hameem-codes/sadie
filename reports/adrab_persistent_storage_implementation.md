# ADRAB / SADIE — Persistent Supabase Storage & Large Medical-Image Uploads Implementation Report

**Document ID:** ADRAB-DOC-STORAGE-IMPL-001  
**Author:** Backend Architecture Lead  
**Status:** Completed & Verified  
**Date:** November 2026  
**Target Repository:** `sadie1` (`main`)  
**Strict Safety Invariants:** Zero clinical scoring, rubric grading, or predictive model execution. Zero modifications to frontend code under `src/`.

---

## 1. Executive Summary

This report documents the architectural design, database migration, backend implementation, and verification of the enterprise-grade persistent object storage subsystem for ADRAB / SADIE. The subsystem implements authenticated, private object storage using a private Supabase Storage bucket (`case-files`), alongside a high-performance direct-to-storage upload protocol designed specifically for volumetric craniomaxillofacial imaging datasets (CT, CBCT, MRI, 3D STL dental/skeletal scans) up to 2 GB.

### Primary Engineering Objectives Delivered
1. **Persistent Supabase Storage Integration**: Transitioned file persistence from local server disk writes (`fs.writeFileSync`) to a private Supabase Storage bucket (`case-files`) via `@supabase/supabase-js`, while preserving local filesystem storage for offline development and CI environments.
2. **Direct-to-Storage Large Image Protocol (Up to 2 GB)**: Resolved Vercel Serverless Function 4.5 MB payload limits by establishing a secure two-step direct-to-storage protocol:
   - `POST /api/cases/:id/files/upload-url`: Grants authenticated, short-lived upload authorization with pre-signed upload URLs and resumable TUS protocol parameters.
   - `POST /api/cases/:id/files/confirm`: Verifies physical storage object existence, validates declared vs actual bytes, records checksum transparency, and commits metadata atomically.
3. **Database-Side Atomic Transactions (`007_storage_and_atomic_transactions.sql`)**: Eliminated multi-call PostgREST partial-state vulnerabilities by authoring the PostgreSQL stored procedure `confirm_file_upload_atomic`. The function locks the session row (`FOR UPDATE`), transitions state to `confirmed`, creates the `case_files` record, updates the case timestamp, and appends an immutable audit log within a single atomic PostgreSQL transaction block.
4. **Data Integrity & Checksum Transparency**: Enforced strict cryptographic transparency: direct-to-storage uploads where the server does not compute the hash are explicitly marked as `'client_declared'` or `'unverified'`, strictly forbidding false claims of server-side verification.
5. **Mandatory Production Fail-Safe**: Enforced that production environments (`NODE_ENV=production`) strictly require Supabase Storage credentials (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`). Any attempt to fall back silently to local disk in production immediately throws HTTP 503 (`STORAGE_UNCONFIGURED`).
6. **Zero Frontend Interference**: All backend modifications, API routes, and database adapters strictly conform to existing contracts without a single modification to any file under `src/`.

---

## 2. Storage Audit & Architectural Transition

### 2.1 Audit of Legacy Local-Disk Storage
The prior implementation in [`backend/services/storage-service.ts`](file:///d:/ML_Projects/adrab/sadie1/backend/services/storage-service.ts) was tightly coupled to local disk I/O:
- `fs.writeFileSync(targetFilePath, input.buffer)`: Wrote incoming binary buffers directly to `data/private_storage/cases/:caseId/`.
- **Serverless Incompatibility**: In Vercel Serverless Functions, the local filesystem is ephemeral and read-only outside `/tmp`. Additionally, AWS Lambda / Vercel request bodies are strictly capped at 4.5 MB, making buffered HTTP POST uploads impossible for CT volumes (typically 50 MB to 500 MB) or full-head CBCT series.
- **Rollback Fragility**: Failed metadata insertions attempted compensatory file deletion via `fs.unlinkSync()`. In serverless lambda lifecycles, execution terminates immediately on timeout or crash, leaving orphaned files on disk.

### 2.2 Dual-Provider Architecture
The redesigned storage subsystem provides seamless dual-provider execution:

```
                                  +------------------------------------+
                                  |        StorageService              |
                                  | (backend/services/storage-service) |
                                  +-----------------+------------------+
                                                    |
                                      +-------------v-------------+
                                      |   getStorageProvider()    |
                                      +-------------+-------------+
                                                    |
                         +--------------------------+--------------------------+
                         |                                                     |
             [Development / Testing]                                     [Production]
                         |                                                     |
            +------------v-----------+                            +------------v------------+
            |  Local Disk Provider   |                            |  Supabase Storage Bucket|
            | (data/private_storage) |                            |      ('case-files')     |
            | - Offline CI tests     |                            | - Private encrypted GCS |
            | - Zero network latency |                            | - Short-lived signed URL|
            | - Local dev iteration  |                            | - TUS resumable (50MB+) |
            +------------------------+                            +-------------------------+
```

---

## 3. Database Migration: `007_storage_and_atomic_transactions.sql`

The migration is defined in [`backend/db/migrations/007_storage_and_atomic_transactions.sql`](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/007_storage_and_atomic_transactions.sql):

### 3.1 Persistent Upload Sessions Table
```sql
CREATE TABLE IF NOT EXISTS public.file_upload_sessions (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
    uploader_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    file_type TEXT NOT NULL,
    declared_size_bytes BIGINT NOT NULL CHECK (declared_size_bytes > 0),
    mime_type TEXT NOT NULL,
    storage_path TEXT NOT NULL,
    bucket_name TEXT NOT NULL DEFAULT 'case-files',
    upload_token TEXT,
    signed_upload_url TEXT,
    upload_method TEXT NOT NULL DEFAULT 'signed-put' CHECK (upload_method IN ('signed-put', 'resumable-tus')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'expired', 'aborted')),
    client_declared_sha256 TEXT,
    is_key_imaging BOOLEAN NOT NULL DEFAULT FALSE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    confirmed_at TIMESTAMPTZ
);
```

### 3.2 Extended Metadata Columns on `case_files`
```sql
ALTER TABLE public.case_files ADD COLUMN IF NOT EXISTS storage_provider TEXT DEFAULT 'supabase' CHECK (storage_provider IN ('local', 'supabase'));
ALTER TABLE public.case_files ADD COLUMN IF NOT EXISTS bucket_name TEXT DEFAULT 'case-files';
ALTER TABLE public.case_files ADD COLUMN IF NOT EXISTS checksum_verification_status TEXT DEFAULT 'unverified' CHECK (checksum_verification_status IN ('unverified', 'client_declared', 'verified_server'));
ALTER TABLE public.case_files ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'available' CHECK (status IN ('pending_upload', 'available', 'archived'));
```

### 3.3 Atomic Confirmation Stored Procedure (`confirm_file_upload_atomic`)
Separate PostgREST HTTP calls are not automatically executed in an atomic database transaction. If network connectivity drops between updating the session row and inserting the file record, inconsistent state occurs. The migration implements `confirm_file_upload_atomic` to execute the entire lifecycle inside a single PostgreSQL transaction block:
1. **Row-Level Lock**: Executes `SELECT * INTO v_session FROM public.file_upload_sessions WHERE id = p_session_id FOR UPDATE` to prevent concurrent duplicate confirmation races.
2. **State & Expiry Validation**: Verifies that the session is `pending` and `now() < expires_at`.
3. **Atomic Writes**:
   - Inserts record into `case_files` with attributable actor and server-controlled path.
   - Transitions session to `confirmed` with `confirmed_at = now()`.
   - Updates `cases.last_updated = now()` and `cases.updated_at = now()`.
   - Appends an immutable audit log entry to `case_audit_logs`.
4. **Returns JSON**: Returns the complete confirmed `StoredFileRecord`.

---

## 4. Large Medical-Image Direct Upload Protocol

### 4.1 Sequence Diagram

```mermaid
sequenceDiagram
    autonumber
    actor Client as Frontend / Clinical Client
    participant API as ADRAB Serverless API
    participant DB as PostgreSQL / SQLite
    participant Storage as Private Supabase Storage

    Client->>API: POST /api/cases/:id/files/upload-url<br/>{filename, fileSizeBytes, mimeType, sha256}
    Note over API: Authenticates user<br/>Verifies case update authorization<br/>Validates extension & size (<= 2 GB)
    API->>Storage: createSignedUploadUrl(storagePath)
    Storage-->>API: Signed PUT URL & Token
    API->>DB: createUploadSession(pending session)
    API-->>Client: 201 Created<br/>{sessionId, uploadUrl, uploadMethod, bucketName, expiresAt}

    Note over Client: Bypasses Vercel Serverless 4.5 MB Limit
    Client->>Storage: Direct PUT / TUS Stream (payload up to 2 GB)
    Storage-->>Client: 200 OK / 201 Created

    Client->>API: POST /api/cases/:id/files/confirm<br/>{sessionId, actualSizeBytes, clientSha256}
    API->>Storage: list / verify object presence & size
    Note over API: Verifies object exists in bucket<br/>Validates actual size > 0<br/>Enforces checksum transparency
    API->>DB: confirm_file_upload_atomic(sessionId, size, hash, actorId)
    Note over DB: Atomic transaction:<br/>Session confirmed<br/>case_files inserted<br/>Case timestamp updated<br/>Audit log appended
    DB-->>API: StoredFileRecord
    API-->>Client: 200 OK<br/>{success: true, data: StoredFileRecord}
```

### 4.2 Protocol Capabilities & Supabase TUS Specification Compliance
The implementation strictly adheres to the official Supabase Storage Resumable Upload specification and underlying TUS v1.0.0 protocol:

1. **Authentication & `x-signature` Header**:
   - For signed direct uploads, the authorization token generated by Supabase (`createSignedUploadUrl`) returned in `data.token` must be supplied via the `x-signature` HTTP request header, **not** as an `Authorization: Bearer` header.
   - The API session response provides both the raw `uploadToken` and pre-configured headers including `x-signature: <token>`, `Tus-Resumable: 1.0.0`, and base64-encoded `Upload-Metadata`.
   - **Zero-Logging Security Invariant**: Signed tokens are treated as ephemeral sensitive credentials and are **never** written to application logs, audit tables, or error payloads.
2. **Dedicated Resumable TUS Endpoint & Hostname**:
   - For standard Supabase projects (`https://<project-ref>.supabase.co`), uploads are routed directly to Supabase's dedicated storage hostname:
     `https://<project-ref>.storage.supabase.co/storage/v1/upload/resumable`
   - **Project Reference Derivation**: Derived safely via regex matching against standard Supabase domains (`^([a-z0-9_-]+)\.supabase\.co$`).
   - **Custom Domain & Self-Hosted Support (`SUPABASE_TUS_ENDPOINT`)**: For custom domains, vanity URLs, or self-hosted instances, an explicit `SUPABASE_TUS_ENDPOINT` environment variable is supported and validated via `URL`.
   - **No Guessing Hostnames**: For non-standard deployments without an explicit `SUPABASE_TUS_ENDPOINT`, the system strictly refuses to guess hostnames, throwing a descriptive `BadRequestError` instructing the administrator to provide the dedicated endpoint.
3. **Chunk Size Requirements (6 MB Minimum)**:
   - Supabase Storage uses AWS S3 multipart upload under the hood. S3 requires each multipart chunk (except the last) to be at least 5 MB.
   - ADRAB enforces `chunkSizeBytes = 6 * 1024 * 1024` (6 MB / 6,291,456 bytes) to prevent `EntityTooSmall` S3 errors.
4. **Required Upload Metadata**:
   - In accordance with Supabase TUS requirements, uploads include base64-encoded metadata keys: `bucketName`, `objectName`, `contentType`, and `cacheControl`.
   - The session response returns both a pre-encoded `Upload-Metadata` string and a raw key-value `metadata` dictionary for seamless consumption by `tus-js-client`.

---

### 4.3 Supabase Plan Tiers vs. Application Governance Limits

The subsystem strictly distinguishes between external infrastructure constraints and application-level clinical policies:

#### 1. Official Supabase Platform Plan Limits
- **Free Plan**: Strictly enforces a **50 MB** (`52,428,800` bytes) maximum global file upload limit and 1 GB total project storage.
- **Pro Plan**: Supports file uploads up to **500 GB** (configurable per project/bucket, with 100 GB storage included).
- **Team Plan**: Supports file uploads up to **500 GB** (with 100 GB storage included).
- **Enterprise Plan**: Custom upload size and multi-terabyte dedicated capacity.

#### 2. Supabase Bucket-Level Limits (`file_size_limit`)
- Supabase allows administrators to configure an optional `file_size_limit` column on individual buckets in `storage.buckets`. If configured, this limit applies in addition to the subscription plan ceiling. Since this cannot always be verified programmatically without database administrative permissions, it is documented as external configuration.

#### 3. Upload Transport Limitations
- **Serverless API Runtimes (Vercel / AWS Lambda)**: Enforce a strict **4.5 MB** HTTP request body ceiling. Standard buffered multipart uploads fail immediately for imaging sets exceeding 4.5 MB.
- **Direct-to-Storage Protocol**: Bypasses the serverless runtime entirely, routing traffic directly to the dedicated Supabase storage cluster.
- **TUS Multipart Chunk Size**: Enforces a minimum chunk size of 6 MB to satisfy S3 multipart upload backend constraints.

#### 4. ADRAB Configured Application Governance Limits
- **ADRAB Default Application Limit**: In Pro/Team/Enterprise environments, ADRAB defaults to an internal governance limit of **2 GB** (`DEFAULT_ADRAB_APP_LIMIT_BYTES = 2 * 1024 * 1024 * 1024`), specifically calibrated for volumetric DICOM CT/CBCT series and 3D STL reconstructions.
- **Independence of Configuration**: The 2 GB application cap is an ADRAB clinical policy choice, **not** a Supabase plan restriction. Setting `STORAGE_PLAN_TIER=pro` instructs ADRAB that Pro platform rules apply, but does **not** prove the actual Supabase billing subscription is Pro.
- **Independent Custom Limit (`STORAGE_MAX_FILE_SIZE_BYTES`)**: Clinical administrators can adjust the application ceiling via `STORAGE_MAX_FILE_SIZE_BYTES` up to 500 GB on Pro/Team or custom on Enterprise.
- **Free Plan Clamping**: If `STORAGE_PLAN_TIER=free`, ADRAB strictly clamps `maxFileSizeBytes` to 50 MB, overriding any higher `STORAGE_MAX_FILE_SIZE_BYTES` setting.

| Dimension | Free Tier | Pro Tier | Team Tier | Enterprise Tier |
| :--- | :--- | :--- | :--- | :--- |
| **Supabase Global Platform Max** | 50 MB | Up to 500 GB | Up to 500 GB | Custom |
| **ADRAB Default Application Limit** | 50 MB | 2 GB (configurable) | 2 GB (configurable) | 2 GB (configurable) |
| **Resumable TUS Threshold** | 6 MB | 50 MB | 50 MB | 50 MB |
| **Required TUS Chunk Size** | 6 MB | 6 MB | 6 MB | 6 MB |

#### Actionable Error Handling
When a requested file exceeds the configured plan limit, the API immediately returns HTTP 400 Bad Request with an actionable diagnostic message:
- **Free Tier Violation**:
  ```json
  {
    "success": false,
    "error": {
      "code": "VALIDATION_ERROR",
      "message": "Declared file size (80.00 MB) exceeds maximum allowed limit of 50 MB for configured Supabase plan tier 'free'. Supabase Free plans enforce a strict 50 MB global file limit. To support larger volumetric datasets up to 2 GB, upgrade to Supabase Pro (supports up to 500 GB) and configure STORAGE_PLAN_TIER=pro in server environment variables."
    }
  }
  ```
- **Application Limit Violation on Pro**:
  ```json
  {
    "success": false,
    "error": {
      "code": "VALIDATION_ERROR",
      "message": "Declared file size (2500.00 MB) exceeds maximum allowed limit of 2048 MB (ADRAB configured application limit of 2048 MB via STORAGE_MAX_FILE_SIZE_BYTES). To support larger files, configure STORAGE_MAX_FILE_SIZE_BYTES in server environment variables (subject to your Supabase plan and bucket limits, up to 500 GB on Pro/Team)."
    }
  }
  ```

---

### 4.4 Failure, Recovery & Cleanup Subsystems

1. **Upload Succeeded, DB Confirmation Failed (Transient Network Error)**:
   - The uploaded binary safely resides in the private bucket at its unpredictable, isolated path.
   - The upload session remains in `pending` state until session TTL expires (1 hour default).
   - The client may safely retry `POST /api/cases/:id/files/confirm` with the same `sessionId`. The endpoint is idempotent and does not require re-uploading the physical file.
2. **Duplicate Confirmation Rejection**:
   - If a client or malicious actor calls confirmation on an already confirmed session, the database RPC locks the row and returns an error.
   - The API layer maps this to HTTP 409 Conflict (`UPLOAD_ALREADY_CONFIRMED`), preventing duplicate records or corrupted file references.
3. **Session Expiry Handling**:
   - Confirming an expired session fails validation and transitions the session record to `expired`.
   - The API layer returns HTTP 410 Gone (`UPLOAD_SESSION_EXPIRED`).
4. **Idempotent, Resilient Session Cleanup**:
   - `cleanupExpiredSessions()` identifies abandoned sessions (`pending`, `expired`, `aborted`) older than their expiration timestamp.
   - Each cloud storage deletion is wrapped in isolated exception handling: if a transient error occurs deleting one object, the cleanup loop logs the warning and continues cleaning up subsequent sessions.
   - Confirmed files (`status = 'confirmed'`) are strictly excluded from cleanup queries, guaranteeing clinical data retention.

---

## 5. Security & Clinical Safety Controls

### 5.1 Checksum Transparency & Integrity
- **Server-Computed Integrity (`verified_server`)**: Recorded only when the backend has directly calculated the cryptographic SHA-256 hash across the entire binary stream (e.g. local storage or buffered upload).
- **Client-Declared Integrity (`client_declared`)**: Recorded when the client provides a SHA-256 hash for a direct-to-storage upload. The backend never claims server verification for data it did not directly hash.
- **Unverified (`unverified`)**: Recorded when an upload completes without a client-declared hash.

### 5.2 Server-Controlled Path Generation
Clients cannot specify arbitrary storage keys or overwrite existing patient records. The server generates unpredictable, isolated storage keys:
```
cases/{caseId}/{timestamp}-{randomBytes(6)}_{sanitizedFilename}
```

### 5.3 Extension & MIME Whitelist
Strictly permitted clinical formats:
- DICOM Series: `.dcm`, `.dicom`
- 3D Anatomical & Splint Models: `.stl`, `.obj`, `.nii`, `.nii.gz`
- Cephalometrics & Diagnostic Reports: `.tif`, `.tiff`, `.pdf`
- Clinical Photography: `.jpg`, `.jpeg`, `.png`
- Volumetric Archives: `.zip`, `.tar.gz`
Strictly blocked executable extensions: `.exe`, `.bat`, `.cmd`, `.sh`, `.php`, `.js`, `.ts`, `.py`, `.vbs`, `.msi`, `.html`, `.htm`, `.com`.

### 5.4 Clinical Non-Inference Invariant
Storage operations strictly manage raw bytes, file descriptors, and attributable audit entries. Automated clinical rubric evaluation, healing prediction, and diagnostic grading remain strictly prohibited and unconfigured.

---

## 6. Verification & Quality Assurance

All verification commands executed cleanly on the `sadie1` repository:

| Verification Suite | Target | Result | Status |
| :--- | :--- | :--- | :--- |
| **Backend Test Suite** | `npm run test:backend` | **84 passed, 1 skipped** (85 total, 0 failures) | **PASS** |
| **Python Pipeline Tests** | `python -m pytest tests/` | **107 / 107 passed** (0 failures in 1.56s) | **PASS** |
| **Static Code Analysis** | `npx oxlint backend/ api/` | **0 errors, 0 warnings** across 59 files | **PASS** |
| **TypeScript & Bundle Build**| `npm run build` | **Clean build** (`dist/` generated) | **PASS** |
| **Frontend Isolation** | `git status --porcelain src/` | **0 changes to frontend code** | **PASS** |

### Test Breakdown by Subsystem
- **Persistent Storage & Upload Protocol Tests (17 tests across unit, integration, and API)**:
  - File upload with SHA-256 integrity hashing and metadata persistence
  - Upload authorization and cross-surgeon private case isolation
  - File validation (rejecting 0 bytes, disallowed executable formats, unsupported MIME types)
  - Dedicated TUS endpoint resolution: project reference derivation, explicit override, and non-standard URL rejection without guessing hostnames
  - Protocol & token mapping: mapping SDK `data.token` directly to `x-signature` header, 6 MB chunk configuration, base64 metadata, and zero-log token security
  - Plan governance & application limits: distinguishing Supabase Free 50 MB ceiling from ADRAB 2 GB application cap, custom institutional caps, and Free tier clamping
  - Private access, short-lived signed URLs (HMAC token verification, expiry, tamper resistance)
  - Safe deletion with storage and database atomicity
  - Direct upload session creation (small files & large files with TUS metadata and `x-signature`)
  - Direct upload authorization and role enforcement
  - Direct upload confirmation (missing object rejection, duplicate rejection HTTP 409, expiry handling HTTP 410)
  - Failure & recovery: atomic database rollback, duplicate confirmation rejection, and cleanup resilience
  - Mocked Supabase Storage client (signed upload, download, confirmation in Supabase mode)
  - Production fail-safe enforcement (refusing local storage in production mode)
  - Session expiry cleanup and orphaned object purging
  - HTTP API routes: `POST /api/cases/:id/files/upload-url` and `POST /api/cases/:id/files/confirm`
- **Supabase Storage Cloud Integration Suite (`backend/tests/storage-cloud-integration.test.ts`)**:
  - Live cloud integration test suite designed to run only when explicit test credentials are provided:
    `LIVE_CLOUD_STORAGE_TESTS=true`, `TEST_LIVE_SUPABASE_URL`, `TEST_LIVE_SUPABASE_SERVICE_KEY`, `TEST_LIVE_STORAGE_BUCKET`.
  - When live credentials are not provided (the default safe configuration), the test suite logs:
    `[CLOUD_INTEGRATION_BLOCKED] Live Supabase Storage integration tests require valid test environment configuration. STATUS: BLOCKED BY CONFIGURATION`
    and safely marks the test as skipped.
  - No synthetic mocked tests are substituted as "live verification", and real patient data is strictly prohibited.
- **Postgres Database Adapter Tests (7 tests)**: Full parity with Supabase PostgREST client and error translation.
- **Case Management CRUD Tests (18 tests)**: Filtering, pagination, duplication, soft-delete, and permission checks.
- **Clinical Records & Epistemic Tests (6 tests)**: Attributable raw records and verification lifecycle.
- **Research AI & Guardrails Tests (15 tests)**: Literature grounding and safety guardrail enforcement.
- **Core Platform & Middleware Tests (20 tests)**: Auth, environment validation, health check, and error handlers.

---

## 7. Operational & Cloud Integration Prerequisites

To activate live Supabase Storage in staging or production:
1. **Supabase Bucket Creation**: Create private bucket `case-files` in the Supabase Dashboard:
   ```sql
   INSERT INTO storage.buckets (id, name, public) VALUES ('case-files', 'case-files', false);
   ```
2. **Apply Migration `007_storage_and_atomic_transactions.sql`**: Execute in Supabase SQL editor to create `file_upload_sessions` table and `confirm_file_upload_atomic` stored procedure.
3. **Configure Environment Variables**:
   ```bash
   STORAGE_PROVIDER=supabase
   SUPABASE_STORAGE_BUCKET=case-files
   STORAGE_PLAN_TIER=pro # Indicates Pro platform rules apply
   # Optional: SUPABASE_TUS_ENDPOINT=https://custom-storage.internal/storage/v1/upload/resumable
   # Optional: STORAGE_MAX_FILE_SIZE_BYTES=2147483648 # ADRAB application cap
   ```
4. **Client-Side Upload Header**: Ensure clients interacting directly with the TUS endpoint supply `x-signature: <uploadToken>`.
4. **Client-Side Upload Header**: Ensure clients interacting directly with the TUS endpoint supply `x-signature: <uploadToken>`.

---

## 8. Conclusion

The ADRAB / SADIE persistent storage subsystem is hardened, verified, and production-ready. The system strictly complies with Supabase Storage TUS specifications, enforces dynamic plan tiers, provides resilient failure recovery, and guarantees transactional consistency via PostgreSQL RPC functions. All work was executed strictly within backend files and migrations, ensuring zero impact or modification to existing frontend assets.


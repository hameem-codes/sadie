# ADRAB / SADIE — Backend Architecture & Persistence Engine

## 1. Overview & Architecture

The ADRAB / SADIE backend provides an enterprise-grade, attributable, auditable, and security-hardened persistence architecture for craniomaxillofacial surgical case management, private volumetric imaging storage, epistemic raw clinical record tracking, institutional reference documents, and non-clinical research literature synthesis.

```
                    +------------------------------------+
                    |        Vercel Serverless API       |
                    |            (/api/*.ts)             |
                    +-----------------+------------------+
                                      |
                     +----------------v-----------------+
                     |         Service Layer            |
                     |       (backend/services/)        |
                     +----------------+-----------------+
                                      |
                     +----------------v-----------------+
                     |   Unified IDatabaseAdapter       |
                     |  (backend/types/database.ts)     |
                     +----------------+-----------------+
                                      |
                +---------------------+---------------------+
                |                                           |
    +-----------v------------+                 +------------v-----------+
    |   CasesDatabase        |                 | PostgresDatabaseAdapter|
    | (SQLite / node:sqlite) |                 | (Supabase PostgREST /  |
    |   - Local Dev / Test   |                 |    PostgreSQL 15+)     |
    |   - Zero Network       |                 |   - Production Mode    |
    |   - Fast Offline CI    |                 |   - Row-Level Security |
    +------------------------+                 +------------------------+
```

### Architectural Principles
1. **Zero Frontend Interference**: Frontend assets under `src/`, UI components, pages, layouts, and styles are strictly preserved without modification.
2. **Clinical Safety Invariants**: Automated rubric outcome scoring, clinical grading, relapse forecasting, healing predictions, and model training are **strictly disabled**.
3. **Attributable Raw Observations**: Clinician examination notes, patient questionnaires (PROMs), and radiological observations record raw data with full epistemic states (`observed`, `missing`, `not_assessed`, `not_applicable`, `uncertain`, `conflicting`).
4. **Dual-Driver Persistence**: Seamlessly switches between local SQLite development and production PostgreSQL/Supabase via the unified `IDatabaseAdapter`.

---

## 2. Persistence Layer & Dual-Driver Selection

The persistence factory (`backend/db/index.ts`) governs database driver instantiation:

| Driver | Environment | Configuration | Invariant |
| :--- | :--- | :--- | :--- |
| **SQLite** | `development`, `test` | Default (or `DB_DRIVER=sqlite`) | Persistent local disk storage (`data/adrab_cases.sqlite` or in-memory) for zero-network testing. |
| **PostgreSQL** | `production` | Default in production (or `DB_DRIVER=postgres`) | Persistent Supabase PostgREST connection with RLS and append-only audit logs. |

### Mandatory Production Fail-Safe Invariant
In `production` mode (or when `DB_DRIVER=postgres` is set), PostgreSQL persistence is **mandatory**. If credentials (`SUPABASE_URL` or `SUPABASE_SERVICE_ROLE_KEY`) are missing, invalid, or fail initialization:
- The system **immediately throws HTTP 503 (`DATABASE_UNCONFIGURED` / `DATABASE_UNAVAILABLE`)**.
- **Silent fallback to SQLite or in-memory data in production is strictly prohibited.**

---

## 3. Database Migrations (001–006)

PostgreSQL migrations are located under `backend/db/migrations/`:

| Migration | Purpose | Key Tables / Definitions |
| :--- | :--- | :--- |
| `001_initial_schema.sql` | Foundational clinical schema | `cases`, `case_measurements`, `case_files`, `case_audit_logs`, `profiles` |
| `002_rls_security_policies.sql` | Row-Level Security & audit rules | RLS policies on all tables; immutable append-only policies for `case_audit_logs` |
| `003_raw_clinical_records.sql` | Raw clinical records & epistemic states | `raw_clinical_examinations`, `raw_patient_questionnaires`, `raw_radiological_observations` |
| `004_users_knowledge_copilot.sql` | Operational team & dialogue data | `users`, `knowledge_documents`, `rubric_criteria`, `copilot_conversations`, `copilot_messages` |
| `005_research_ai_corpus.sql` | Non-clinical research literature | `research_documents`, `research_document_chunks`, `research_inquiry_logs` |
| `006_schema_parity_and_operational_sync.sql` | Schema parity & operational alignment | Adds operational columns to `cases`, `case_measurements`, and `case_files`; relaxes obsolete constraints; adds performance indexes |
| `007_storage_and_atomic_transactions.sql` | Persistent storage & atomic confirmation | `file_upload_sessions`, extended `case_files` columns (`storage_provider`, `bucket_name`, `checksum_verification_status`, `status`), RLS, and `confirm_file_upload_atomic` RPC transaction block |

---

## 4. Environment Variables

Configure `.env` using `.env.example`:

```bash
# Server Environment
NODE_ENV=development
PORT=3000
APP_VERSION=1.0.0

# Persistence Selection
DB_DRIVER=sqlite # 'sqlite' | 'postgres'

# Supabase Credentials (Required for Production PostgreSQL)
SUPABASE_URL=https://your-project-id.supabase.co
SUPABASE_ANON_KEY=your-supabase-anon-key-here
SUPABASE_SERVICE_ROLE_KEY=your-supabase-service-role-key-here
DATABASE_URL=postgresql://postgres:[PASSWORD]@db.[PROJECT-ID].supabase.co:5432/postgres

# Private Object Storage Configuration
STORAGE_PROVIDER=local # 'local' | 'supabase'
SUPABASE_STORAGE_BUCKET=case-files
STORAGE_SIGNING_SECRET=your-secure-random-32-byte-secret-key

# Non-Clinical AI Synthesis (Optional)
GEMINI_API_KEY=your-gemini-api-key-here
```

---

## 5. Service Subsystems

1. **Cases Service (`backend/services/cases-service.ts`)**: Case CRUD, role-based view/update/delete authorization, duplication, filtering, and audit logging.
2. **Clinical Records Service (`backend/services/clinical-records-service.ts`)**: Attribution, epistemic validation, and verification workflows for examination notes, PROMs, and radiological observations.
3. **Storage Service (`backend/services/storage-service.ts`)**: Private object storage (Supabase `case-files` bucket with local dev disk support), SHA-256 cryptographic integrity hashing with verification transparency, short-lived signed upload and download tokens, direct-to-storage large medical-image protocol (up to 2 GB) bypassing 4.5 MB serverless limits, resumable TUS protocol for volumes > 50 MB, and atomic multi-table confirmation.
4. **Users Service (`backend/services/users-service.ts`)**: Team roster management, status toggles, and surgical role authorization.
5. **Knowledge & Rubric Service (`backend/services/knowledge-rubric-service.ts`)**: Read-only reference protocols and consensus rubric criteria (strictly non-executable).
6. **Copilot Service (`backend/services/copilot-service.ts`)**: Persistent inquiry dialogue, clinical guardrails, and authentic grounded records context.
7. **Research AI Service (`backend/services/research-ai-service.ts`)**: Literature inquiry assistant over 17 approved peer-reviewed books and Delphi papers with full-text vs abstract-only citation distinction.

---

## 6. Large Medical-Image Direct Upload Protocol

Because Vercel Serverless Functions enforce a strict 4.5 MB request payload limit, high-resolution volumetric medical scans (CT, CBCT, MRI, 3D STL up to 2 GB) cannot be uploaded through standard API request bodies. ADRAB provides a secure, two-step direct-to-storage protocol:

```
[Client / Frontend]                    [ADRAB Backend API]                    [Private Supabase Storage]
         |                                      |                                          |
         | 1. POST /api/cases/:id/files/upload-url (metadata, size, sha256)               |
         |------------------------------------->|                                          |
         |                                      | Validates role & case permissions        |
         |                                      | Creates pending session                  |
         |                                      | Generates signed upload URL / TUS params |
         |                                      |----------------------------------------->|
         | 2. Returns signedUrl & uploadMethod  |                                          |
         |<-------------------------------------|                                          |
         |                                                                                 |
         | 3. PUT / POST direct binary payload (bypasses Vercel 4.5 MB limit)              |
         |-------------------------------------------------------------------------------->|
         |                                                                                 |
         | 4. POST /api/cases/:id/files/confirm (sessionId, actualSize, sha256)            |
         |------------------------------------->|                                          |
         |                                      | Verifies object presence in bucket       |
         |                                      | Runs confirm_file_upload_atomic RPC:     |
         |                                      |   - Updates session to 'confirmed'       |
         |                                      |   - Inserts row in case_files            |
         |                                      |   - Updates cases.last_updated           |
         |                                      |   - Appends audit log entry              |
         | 5. Returns confirmed StoredFileRecord|                                          |
         |<-------------------------------------|                                          |
```

---

## 7. Testing & Quality Verification

Run the comprehensive test and build suites from the project root:

```bash
# 0. Local API Development Server (Port 3000)
npm run dev:api

# 1. Backend Node.js / TypeScript Test Suite (123 tests)
npm run test:backend

# 2. Python Clinical Pipeline & Governance Tests (107 tests)
python -m pytest tests/

# 3. Linter & Static Analysis (0 errors across all files)
npx oxlint backend/ api/

# 4. TypeScript Compilation & Frontend Build Check
npm run build
```


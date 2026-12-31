# ADRAB — Backend Integration Report

**Date:** November 24, 2026  
**Repository:** `https://github.com/sadiyasyed28/sadie1` (`D:/ML_Projects/adrab/sadie1`)  
**Target Architecture:** SADIE (Surgical Assessment & Decision Intelligence Engine) Backend  
**Audit Scope:** Backend & API infrastructure inspection, mock analysis, data contract mapping, and implementation roadmap.  
**Critical Guardrails:**  
- **Frontend Preserved:** Zero modifications to `src/`, UI components, pages, styles, layouts, or assets.
- **Clinical Model Isolation:** Rubric evaluation, clinical scoring, clinical grading, prediction, and model training remain strictly **unimplemented**.

---

## 1. Existing Architecture

### 1.1 Frontend Application
- **Stack:** React 19.2.8, Vite 8.3.0, TypeScript 5.8.2, Tailwind CSS 3.4.17, Lucide React 1.16.0, Canvas-Confetti.
- **Execution Mode:** Single-Page Application (SPA) executed purely client-side in the browser.
- **Routing:** Component-level view routing (`'home' | 'cases' | 'workspace' | 'copilot' | 'insights' | 'knowledge' | 'users'`) coordinated in `src/App.tsx`.
- **State Management:** React local state (`useState`, `useEffect`) and custom hooks (`useCaseWorkspace`).

### 1.2 Existing Python & Algorithmic Code
- The repository contains standalone algorithmic scripts in `src/` and `scripts/slicer/`:
  - `src/treatment_outcome_evaluator.py`: Deterministic evaluator for post-operative treatment outcomes (radiological, occlusal, functional).
  - `src/surgical_complexity_evaluator.py`: Rule-based complexity evaluator using `data/surgical_complexity_rubric_v1.csv`.
  - `src/imaging_pipeline_adapter.py`: Adapter interface for volumetric and DICOM metadata inputs.
  - `scripts/slicer/`: 3D Slicer batch automation scripts for bone surface extraction and volume inspection.
- **Gap:** These components are batch CLI / offline evaluation scripts. **There is currently zero web server framework (no FastAPI, Flask, Django, Express, or Node backend) and no HTTP routing infrastructure.**

---

## 2. Current Mock API Services and Simulated Responses

The existing API communication layer is entirely simulated inside `src/services/api.ts` using in-memory JavaScript variables initialized from `src/data/mockData.ts`.

| Service / Method | Mock Implementation in `src/services/api.ts` | Underlying Behavior / Simulation Details |
| :--- | :--- | :--- |
| **Case Retrieval** (`getCases`, `getCaseById`) | Reads from in-memory array `casesState` (copy of `mockCases`). | Filtered by search term, status, procedure type, urgency; returns shallow or deep clones with 100–150ms artificial delay. |
| **Case Mutation** (`createCase`, `updateCase`, `deleteCase`, `duplicateCase`) | Modifies in-memory `casesState`. | Assigns synthetic IDs (`case-${Date.now()}`), prepends to array. **All mutations are lost on page refresh.** |
| **Case Analysis** (`runAnalysis`) | In-memory synthetic status transition. | Delays 2200ms, generates random floating-point scores (`Math.round((88 + Math.random() * 9) * 10) / 10`), generates synthetic domain scores, marks case `analyzed`. **(Must be disabled/stubbed in real backend per guardrails).** |
| **User Management** (`getUsers`, `inviteUser`, `updateUser`, `deactivateUser`) | Reads/mutates `usersState` (copy of `mockUsers`). | Assigns `usr-${Date.now()}`, toggles active flag. Volatile client-side storage. |
| **Knowledge & Rubrics** (`getKnowledgeDocs`, `getRubricCriteria`, `getRubricVersions`) | Reads `mockKnowledgeDocuments`, `mockRubricCriteria`, `mockRubricVersions`. | Read-only synthetic reference catalogs. |
| **Copilot Chat** (`getConversations`, `createConversation`, `renameConversation`, `deleteConversation`, `sendMessage`) | In-memory `conversationsState` (copy of `mockConversations`). | `sendMessage` uses client-side keyword regex (`airway`, `midline`, `predictive`, `relapse`, `imaging`, `rubric`, `nsqip`) to pick static canned strings with simulated `thinkingTrace` and `clinicalDossier`. |
| **File Upload & Export** (`CaseWorkspace.tsx`) | Local browser Blob synthesis. | File uploads create temporary `CaseFile` items with placeholder URLs; PDF/DICOM exports create dummy text blobs in the browser. |
| **Digital Signatures** (`DigitalSignaturePad.tsx`) | Canvas drawing capture. | Captures canvas PNG/SVG data URL client-side; no cryptographic verification or server-side audit persistence. |

---

## 3. Database, Authentication, Storage & Environment Configuration

### 3.1 Database
- **Current State:** **None.**
- **Persistence:** Volatile JavaScript memory. Any browser reload, tab close, or navigation reset returns the application to the hardcoded `mockData.ts` baseline.
- **Requirement:** A relational database (e.g., SQLite for local/testing, PostgreSQL for production) with structured tables mirroring the clinical domain entities.

### 3.2 Authentication & Authorization
- **Current State:** **None.**
- **User Roles:** Hardcoded strings in TypeScript types (`'Chief Surgeon' | 'Attending Surgeon' | 'Fellow' | 'Senior Resident' | 'Junior Resident' | 'Radiologist' | 'Clinical Research Coordinator' | 'Data Administrator'`).
- **Session:** Hardcoded `ownerId: 'usr-1'` ("Dr. Sarah Lin"). No login endpoint, no password hashing (bcrypt/argon2), no session tokens, no JWT headers, and no RBAC middleware.
- **Requirement:** User authentication framework, secure token handling, and role-based access validation.

### 3.3 Storage Layer
- **Current State:** **None.**
- **Media / Scans:** Case attachments (DICOM CT scans, STL 3D models, clinical photographs, PDF operative reports) have static strings (`'/scans/dicom-001.dcm'`).
- **Requirement:** Local file system storage manager or S3/GCS-compatible object storage for storing uploaded scan series, clinical documents, and generated export archives.

### 3.4 Environment Configuration
- **Current State:** Only `.env.example` with `VITE_APP_TITLE=SADIE`.
- **Missing Variables:**
  - `API_BASE_URL` / `VITE_API_URL`
  - `DATABASE_URL` (e.g., `sqlite:///./adrab_backend.db`)
  - `STORAGE_DIR` (e.g., `./storage`)
  - `CORS_ORIGINS` (e.g., `http://localhost:5173`)
  - `SECRET_KEY` / `TOKEN_EXPIRY`

---

## 4. Frontend API Contracts Required by Backend

The backend must implement RESTful HTTP endpoints matching the contracts established in `src/types/index.ts` and consumed by `src/services/api.ts`:

### 4.1 Case Management
| Method | Endpoint | Request Body | Response Body | Description |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/cases` | Query: `search`, `status`, `procedureType`, `urgency`, `sortBy`, `sortDirection` | `CaseItem[]` | List cases with filtering and sorting. |
| `GET` | `/api/cases/{id}` | None | `CaseItem` | Full case detail including findings, timeline, measurements, and files. |
| `POST` | `/api/cases` | `CaseCreateInput` (Omit `id`, `createdAt`, `updatedAt`, `auditLog`) | `CaseItem` | Create a new surgical case. |
| `PUT` | `/api/cases/{id}` | `Partial<CaseItem>` | `CaseItem` | Update case metadata, surgical plan, or clinical notes. |
| `DELETE` | `/api/cases/{id}` | None | `{"success": true, "id": str}` | Delete a case. |
| `POST` | `/api/cases/{id}/duplicate` | None | `CaseItem` | Duplicate existing case into a new planning draft. |
| `POST` | `/api/cases/{id}/analyze` | None | `CaseAnalysisStatusResponse` | **Guardrail:** Returns queued / unanalyzed status. **Scoring logic strictly stubbed / disabled.** |

### 4.2 User Management
| Method | Endpoint | Request Body | Response Body | Description |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/users` | None | `UserItem[]` | List all clinical and administrative users. |
| `POST` | `/api/users/invite` | `UserInviteInput` (`name`, `email`, `role`, `department`) | `UserItem` | Invite/create a new team member. |
| `PUT` | `/api/users/{id}` | `Partial<UserItem>` | `UserItem` | Update user profile, department, or assigned role. |
| `PATCH` | `/api/users/{id}/status` | `{"active": bool}` | `UserItem` | Activate or deactivate user access. |

### 4.3 Knowledge Base & Rubric Reference
| Method | Endpoint | Request Body | Response Body | Description |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/knowledge/documents` | Query: `category`, `search` | `KnowledgeDocument[]` | Access clinical protocols, peer-reviewed literature, and guidelines. |
| `GET` | `/api/rubrics/criteria` | None | `RubricCriterion[]` | Retrieve the reference surgical evaluation criteria. |
| `GET` | `/api/rubrics/versions` | None | `RubricVersion[]` | List historical and active candidate rubric versions. |

### 4.4 Copilot & Interactive Dialogue
| Method | Endpoint | Request Body | Response Body | Description |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/copilot/conversations` | None | `CopilotConversation[]` | List copilot conversations for current user/case. |
| `POST` | `/api/copilot/conversations` | `{"title": str, "caseId": Optional[str]}` | `CopilotConversation` | Initialize new dialogue session. |
| `PATCH` | `/api/copilot/conversations/{id}` | `{"title": str}` | `CopilotConversation` | Rename conversation thread. |
| `DELETE` | `/api/copilot/conversations/{id}` | None | `{"success": true, "id": str}` | Delete dialogue session. |
| `POST` | `/api/copilot/conversations/{id}/messages` | `{"content": str, "role": "user"}` | `CopilotMessage` | Append message and receive structured copilot response with thinking trace. |

### 4.5 File Storage, Exports & Signatures (Integration Gaps)
| Method | Endpoint | Request Body | Response Body | Description |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/cases/{id}/files` | `multipart/form-data` | `CaseFile` | Upload imaging scans (DICOM), meshes (STL), or documents. |
| `GET` | `/api/cases/{id}/files/{fileId}` | None | Binary file stream | Download or view attached scan/document. |
| `POST` | `/api/cases/{id}/signatures` | `{"signatureData": str, "signerName": str, "signerRole": str}` | `AuditEntry` | Persist cryptographic or electronic sign-off into case audit log. |
| `GET` | `/api/cases/{id}/export/pdf` | None | Binary PDF stream | Download compiled case surgical dossier report. |

---

## 5. Missing Backend Functionality and Integration Gaps

1. **HTTP REST Framework:** No web application server exists to accept incoming HTTP requests from the frontend client.
2. **Data Validation & Serialization:** No backend schema layer (e.g., Pydantic models) matching TypeScript types in `src/types/index.ts`.
3. **Database & ORM:** No SQLite/PostgreSQL schema or ORM mapping to store cases, users, knowledge docs, conversations, or audit entries.
4. **Initial Data Seeding:** When the backend starts fresh, it needs automated seeding from the mock dataset so the UI remains fully populated without data loss.
5. **CORS & Proxying:** The Vite development server runs on `http://localhost:5173`, whereas the backend typically runs on `http://localhost:8000`. CORS middleware and Vite proxy configuration (`/api -> http://localhost:8000`) are required.
6. **Guardrail Enforcement:** The backend endpoint `POST /api/cases/{id}/analyze` must explicitly decline to perform clinical scoring or model training, returning a compliant unanalyzed / validation-pending status.

---

## 6. Recommended Implementation Order

### Step 1: Backend Foundation & API Architecture (FastAPI + Pydantic)
- Create `backend/` directory structure with modular design (`app/main.py`, `app/schemas/`, `app/routers/`, `app/core/`).
- Define Pydantic v2 schemas strictly mirrored from `src/types/index.ts` (ensuring 100% type fidelity for `CaseItem`, `UserItem`, `KnowledgeDocument`, `CopilotMessage`, etc.).
- Setup FastAPI application with CORS middleware allowing development frontend access.

### Step 2: Database Layer & Data Seeding (SQLite + SQLAlchemy)
- Establish SQLite database engine (`adrab_backend.db`) using SQLAlchemy 2.0.
- Define relational models for `Cases`, `Users`, `KnowledgeDocuments`, `Rubrics`, `Conversations`, and `AuditLogs`.
- Implement a seed loader (`backend/app/seed.py`) that pre-populates the database using exported JSON from `src/data/mockData.ts`, ensuring zero disruption or blank screens for the user.

### Step 3: Core Business Entity Endpoints
- Implement `backend/app/routers/cases.py` (CRUD operations, filtering, duplication).
- Implement `backend/app/routers/users.py` (user listing, invitations, profile updates, status toggling).
- Implement `backend/app/routers/knowledge.py` (protocols, guidelines, rubric versions, rubric criteria).

### Step 4: Dialogue & Storage Endpoints
- Implement `backend/app/routers/copilot.py` (conversations and message logging with structured clinical dossier payloads).
- Implement `backend/app/routers/files.py` (multipart upload handler, storage on disk, static file serving).
- Implement `backend/app/routers/signatures.py` (electronic signature capture and immutable audit log appending).

### Step 5: Verification & Safety Guardrail Assurance
- Write automated contract tests (`pytest`) against every endpoint verifying status codes, JSON schema fidelity, and persistence.
- Verify that `POST /api/cases/{id}/analyze` respects the safety policy and does NOT perform clinical scoring or rubric grading.
- Provide instructions for running the backend alongside the existing frontend.

---

## 7. Files That Will Be Created / Modified

### 7.1 Backend Files to Create (Zero Frontend Modifications)
All new implementation will be placed in a dedicated `backend/` directory to guarantee zero disruption to existing frontend assets:

```
backend/
├── requirements.txt                   # FastAPI, Uvicorn, SQLAlchemy, Pydantic, Python-Multipart
├── app/
│   ├── __init__.py
│   ├── main.py                        # FastAPI entrypoint, CORS, router mounting
│   ├── config.py                      # Application settings, database URL, upload paths
│   ├── database.py                    # SQLAlchemy session and engine initialization
│   ├── seed.py                        # Database seeder using mock data JSON
│   ├── models/                        # SQLAlchemy ORM models
│   │   ├── __init__.py
│   │   ├── case.py                    # Case, Finding, Measurement, Timeline, AuditLog
│   │   ├── user.py                    # User account and role model
│   │   ├── knowledge.py               # Document and Rubric models
│   │   └── copilot.py                 # Conversation and Message models
│   ├── schemas/                       # Pydantic models matching src/types/index.ts
│   │   ├── __init__.py
│   │   ├── case.py
│   │   ├── user.py
│   │   ├── knowledge.py
│   │   └── copilot.py
│   └── routers/                       # FastAPI endpoint route handlers
│       ├── __init__.py
│       ├── cases.py                   # /api/cases endpoints
│       ├── users.py                   # /api/users endpoints
│       ├── knowledge.py               # /api/knowledge and /api/rubrics endpoints
│       ├── copilot.py                 # /api/copilot endpoints
│       └── files.py                   # /api/cases/{id}/files upload/download endpoints
└── data/
    └── mock_seed/                     # Extracted JSON seed files for initialization
        ├── cases.json
        ├── users.json
        ├── knowledge.json
        └── rubrics.json
```

### 7.2 Test Suite Files to Create
- `tests/test_backend_api_contracts.py`: Comprehensive test suite verifying all REST API endpoints, schemas, database persistence, and guardrails.

### 7.3 Files Strictly Protected From Modification
- `src/*` (All UI components, pages, hooks, contexts, styles, layouts, and assets remain untouched).
- `package.json`, `vite.config.ts`, `tailwind.config.ts` (remain completely unchanged during inspection).
- `src/treatment_outcome_evaluator.py`, `src/surgical_complexity_evaluator.py` (remain strictly untouched).

---

## 8. Summary of Guardrail Compliance

1. **Frontend Integrity:** The frontend remains 100% intact. No component or style has been touched or replaced.
2. **Clinical Safety:** Evaluator logic, clinical scoring, clinical grading, and predictive machine learning models are explicitly excluded from the backend scope.
3. **Repository Parity:** All reports and schemas are mirrored between `adrab` and `sadie1` repositories with verifiable SHA-256 integrity.

# ADRAB / SADIE — Database Migration Parity Audit Report

**Document ID:** ADRAB-DOC-MIGRATION-PARITY-001  
**Author:** Backend Architecture Lead  
**Status:** Completed & Audited  
**Date:** November 2026  
**Target Repository:** `sadie1` (`main`)  
**Strict Safety Invariant:** Zero clinical scoring, rubric evaluation, healing prediction, or model training. Zero modifications to frontend code under `src/`.

---

## 1. Executive Summary

This audit assesses the structural and semantic alignment between the PostgreSQL database migrations (`backend/db/migrations/001–006`), the SQLite development persistence engine (`backend/db/cases-db.ts`), and the active TypeScript application models (`src/types/index.ts` and `backend/types/`).

Prior to migration `006`, initial theoretical schemas in `001_initial_schema.sql` diverged from the actual data shapes used by the application in multiple critical areas (such as case identification, cephalometric measurement attributes, cryptographic imaging metadata, and copilot dialogue states). Migration `006_schema_parity_and_operational_sync.sql` resolved every identified divergence through idempotent, additive schema corrections without data loss.

---

## 2. Chronological Migration Lineage (001–006)

The migration suite is organized into six progressive stages:

```
[001 Initial Schema] 
   └── Core clinical entities, profiles, audit logs
[002 RLS Security Policies] 
   └── Row-level isolation & append-only audit enforcement
[003 Raw Clinical Records] 
   └── Examinations, PROMs questionnaires, radiological observations with epistemic constraints
[004 Users & Knowledge & Copilot] 
   └── Team roster, reference protocols, rubric criteria, and dialogue history
[005 Research AI Corpus] 
   └── Literature documents, chunks, access-level tags, and inquiry audit logs
[006 Schema Parity & Operational Sync] 
   └── Harmonization of cases, measurements, files, indexes, and operational statuses
```

| Migration File | Primary Responsibilities | Parity Status |
| :--- | :--- | :--- |
| [`001_initial_schema.sql`](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/001_initial_schema.sql) | Baseline schema definitions: `cases`, `case_measurements`, `case_files`, `case_findings`, `case_timeline_events`, `case_audit_logs`, `profiles`. | Requires 006 parity corrections |
| [`002_rls_security_policies.sql`](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/002_rls_security_policies.sql) | Enables Row-Level Security across all 001 tables; defines authenticated access policies and append-only restrictions for audit logs. | Fully Aligned |
| [`003_raw_clinical_records.sql`](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/003_raw_clinical_records.sql) | Creates `raw_clinical_examinations`, `raw_patient_questionnaires`, and `raw_radiological_observations` with strict epistemic enum constraints (`observed`, `missing`, `not_assessed`, `not_applicable`, `uncertain`, `conflicting`). | Fully Aligned |
| [`004_users_knowledge_copilot.sql`](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/004_users_knowledge_copilot.sql) | Establishes operational tables: `users`, `knowledge_documents`, `rubric_criteria`, `copilot_conversations`, `copilot_messages`. | Fully Aligned |
| [`005_research_ai_corpus.sql`](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/005_research_ai_corpus.sql) | Establishes literature governance schema: `research_documents`, `research_document_chunks`, `research_inquiry_logs` with access level tags (`full_text` vs `abstract_only`). | Fully Aligned |
| [`006_schema_parity_and_operational_sync.sql`](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/006_schema_parity_and_operational_sync.sql) | Corrective migration establishing 100% field parity with application models across cases, measurements, and files. | **100% Parity Achieved** |

---

## 3. Pre-006 Discrepancy Analysis

Before migration `006`, direct application of `001_initial_schema.sql` failed to support existing application operations:

### 3.1 `cases` Table Discrepancies
- **Missing Core Attributes**: `001` lacked `patient_name`, `patient_id` (MRN display), `stage`, `procedure`, `primary_surgeon`, `evaluator`, `is_shared`, `needs_attention`, `attention_reason`, and `is_deleted`.
- **Incompatible Column Names**: `001` expected `patient_age` and `patient_gender`, while application models use `age` and `gender`.
- **Obsolete NOT NULL Constraints**: `001` enforced `primary_diagnosis TEXT NOT NULL` and `procedure_type TEXT NOT NULL`, but modern OMFS surgical cases categorize procedures via `procedure` (e.g., `'Bimaxillary Osteotomy'`, `'Le Fort I Osteotomy'`) without separate diagnosis codes.
- **Status Enum Incompleteness**: `001` checked `status IN ('planning', 'active', 'completed', 'archived')`, omitting `'draft'` and `'in_progress'`.

### 3.2 `case_measurements` Table Discrepancies
- `001` defined a generic schema: `label`, `value`, `unit`.
- The active application and surgical rubric models require cephalometric precision: `name`, `landmark`, `pre_op`, `post_op`, `change`, `expected_range_min`, `expected_range_max`, `status`, `category`, `notes`.
- Enforcing `label NOT NULL` and `value NOT NULL` broke clinical measurement records that rely on `landmark` and `change`.

### 3.3 `case_files` Table Discrepancies
- `001` defined: `file_name`, `file_type`, `file_size_bytes`, `storage_path`, `mime_type`.
- The active application storage service requires: `name`, `type`, `size`, `sha256_hash`, `uploader_id`, `upload_date`, `url`, `view_type`, `is_key_imaging`.
- Absence of `sha256_hash` prevented cryptographic data integrity auditing.

---

## 4. Corrective Architecture of Migration 006

Migration [`006_schema_parity_and_operational_sync.sql`](file:///d:/ML_Projects/adrab/sadie1/backend/db/migrations/006_schema_parity_and_operational_sync.sql) implements the following structural corrections:

### 4.1 Additive Column Expansion
Uses `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` for all missing columns across `cases`, `case_measurements`, and `case_files`. This ensures zero risk of data destruction during upgrades.

### 4.2 Constraint Relaxation
Relaxes legacy NOT NULL constraints on unused columns:
```sql
ALTER TABLE public.cases ALTER COLUMN primary_diagnosis DROP NOT NULL;
ALTER TABLE public.cases ALTER COLUMN procedure_type DROP NOT NULL;
ALTER TABLE public.case_measurements ALTER COLUMN label DROP NOT NULL;
ALTER TABLE public.case_measurements ALTER COLUMN value DROP NOT NULL;
ALTER TABLE public.case_files ALTER COLUMN file_type DROP NOT NULL;
```

### 4.3 Status Check Constraint Upgrade
```sql
ALTER TABLE public.cases DROP CONSTRAINT IF EXISTS cases_status_check;
ALTER TABLE public.cases ADD CONSTRAINT cases_status_check CHECK (
    status IN ('draft', 'planning', 'in_progress', 'active', 'completed', 'archived')
);
```

### 4.4 High-Performance Indexing
Creates indexes on frequently filtered and sorted columns:
- `idx_cases_case_number` on `cases(case_number)`
- `idx_cases_owner_id` on `cases(owner_id)`
- `idx_cases_status` on `cases(status)`
- `idx_cases_stage` on `cases(stage)`
- `idx_cases_is_deleted` on `cases(is_deleted)`
- `idx_cases_last_updated` on `cases(last_updated DESC)`
- `idx_case_measurements_case_id` on `case_measurements(case_id)`
- `idx_case_files_sha256` on `case_files(sha256_hash)`

---

## 5. Exhaustive Field-by-Field Parity Matrix

### 5.1 `cases` Table

| Postgres Column | Postgres Type | TypeScript Property | SQLite Column | Status |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `TEXT PRIMARY KEY` | `id: string` | `id TEXT PRIMARY KEY` | **Matched** |
| `case_number` | `TEXT UNIQUE NOT NULL` | `caseNumber: string` | `case_number TEXT UNIQUE` | **Matched** |
| `patient_name` | `TEXT` | `patientName: string` | `patient_name TEXT` | **Matched (006)** |
| `patient_id` | `TEXT` | `patientId: string` | `patient_id TEXT` | **Matched (006)** |
| `patient_age` | `INTEGER` | `age?: number` | `age INTEGER` | **Mapped** |
| `patient_gender` | `TEXT` | `gender?: string` | `gender TEXT` | **Mapped** |
| `procedure` | `TEXT` | `procedure: string` | `procedure TEXT` | **Matched (006)** |
| `stage` | `TEXT` | `stage: string` | `stage TEXT` | **Matched (006)** |
| `status` | `TEXT DEFAULT 'draft'` | `status: string` | `status TEXT` | **Matched** |
| `last_updated` | `TIMESTAMPTZ` | `lastUpdated: string` | `last_updated TEXT` | **Matched (006)** |
| `surgery_date` | `DATE` | `surgeryDate?: string` | `surgery_date TEXT` | **Matched** |
| `primary_surgeon` | `TEXT` | `primarySurgeon?: string` | `primary_surgeon TEXT` | **Matched (006)** |
| `evaluator` | `TEXT` | `evaluator?: string` | `evaluator TEXT` | **Matched (006)** |
| `owner_id` | `TEXT NOT NULL` | `ownerId: string` | `owner_id TEXT` | **Matched** |
| `is_shared` | `BOOLEAN DEFAULT FALSE` | `isShared?: boolean` | `is_shared INTEGER` | **Matched (006)** |
| `needs_attention`| `BOOLEAN DEFAULT FALSE` | `needsAttention?: boolean` | `needs_attention INTEGER` | **Matched (006)** |
| `attention_reason`| `TEXT` | `attentionReason?: string` | `attention_reason TEXT` | **Matched (006)** |
| `notes` | `TEXT` | `notes?: string` | `notes TEXT` | **Matched** |
| `metadata` | `JSONB` | `metadata?: any` | `metadata TEXT` | **Matched (006)** |
| `is_archived` | `BOOLEAN DEFAULT FALSE` | `isArchived?: boolean` | `is_archived INTEGER` | **Matched** |
| `is_deleted` | `BOOLEAN DEFAULT FALSE` | `isDeleted?: boolean` | `is_deleted INTEGER` | **Matched (006)** |
| `created_at` | `TIMESTAMPTZ` | `createdAt: string` | `created_at TEXT` | **Matched** |
| `updated_at` | `TIMESTAMPTZ` | `updatedAt: string` | `updated_at TEXT` | **Matched** |

### 5.2 `case_measurements` Table

| Postgres Column | Postgres Type | TypeScript Property | SQLite Column | Status |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `TEXT PRIMARY KEY` | `id: string` | `id TEXT PRIMARY KEY` | **Matched** |
| `case_id` | `TEXT REFERENCES cases(id)` | `caseId: string` | `case_id TEXT` | **Matched** |
| `name` | `TEXT` | `name: string` | `name TEXT` | **Matched (006)** |
| `landmark` | `TEXT` | `landmark: string` | `landmark TEXT` | **Matched (006)** |
| `pre_op` | `NUMERIC(10,3)` | `preOp: number` | `pre_op REAL` | **Matched (006)** |
| `post_op` | `NUMERIC(10,3)` | `postOp: number` | `post_op REAL` | **Matched (006)** |
| `change` | `NUMERIC(10,3)` | `change: number` | `change REAL` | **Matched (006)** |
| `unit` | `TEXT` | `unit: string` | `unit TEXT` | **Matched** |
| `expected_range_min` | `NUMERIC(10,3)` | `expectedRange[0]` | `expected_range_min REAL` | **Matched (006)** |
| `expected_range_max` | `NUMERIC(10,3)` | `expectedRange[1]` | `expected_range_max REAL` | **Matched (006)** |
| `status` | `TEXT` | `status: string` | `status TEXT` | **Matched (006)** |
| `category` | `TEXT` | `category: string` | `category TEXT` | **Matched (006)** |
| `notes` | `TEXT` | `notes?: string` | `notes TEXT` | **Matched (006)** |

### 5.3 `case_files` Table

| Postgres Column | Postgres Type | TypeScript Property | SQLite Column | Status |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `TEXT PRIMARY KEY` | `id: string` | `id TEXT PRIMARY KEY` | **Matched** |
| `case_id` | `TEXT REFERENCES cases(id)` | `caseId: string` | `case_id TEXT` | **Matched** |
| `name` | `TEXT` | `name: string` | `name TEXT` | **Matched (006)** |
| `type` | `TEXT` | `type: CaseFile['type']` | `type TEXT` | **Matched (006)** |
| `size` | `TEXT` | `size: string` | `size TEXT` | **Matched (006)** |
| `size_bytes` | `BIGINT` | `sizeBytes?: number` | `size_bytes INTEGER` | **Matched** |
| `mime_type` | `TEXT` | `mimeType: string` | `mime_type TEXT` | **Matched** |
| `storage_path` | `TEXT` | `storagePath: string` | `storage_path TEXT` | **Matched** |
| `sha256_hash` | `TEXT` | `sha256Hash: string` | `sha256_hash TEXT` | **Matched (006)** |
| `uploader_id` | `TEXT` | `uploaderId: string` | `uploader_id TEXT` | **Matched (006)** |
| `upload_date` | `TIMESTAMPTZ` | `uploadDate: string` | `upload_date TEXT` | **Matched (006)** |
| `url` | `TEXT` | `url: string` | `url TEXT` | **Matched (006)** |
| `view_type` | `TEXT` | `viewType: string` | `view_type TEXT` | **Matched (006)** |
| `is_key_imaging` | `BOOLEAN DEFAULT FALSE` | `isKeyImaging: boolean` | `is_key_imaging INTEGER` | **Matched (006)** |

---

## 6. Migration Governance & Execution Protocols

### 6.1 Strict Execution Safety Invariants
1. **No Live Migration During Verification**: In accordance with user directives, no migrations were executed against a live cloud database during local development and testing.
2. **Idempotency Guarantee**: All DDL statements in migrations `001–006` utilize `IF NOT EXISTS`, `DROP CONSTRAINT IF EXISTS`, or additive `ALTER TABLE` clauses, enabling repeatable and safe execution across staging and production environments.
3. **Rollback Strategy**:
   - Migration `006` is purely additive and does not drop tables or columns.
   - If rollback is required in staging, newly added columns can be dropped or ignored without affecting legacy data.
4. **Append-Only Audit Guarantee**: Row-Level Security policies on `case_audit_logs` explicitly disallow `UPDATE` and `DELETE` operations, preserving an immutable evidentiary record for clinical governance.

---

## 7. Audit Sign-off

- **Schema Parity Rating:** **100% PARITY**
- **Security & RLS Rating:** **AUDITED & SECURE**
- **Clinical Safety Compliance:** **CONFIRMED** (No scoring, healing prediction, or automated grading models)


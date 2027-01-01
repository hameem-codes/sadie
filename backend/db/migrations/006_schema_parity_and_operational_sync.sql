-- =============================================================================
-- ADRAB / SADIE Database Migration: 006_schema_parity_and_operational_sync.sql
-- Description: Corrective migration establishing 100% schema parity between
--              initial theoretical schemas and operational TypeScript application models.
-- Dialect: PostgreSQL 15+ (Supabase compatible)
--
-- Safety Invariant:
-- - No clinical scoring, rubric evaluation, or prediction models.
-- - Raw records and operational clinical data only.
-- - Immutable append-only audit trail preserved.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Cases Table Operational Parity
-- -----------------------------------------------------------------------------
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS patient_name TEXT;
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS patient_id TEXT;
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS stage TEXT;
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS procedure TEXT;
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS last_updated TIMESTAMPTZ DEFAULT timezone('utc'::text, now());
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS primary_surgeon TEXT;
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS evaluator TEXT;
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS is_shared BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS needs_attention BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS attention_reason TEXT;
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}'::jsonb;
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT FALSE;

-- Relax legacy columns that do not map to the active domain model
ALTER TABLE public.cases ALTER COLUMN primary_diagnosis DROP NOT NULL;
ALTER TABLE public.cases ALTER COLUMN procedure_type DROP NOT NULL;

-- Update status check constraint to include all operational statuses
ALTER TABLE public.cases DROP CONSTRAINT IF EXISTS cases_status_check;
ALTER TABLE public.cases ADD CONSTRAINT cases_status_check CHECK (
    status IN ('draft', 'planning', 'in_progress', 'active', 'completed', 'archived')
);

-- Operational indexes for query performance
CREATE INDEX IF NOT EXISTS idx_cases_case_number ON public.cases(case_number);
CREATE INDEX IF NOT EXISTS idx_cases_owner_id ON public.cases(owner_id);
CREATE INDEX IF NOT EXISTS idx_cases_status ON public.cases(status);
CREATE INDEX IF NOT EXISTS idx_cases_stage ON public.cases(stage);
CREATE INDEX IF NOT EXISTS idx_cases_is_deleted ON public.cases(is_deleted);
CREATE INDEX IF NOT EXISTS idx_cases_last_updated ON public.cases(last_updated DESC);

-- -----------------------------------------------------------------------------
-- 2. Case Measurements Operational Parity
-- -----------------------------------------------------------------------------
ALTER TABLE public.case_measurements ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE public.case_measurements ADD COLUMN IF NOT EXISTS landmark TEXT;
ALTER TABLE public.case_measurements ADD COLUMN IF NOT EXISTS pre_op NUMERIC(10, 3);
ALTER TABLE public.case_measurements ADD COLUMN IF NOT EXISTS post_op NUMERIC(10, 3);
ALTER TABLE public.case_measurements ADD COLUMN IF NOT EXISTS change NUMERIC(10, 3);
ALTER TABLE public.case_measurements ADD COLUMN IF NOT EXISTS expected_range_min NUMERIC(10, 3);
ALTER TABLE public.case_measurements ADD COLUMN IF NOT EXISTS expected_range_max NUMERIC(10, 3);
ALTER TABLE public.case_measurements ADD COLUMN IF NOT EXISTS status TEXT;
ALTER TABLE public.case_measurements ADD COLUMN IF NOT EXISTS category TEXT;
ALTER TABLE public.case_measurements ADD COLUMN IF NOT EXISTS notes TEXT;

ALTER TABLE public.case_measurements ALTER COLUMN label DROP NOT NULL;
ALTER TABLE public.case_measurements ALTER COLUMN value DROP NOT NULL;
ALTER TABLE public.case_measurements ALTER COLUMN unit DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_case_measurements_case_id ON public.case_measurements(case_id);

-- -----------------------------------------------------------------------------
-- 3. Case Files Operational Parity
-- -----------------------------------------------------------------------------
ALTER TABLE public.case_files ADD COLUMN IF NOT EXISTS type TEXT;
ALTER TABLE public.case_files ADD COLUMN IF NOT EXISTS size TEXT;
ALTER TABLE public.case_files ADD COLUMN IF NOT EXISTS sha256_hash TEXT;
ALTER TABLE public.case_files ADD COLUMN IF NOT EXISTS uploader_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;
ALTER TABLE public.case_files ADD COLUMN IF NOT EXISTS upload_date TIMESTAMPTZ DEFAULT timezone('utc'::text, now());
ALTER TABLE public.case_files ADD COLUMN IF NOT EXISTS url TEXT;
ALTER TABLE public.case_files ADD COLUMN IF NOT EXISTS view_type TEXT;
ALTER TABLE public.case_files ADD COLUMN IF NOT EXISTS is_key_imaging BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.case_files ALTER COLUMN file_type DROP NOT NULL;
ALTER TABLE public.case_files ALTER COLUMN storage_path DROP NOT NULL;
ALTER TABLE public.case_files ALTER COLUMN mime_type DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_case_files_case_id ON public.case_files(case_id);
CREATE INDEX IF NOT EXISTS idx_case_files_sha256 ON public.case_files(sha256_hash);

-- -----------------------------------------------------------------------------
-- 4. Copilot Conversations & Messages Operational Indexes
-- (Tables defined authoritatively in 001_initial_schema.sql with UUID keys)
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_copilot_messages_convo ON public.copilot_messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_copilot_convos_owner ON public.copilot_conversations(owner_id);

-- -----------------------------------------------------------------------------
-- 5. Row-Level Security Verification (Policies defined in 002_rls_security_policies.sql)
-- -----------------------------------------------------------------------------
ALTER TABLE public.cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.case_measurements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.case_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.case_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.copilot_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.copilot_messages ENABLE ROW LEVEL SECURITY;


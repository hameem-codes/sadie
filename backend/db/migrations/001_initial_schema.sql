-- =============================================================================
-- ADRAB / SADIE Database Migration: 001_initial_schema.sql
-- Description: Core relational schema for cases, profiles, audit trails, and clinical entities.
-- Dialect: PostgreSQL 15+ (Supabase compatible)
-- =============================================================================

-- Enable UUID extension if not already present
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. Profiles (Extends auth.users)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (
        role IN (
            'Chief Surgeon',
            'Attending Surgeon',
            'Fellow',
            'Senior Resident',
            'Junior Resident',
            'Resident',
            'Radiologist',
            'Oral Radiologist',
            'Clinical Research Coordinator',
            'Data Administrator',
            'Administrator'
        )
    ),
    status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Invited', 'Suspended')),
    department TEXT DEFAULT 'Craniofacial Surgery',
    cases_count INTEGER NOT NULL DEFAULT 0,
    last_active TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    avatar_url TEXT,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- -----------------------------------------------------------------------------
-- 2. Surgical Cases
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cases (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    case_number TEXT NOT NULL UNIQUE,
    mrn_hash TEXT, -- One-way pseudonymized SHA-256 MRN hash for HIPAA/GDPR privacy
    patient_age INTEGER CHECK (patient_age >= 0 AND patient_age <= 130),
    patient_gender TEXT CHECK (patient_gender IN ('Male', 'Female', 'Other', 'Unknown')),
    primary_diagnosis TEXT NOT NULL,
    procedure_type TEXT NOT NULL,
    injury_date DATE,
    surgery_date DATE,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (
        status IN (
            'draft',
            'preop_planning',
            'in_surgery',
            'postop_review',
            'analyzed',
            'completed',
            'archived'
        )
    ),
    urgency TEXT NOT NULL DEFAULT 'routine' CHECK (
        urgency IN ('routine', 'urgent', 'emergent')
    ),
    owner_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    clinical_notes TEXT,
    notes TEXT,
    is_archived BOOLEAN NOT NULL DEFAULT FALSE,
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- -----------------------------------------------------------------------------
-- 3. Case Findings (Diagnostic / Anatomical Observations)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.case_findings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    region TEXT NOT NULL,
    confidence NUMERIC(4, 3) CHECK (confidence >= 0.0 AND confidence <= 1.0),
    severity TEXT CHECK (severity IN ('mild', 'moderate', 'severe', 'critical')),
    description TEXT,
    status TEXT NOT NULL DEFAULT 'observed' CHECK (status IN ('observed', 'verified', 'refuted', 'resolved')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- -----------------------------------------------------------------------------
-- 4. Case Measurements (Quantitative Anatomical Metrics)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.case_measurements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    value NUMERIC(10, 3) NOT NULL,
    unit TEXT NOT NULL,
    reference_range TEXT,
    flag TEXT CHECK (flag IN ('normal', 'low', 'high', 'critical')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- -----------------------------------------------------------------------------
-- 5. Case Timeline Events (Chronological Surgical Journey)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.case_timeline_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    event_date TIMESTAMPTZ NOT NULL,
    phase TEXT NOT NULL CHECK (
        phase IN ('pre_injury', 'acute', 'pre_op', 'intra_op', 'post_op', 'long_term')
    ),
    event_type TEXT NOT NULL,
    description TEXT,
    author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- -----------------------------------------------------------------------------
-- 6. Case Files (DICOM Series, 3D STLs, Clinical Photos, PDF Reports)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.case_files (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    file_type TEXT NOT NULL CHECK (
        file_type IN ('dicom', 'mesh_stl', 'mesh_obj', 'photograph', 'report_pdf', 'other')
    ),
    size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
    storage_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    uploaded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- -----------------------------------------------------------------------------
-- 7. Case Audit Logs (Immutable Clinical Governance Trail)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.case_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id UUID REFERENCES public.cases(id) ON DELETE CASCADE,
    user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    details JSONB DEFAULT '{}'::jsonb,
    ip_address INET,
    user_agent TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- -----------------------------------------------------------------------------
-- 8. Clinical Knowledge Documents (Protocols, Literature, References)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.knowledge_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    category TEXT NOT NULL CHECK (
        category IN (
            'protocol', 'literature', 'guideline', 'rubric_specification', 'case_study',
            'Clinical Rubrics', 'Cephalometrics', 'Imaging Protocols', 'Surgical Guides', 'Quality Standards'
        )
    ),
    source TEXT NOT NULL DEFAULT 'SADIE Clinical Repository',
    version TEXT NOT NULL DEFAULT '1.0',
    last_updated TEXT,
    pages INTEGER NOT NULL DEFAULT 1,
    author TEXT,
    summary TEXT,
    download_url TEXT,
    content_markdown TEXT,
    file_url TEXT,
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- -----------------------------------------------------------------------------
-- 9. Reference Rubric Criteria (Catalog Only — No Automated Scoring)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rubric_criteria (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code TEXT NOT NULL UNIQUE,
    domain TEXT NOT NULL,
    title TEXT NOT NULL,
    weight REAL NOT NULL DEFAULT 1.0,
    target_range TEXT,
    tolerance_mm REAL,
    description TEXT NOT NULL,
    evidence_level TEXT,
    updated_in_version TEXT NOT NULL DEFAULT 'candidate_v1',
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- -----------------------------------------------------------------------------
-- 10. Copilot Dialogue Sessions & Messages
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.copilot_conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    case_id UUID REFERENCES public.cases(id) ON DELETE SET NULL,
    case_name TEXT,
    title TEXT NOT NULL DEFAULT 'New Clinical Consultation',
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE TABLE IF NOT EXISTS public.copilot_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES public.copilot_conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
    content TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    user_name TEXT,
    user_role TEXT,
    case_context_id UUID,
    thinking_trace_json TEXT,
    clinical_dossier_json TEXT,
    sources_json TEXT,
    nested_card_json TEXT,
    suggestions_json TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- -----------------------------------------------------------------------------
-- Performance Indexes
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_cases_owner ON public.cases(owner_id);
CREATE INDEX IF NOT EXISTS idx_cases_status ON public.cases(status);
CREATE INDEX IF NOT EXISTS idx_cases_created ON public.cases(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_case_findings_case ON public.case_findings(case_id);
CREATE INDEX IF NOT EXISTS idx_case_measurements_case ON public.case_measurements(case_id);
CREATE INDEX IF NOT EXISTS idx_case_timeline_case ON public.case_timeline_events(case_id);
CREATE INDEX IF NOT EXISTS idx_case_files_case ON public.case_files(case_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_case ON public.case_audit_logs(case_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON public.case_audit_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_copilot_messages_convo ON public.copilot_messages(conversation_id);


-- ====================================================================
-- ADRAB / SADIE Database Migration: 005_research_ai_corpus.sql
-- Supports persistent storage for:
-- 1. Research Documents (Books, Journals, Guidelines, Reviews)
-- 2. Document Chunks & Sections with Page Tracking
-- 3. Access Level Classification (Full-Text vs Abstract-Only)
-- 4. Research Inquiry Audit Logs
--
-- Safety Invariant:
-- Non-clinical research literature retrieval only.
-- Absolutely NO clinical evaluation, rubric scoring, or predictions.
-- ====================================================================

CREATE TABLE IF NOT EXISTS research_documents (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    authors_json TEXT NOT NULL DEFAULT '[]',
    publication_details_json TEXT NOT NULL DEFAULT '{}',
    document_type TEXT NOT NULL CHECK (document_type IN (
        'book',
        'journal_article',
        'consensus_guideline',
        'systematic_review',
        'trial_report'
    )),
    access_level TEXT NOT NULL CHECK (access_level IN ('full_text', 'abstract_only')),
    verification_status TEXT NOT NULL CHECK (verification_status IN ('approved', 'in_review', 'rejected', 'retracted')),
    approved_for_ai INTEGER NOT NULL DEFAULT 0,
    file_path TEXT,
    abstract_text TEXT,
    governance_notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_research_docs_ai ON research_documents(approved_for_ai);
CREATE INDEX IF NOT EXISTS idx_research_docs_access ON research_documents(access_level);
CREATE INDEX IF NOT EXISTS idx_research_docs_verif ON research_documents(verification_status);
CREATE INDEX IF NOT EXISTS idx_research_docs_type ON research_documents(document_type);

CREATE TABLE IF NOT EXISTS research_document_chunks (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL REFERENCES research_documents(id) ON DELETE CASCADE,
    section_title TEXT NOT NULL,
    page_start TEXT,
    page_end TEXT,
    content TEXT NOT NULL,
    keywords_json TEXT NOT NULL DEFAULT '[]',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_research_chunks_doc ON research_document_chunks(document_id);

CREATE TABLE IF NOT EXISTS research_inquiry_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    query_text TEXT NOT NULL,
    evidence_found INTEGER NOT NULL,
    citation_count INTEGER NOT NULL,
    citations_json TEXT NOT NULL DEFAULT '[]',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_research_inq_created ON research_inquiry_logs(created_at);

-- ====================================================================
-- Row-Level Security (RLS) for Research Corpus Governance
-- ====================================================================
ALTER TABLE public.research_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.research_document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.research_inquiry_logs ENABLE ROW LEVEL SECURITY;

-- Approved research documents are readable by authenticated clinical staff;
-- unapproved/retracted documents are visible only to Data Administrators.
CREATE POLICY "research_docs_select_approved_or_admin"
    ON public.research_documents
    FOR SELECT
    TO authenticated
    USING (
        (approved_for_ai = 1 AND verification_status = 'approved')
        OR public.is_data_admin()
    );

CREATE POLICY "research_docs_admin_manage"
    ON public.research_documents
    FOR ALL
    TO authenticated
    USING (public.is_data_admin())
    WITH CHECK (public.is_data_admin());

-- Chunks inherit governance gate from parent research_documents
CREATE POLICY "research_chunks_select_approved_or_admin"
    ON public.research_document_chunks
    FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.research_documents d
            WHERE d.id = research_document_chunks.document_id
              AND d.approved_for_ai = 1
              AND d.verification_status = 'approved'
        )
        OR public.is_data_admin()
    );

CREATE POLICY "research_chunks_admin_manage"
    ON public.research_document_chunks
    FOR ALL
    TO authenticated
    USING (public.is_data_admin())
    WITH CHECK (public.is_data_admin());

-- Inquiry audit logs: users see only their own queries; Data Admins see all
CREATE POLICY "research_inquiry_logs_select_own_or_admin"
    ON public.research_inquiry_logs
    FOR SELECT
    TO authenticated
    USING (user_id = auth.uid()::text OR public.is_data_admin());

CREATE POLICY "research_inquiry_logs_insert_own"
    ON public.research_inquiry_logs
    FOR INSERT
    TO authenticated
    WITH CHECK (user_id = auth.uid()::text);


-- ====================================================================
-- ADRAB / SADIE Database Migration: 004_users_knowledge_copilot.sql
-- Dialect: PostgreSQL 15+ (Supabase compatible)
--
-- Reconciled Operational Extensions:
-- - Uses public.profiles (001) as the single authoritative user/identity table.
-- - Adds rubric_versions catalog table and operational indexes for
--   knowledge_documents, rubric_criteria, copilot_conversations, and copilot_messages
--   (all defined authoritatively in 001_initial_schema.sql with UUID keys).
--
-- Safety Invariant:
-- No clinical evaluation, rubric scoring, or prediction calculations.
-- ====================================================================

-- 1. Authoritative Identity Indexes on public.profiles
CREATE INDEX IF NOT EXISTS idx_profiles_email ON public.profiles(email);
CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_status ON public.profiles(status);

-- 2. Knowledge Documents Operational Index
CREATE INDEX IF NOT EXISTS idx_knowledge_docs_category ON public.knowledge_documents(category);

-- 3. Rubric Criteria Operational Indexes
CREATE INDEX IF NOT EXISTS idx_rubric_criteria_code ON public.rubric_criteria(code);
CREATE INDEX IF NOT EXISTS idx_rubric_criteria_domain ON public.rubric_criteria(domain);

-- 4. Rubric Versions Table (Reference Metadata Only)
CREATE TABLE IF NOT EXISTS public.rubric_versions (
    version TEXT PRIMARY KEY,
    release_date TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active', 'archived')),
    changelog_json TEXT NOT NULL DEFAULT '[]',
    reviewed_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.rubric_versions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "rubric_versions_select_all"
    ON public.rubric_versions FOR SELECT TO authenticated USING (TRUE);
CREATE POLICY "rubric_versions_admin_manage"
    ON public.rubric_versions FOR ALL TO authenticated
    USING (public.is_data_admin()) WITH CHECK (public.is_data_admin());

-- 5. Copilot Operational Indexes
CREATE INDEX IF NOT EXISTS idx_copilot_convos_case ON public.copilot_conversations(case_id);
CREATE INDEX IF NOT EXISTS idx_copilot_convos_owner ON public.copilot_conversations(owner_id);
CREATE INDEX IF NOT EXISTS idx_copilot_msgs_created ON public.copilot_messages(created_at);

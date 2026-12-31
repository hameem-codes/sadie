-- =============================================================================
-- ADRAB / SADIE Database Migration: 002_rls_security_policies.sql
-- Description: Row-Level Security (RLS) policies, clinical role authorization,
--              and immutable audit trail protections.
-- Dialect: PostgreSQL 15+ (Supabase compatible)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Enable Row-Level Security on All Tables
-- -----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.case_findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.case_measurements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.case_timeline_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.case_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.case_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rubric_criteria ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.copilot_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.copilot_messages ENABLE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------------------
-- 2. Security Helper Functions
-- -----------------------------------------------------------------------------

-- Get clinical role of the requesting user from profiles table
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT role FROM public.profiles WHERE id = auth.uid() AND active = TRUE;
$$;

-- Check if requesting user is a Data Administrator
CREATE OR REPLACE FUNCTION public.is_data_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid()
          AND role = 'Data Administrator'
          AND active = TRUE
    );
$$;

-- Check if requesting user has surgical authorization
CREATE OR REPLACE FUNCTION public.is_surgical_staff()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid()
          AND role IN ('Chief Surgeon', 'Attending Surgeon', 'Fellow', 'Senior Resident')
          AND active = TRUE
    );
$$;

-- -----------------------------------------------------------------------------
-- 3. Profiles Policies
-- -----------------------------------------------------------------------------
-- Any authenticated user can read active profiles (for collaboration & team listing)
CREATE POLICY "profiles_select_authenticated"
    ON public.profiles
    FOR SELECT
    TO authenticated
    USING (active = TRUE);

-- Users can update their own profile; Data Admins can update any profile
CREATE POLICY "profiles_update_self_or_admin"
    ON public.profiles
    FOR UPDATE
    TO authenticated
    USING (id = auth.uid() OR public.is_data_admin())
    WITH CHECK (id = auth.uid() OR public.is_data_admin());

-- -----------------------------------------------------------------------------
-- 4. Cases Policies
-- -----------------------------------------------------------------------------
-- All authenticated clinical staff can view cases
CREATE POLICY "cases_select_clinical_staff"
    ON public.cases
    FOR SELECT
    TO authenticated
    USING (TRUE);

-- Only authorized surgical staff or Data Admins can create new cases
CREATE POLICY "cases_insert_surgical_staff"
    ON public.cases
    FOR INSERT
    TO authenticated
    WITH CHECK (public.is_surgical_staff() OR public.is_data_admin());

-- Case owner, surgical staff, or Data Admins can update cases
CREATE POLICY "cases_update_authorized_staff"
    ON public.cases
    FOR UPDATE
    TO authenticated
    USING (owner_id = auth.uid() OR public.is_surgical_staff() OR public.is_data_admin())
    WITH CHECK (owner_id = auth.uid() OR public.is_surgical_staff() OR public.is_data_admin());

-- Only Chief Surgeon or Data Administrator can delete cases
CREATE POLICY "cases_delete_leadership_only"
    ON public.cases
    FOR DELETE
    TO authenticated
    USING (
        public.is_data_admin() OR
        EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid() AND role = 'Chief Surgeon' AND active = TRUE
        )
    );

-- -----------------------------------------------------------------------------
-- 5. Case Findings, Measurements, Timeline Events & Files Policies
-- -----------------------------------------------------------------------------
CREATE POLICY "case_findings_select" ON public.case_findings FOR SELECT TO authenticated USING (TRUE);
CREATE POLICY "case_findings_insert" ON public.case_findings FOR INSERT TO authenticated WITH CHECK (TRUE);
CREATE POLICY "case_findings_update" ON public.case_findings FOR UPDATE TO authenticated USING (TRUE);
CREATE POLICY "case_findings_delete" ON public.case_findings FOR DELETE TO authenticated USING (public.is_surgical_staff() OR public.is_data_admin());

CREATE POLICY "case_measurements_select" ON public.case_measurements FOR SELECT TO authenticated USING (TRUE);
CREATE POLICY "case_measurements_insert" ON public.case_measurements FOR INSERT TO authenticated WITH CHECK (TRUE);
CREATE POLICY "case_measurements_update" ON public.case_measurements FOR UPDATE TO authenticated USING (TRUE);
CREATE POLICY "case_measurements_delete" ON public.case_measurements FOR DELETE TO authenticated USING (public.is_surgical_staff() OR public.is_data_admin());

CREATE POLICY "case_timeline_select" ON public.case_timeline_events FOR SELECT TO authenticated USING (TRUE);
CREATE POLICY "case_timeline_insert" ON public.case_timeline_events FOR INSERT TO authenticated WITH CHECK (TRUE);
CREATE POLICY "case_timeline_update" ON public.case_timeline_events FOR UPDATE TO authenticated USING (TRUE);
CREATE POLICY "case_timeline_delete" ON public.case_timeline_events FOR DELETE TO authenticated USING (public.is_surgical_staff() OR public.is_data_admin());

CREATE POLICY "case_files_select" ON public.case_files FOR SELECT TO authenticated USING (TRUE);
CREATE POLICY "case_files_insert" ON public.case_files FOR INSERT TO authenticated WITH CHECK (TRUE);
CREATE POLICY "case_files_delete" ON public.case_files FOR DELETE TO authenticated USING (public.is_surgical_staff() OR public.is_data_admin());

-- -----------------------------------------------------------------------------
-- 6. Case Audit Logs Policies (IMMUTABLE AUDIT TRAIL)
-- -----------------------------------------------------------------------------
-- Audit logs can be viewed by leadership (Chief Surgeon, Attending Surgeon) or Data Administrators
CREATE POLICY "audit_logs_select_leadership"
    ON public.case_audit_logs
    FOR SELECT
    TO authenticated
    USING (
        public.is_data_admin() OR
        EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid()
              AND role IN ('Chief Surgeon', 'Attending Surgeon')
              AND active = TRUE
        )
    );

-- Any authenticated user (or service role) can append to audit logs
CREATE POLICY "audit_logs_insert_append_only"
    ON public.case_audit_logs
    FOR INSERT
    TO authenticated
    WITH CHECK (TRUE);

-- CRITICAL AUDIT SECURITY:
-- NO UPDATE POLICY AND NO DELETE POLICY ARE DEFINED FOR case_audit_logs.
-- Under PostgreSQL Row-Level Security, omitting UPDATE and DELETE policies
-- guarantees that audit log records CANNOT be modified or deleted by any authenticated user.

-- -----------------------------------------------------------------------------
-- 7. Knowledge Documents & Rubric Criteria (Read-Only Reference)
-- -----------------------------------------------------------------------------
CREATE POLICY "knowledge_select_all" ON public.knowledge_documents FOR SELECT TO authenticated USING (TRUE);
CREATE POLICY "knowledge_admin_manage" ON public.knowledge_documents FOR ALL TO authenticated USING (public.is_data_admin()) WITH CHECK (public.is_data_admin());

CREATE POLICY "rubric_select_all" ON public.rubric_criteria FOR SELECT TO authenticated USING (TRUE);
CREATE POLICY "rubric_admin_manage" ON public.rubric_criteria FOR ALL TO authenticated USING (public.is_data_admin()) WITH CHECK (public.is_data_admin());

-- -----------------------------------------------------------------------------
-- 8. Copilot Conversations & Messages (Private to User)
-- -----------------------------------------------------------------------------
CREATE POLICY "copilot_conversations_user_isolation"
    ON public.copilot_conversations
    FOR ALL
    TO authenticated
    USING (owner_id = auth.uid())
    WITH CHECK (owner_id = auth.uid());

CREATE POLICY "copilot_messages_user_isolation"
    ON public.copilot_messages
    FOR ALL
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.copilot_conversations c
            WHERE c.id = copilot_messages.conversation_id
              AND c.owner_id = auth.uid()
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.copilot_conversations c
            WHERE c.id = copilot_messages.conversation_id
              AND c.owner_id = auth.uid()
        )
    );


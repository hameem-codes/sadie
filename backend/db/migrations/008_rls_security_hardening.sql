-- =============================================================================
-- ADRAB / SADIE Database Migration: 008_rls_security_hardening.sql
-- Description: Additive Row-Level Security (RLS) hardening eliminating all
--              permissive USING (TRUE) / WITH CHECK (TRUE) policies on
--              clinical, case, file, upload-session, and audit tables.
-- Dialect: PostgreSQL 15+ (Supabase compatible)
--
-- Safety Invariants:
-- - Additive & idempotent (preserves migrations 001-007 and existing data).
-- - Non-recursive SECURITY DEFINER helpers with locked search_path = public.
-- - Uses stable auth.uid() and explicit case ownership / team membership IDs.
-- - Preserves immutable append-only case_audit_logs (no UPDATE or DELETE).
-- - Preserves research corpus governance (PAP-001..PAP-014 remain gated).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Explicit Case Team Membership & Surgeon Assignment Columns
-- -----------------------------------------------------------------------------
ALTER TABLE public.cases
    ADD COLUMN IF NOT EXISTS primary_surgeon_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_cases_primary_surgeon_id ON public.cases(primary_surgeon_id);

CREATE TABLE IF NOT EXISTS public.case_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    access_level TEXT NOT NULL DEFAULT 'viewer' CHECK (access_level IN ('viewer', 'editor', 'lead')),
    added_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    UNIQUE (case_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_case_members_case_id ON public.case_members(case_id);
CREATE INDEX IF NOT EXISTS idx_case_members_user_id ON public.case_members(user_id);

ALTER TABLE public.case_members ENABLE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------------------
-- 2. Non-Recursive Security Helper Functions (Locked search_path = public)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid()
          AND active = TRUE
    );
$$;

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
          AND role IN ('Data Administrator', 'Administrator')
          AND active = TRUE
    );
$$;

CREATE OR REPLACE FUNCTION public.is_chief_surgeon()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid()
          AND role = 'Chief Surgeon'
          AND active = TRUE
    );
$$;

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

-- Case read authorization: owner, assigned primary surgeon, explicit team member,
-- unit-shared cases (is_shared = TRUE), Chief Surgeon, or Data Administrator.
CREATE OR REPLACE FUNCTION public.can_access_case(p_case_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.cases c
        WHERE c.id = p_case_id
          AND COALESCE(c.is_deleted, FALSE) = FALSE
          AND (
            public.is_data_admin()
            OR public.is_chief_surgeon()
            OR c.owner_id = auth.uid()
            OR c.primary_surgeon_id = auth.uid()
            OR c.is_shared = TRUE
            OR EXISTS (
                SELECT 1 FROM public.case_members m
                WHERE m.case_id = c.id
                  AND m.user_id = auth.uid()
            )
          )
    );
$$;

-- Case write/edit authorization: owner, assigned primary surgeon, explicit
-- editor/lead team member, Chief Surgeon, or Data Administrator.
-- NOTE: is_shared = TRUE grants read visibility only, not edit permissions.
CREATE OR REPLACE FUNCTION public.can_edit_case(p_case_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.cases c
        WHERE c.id = p_case_id
          AND COALESCE(c.is_deleted, FALSE) = FALSE
          AND (
            public.is_data_admin()
            OR public.is_chief_surgeon()
            OR c.owner_id = auth.uid()
            OR c.primary_surgeon_id = auth.uid()
            OR EXISTS (
                SELECT 1 FROM public.case_members m
                WHERE m.case_id = c.id
                  AND m.user_id = auth.uid()
                  AND m.access_level IN ('editor', 'lead')
            )
          )
    );
$$;

-- -----------------------------------------------------------------------------
-- 3. Prevent Non-Admin Privilege Escalation on public.profiles
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_profile_privilege_escalation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF auth.uid() IS NOT NULL AND NOT public.is_data_admin() THEN
        IF NEW.id IS DISTINCT FROM OLD.id
           OR NEW.email IS DISTINCT FROM OLD.email
           OR NEW.role IS DISTINCT FROM OLD.role
           OR NEW.active IS DISTINCT FROM OLD.active
           OR NEW.status IS DISTINCT FROM OLD.status
           OR NEW.cases_count IS DISTINCT FROM OLD.cases_count THEN
            RAISE EXCEPTION 'Only Data Administrators may modify profile id, email, role, active, status, or cases_count.'
                USING ERRCODE = '42501';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_prevent_escalation ON public.profiles;
CREATE TRIGGER trg_profiles_prevent_escalation
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_profile_privilege_escalation();

-- Replace/harden public.profiles policies (non-recursive)
DROP POLICY IF EXISTS "profiles_select_authenticated" ON public.profiles;
DROP POLICY IF EXISTS "profiles_update_self_or_admin" ON public.profiles;
DROP POLICY IF EXISTS "profiles_insert_admin_only" ON public.profiles;
DROP POLICY IF EXISTS "profiles_delete_admin_only" ON public.profiles;

CREATE POLICY "profiles_select_authenticated"
    ON public.profiles
    FOR SELECT
    TO authenticated
    USING (
        public.is_data_admin()
        OR id = auth.uid()
        OR (active = TRUE AND public.is_active_user())
    );

CREATE POLICY "profiles_update_self_or_admin"
    ON public.profiles
    FOR UPDATE
    TO authenticated
    USING (public.is_data_admin() OR (id = auth.uid() AND active = TRUE))
    WITH CHECK (public.is_data_admin() OR (id = auth.uid() AND active = TRUE));

CREATE POLICY "profiles_insert_admin_only"
    ON public.profiles
    FOR INSERT
    TO authenticated
    WITH CHECK (public.is_data_admin());

CREATE POLICY "profiles_delete_admin_only"
    ON public.profiles
    FOR DELETE
    TO authenticated
    USING (public.is_data_admin());

-- -----------------------------------------------------------------------------
-- 4. Replace Permissive Policies on public.cases
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "cases_select_clinical_staff" ON public.cases;
DROP POLICY IF EXISTS "cases_insert_surgical_staff" ON public.cases;
DROP POLICY IF EXISTS "cases_update_authorized_staff" ON public.cases;
DROP POLICY IF EXISTS "cases_delete_leadership_only" ON public.cases;

CREATE POLICY "cases_select_authorized"
    ON public.cases
    FOR SELECT
    TO authenticated
    USING (public.can_access_case(id));

CREATE POLICY "cases_insert_surgical_staff"
    ON public.cases
    FOR INSERT
    TO authenticated
    WITH CHECK (
        (public.is_surgical_staff() OR public.is_data_admin())
        AND (owner_id = auth.uid() OR public.is_data_admin())
    );

CREATE POLICY "cases_update_authorized"
    ON public.cases
    FOR UPDATE
    TO authenticated
    USING (public.can_edit_case(id))
    WITH CHECK (public.can_edit_case(id));

CREATE POLICY "cases_delete_authorized"
    ON public.cases
    FOR DELETE
    TO authenticated
    USING (
        public.is_data_admin()
        OR public.is_chief_surgeon()
        OR owner_id = auth.uid()
    );

-- -----------------------------------------------------------------------------
-- 5. Policies for public.case_members
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "case_members_select_authorized" ON public.case_members;
DROP POLICY IF EXISTS "case_members_manage_authorized" ON public.case_members;

CREATE POLICY "case_members_select_authorized"
    ON public.case_members
    FOR SELECT
    TO authenticated
    USING (public.can_access_case(case_id));

CREATE POLICY "case_members_manage_authorized"
    ON public.case_members
    FOR ALL
    TO authenticated
    USING (public.can_edit_case(case_id))
    WITH CHECK (public.can_edit_case(case_id));

-- -----------------------------------------------------------------------------
-- 6. Replace Permissive Policies on Case Child Tables (002)
-- -----------------------------------------------------------------------------
-- case_findings
DROP POLICY IF EXISTS "case_findings_select" ON public.case_findings;
DROP POLICY IF EXISTS "case_findings_insert" ON public.case_findings;
DROP POLICY IF EXISTS "case_findings_update" ON public.case_findings;
DROP POLICY IF EXISTS "case_findings_delete" ON public.case_findings;

CREATE POLICY "case_findings_select_authorized"
    ON public.case_findings FOR SELECT TO authenticated
    USING (public.can_access_case(case_id));

CREATE POLICY "case_findings_insert_authorized"
    ON public.case_findings FOR INSERT TO authenticated
    WITH CHECK (public.can_edit_case(case_id));

CREATE POLICY "case_findings_update_authorized"
    ON public.case_findings FOR UPDATE TO authenticated
    USING (public.can_edit_case(case_id))
    WITH CHECK (public.can_edit_case(case_id));

CREATE POLICY "case_findings_delete_authorized"
    ON public.case_findings FOR DELETE TO authenticated
    USING (public.can_edit_case(case_id));

-- case_measurements
DROP POLICY IF EXISTS "case_measurements_select" ON public.case_measurements;
DROP POLICY IF EXISTS "case_measurements_insert" ON public.case_measurements;
DROP POLICY IF EXISTS "case_measurements_update" ON public.case_measurements;
DROP POLICY IF EXISTS "case_measurements_delete" ON public.case_measurements;

CREATE POLICY "case_measurements_select_authorized"
    ON public.case_measurements FOR SELECT TO authenticated
    USING (public.can_access_case(case_id));

CREATE POLICY "case_measurements_insert_authorized"
    ON public.case_measurements FOR INSERT TO authenticated
    WITH CHECK (public.can_edit_case(case_id));

CREATE POLICY "case_measurements_update_authorized"
    ON public.case_measurements FOR UPDATE TO authenticated
    USING (public.can_edit_case(case_id))
    WITH CHECK (public.can_edit_case(case_id));

CREATE POLICY "case_measurements_delete_authorized"
    ON public.case_measurements FOR DELETE TO authenticated
    USING (public.can_edit_case(case_id));

-- case_timeline_events
DROP POLICY IF EXISTS "case_timeline_select" ON public.case_timeline_events;
DROP POLICY IF EXISTS "case_timeline_insert" ON public.case_timeline_events;
DROP POLICY IF EXISTS "case_timeline_update" ON public.case_timeline_events;
DROP POLICY IF EXISTS "case_timeline_delete" ON public.case_timeline_events;

CREATE POLICY "case_timeline_select_authorized"
    ON public.case_timeline_events FOR SELECT TO authenticated
    USING (public.can_access_case(case_id));

CREATE POLICY "case_timeline_insert_authorized"
    ON public.case_timeline_events FOR INSERT TO authenticated
    WITH CHECK (
        public.can_edit_case(case_id)
        AND (author_id IS NULL OR author_id = auth.uid() OR public.is_data_admin())
    );

CREATE POLICY "case_timeline_update_authorized"
    ON public.case_timeline_events FOR UPDATE TO authenticated
    USING (public.can_edit_case(case_id))
    WITH CHECK (public.can_edit_case(case_id));

CREATE POLICY "case_timeline_delete_authorized"
    ON public.case_timeline_events FOR DELETE TO authenticated
    USING (public.can_edit_case(case_id));

-- case_files
DROP POLICY IF EXISTS "case_files_select" ON public.case_files;
DROP POLICY IF EXISTS "case_files_insert" ON public.case_files;
DROP POLICY IF EXISTS "case_files_delete" ON public.case_files;

CREATE POLICY "case_files_select_authorized"
    ON public.case_files FOR SELECT TO authenticated
    USING (public.can_access_case(case_id));

CREATE POLICY "case_files_insert_authorized"
    ON public.case_files FOR INSERT TO authenticated
    WITH CHECK (
        public.can_edit_case(case_id)
        AND (
            (
                (uploader_id IS NULL OR uploader_id = auth.uid())
                AND (uploaded_by IS NULL OR uploaded_by = auth.uid())
            )
            OR public.is_data_admin()
        )
    );

CREATE POLICY "case_files_delete_authorized"
    ON public.case_files FOR DELETE TO authenticated
    USING (public.can_edit_case(case_id));

-- case_audit_logs (preserve append-only: no UPDATE or DELETE policies)
DROP POLICY IF EXISTS "audit_logs_select_leadership" ON public.case_audit_logs;
DROP POLICY IF EXISTS "audit_logs_select_authorized" ON public.case_audit_logs;
DROP POLICY IF EXISTS "audit_logs_insert_append_only" ON public.case_audit_logs;

CREATE POLICY "audit_logs_select_authorized"
    ON public.case_audit_logs
    FOR SELECT
    TO authenticated
    USING (
        public.is_data_admin()
        OR public.is_chief_surgeon()
        OR (public.can_access_case(case_id) AND public.is_surgical_staff())
    );

CREATE POLICY "audit_logs_insert_append_only"
    ON public.case_audit_logs
    FOR INSERT
    TO authenticated
    WITH CHECK (
        (user_id = auth.uid() AND public.can_access_case(case_id))
        OR public.is_data_admin()
    );

-- -----------------------------------------------------------------------------
-- 7. Replace Permissive Policies on Raw Clinical Record Tables (003)
-- -----------------------------------------------------------------------------
-- raw_clinical_examinations
DROP POLICY IF EXISTS "raw_exams_select" ON public.raw_clinical_examinations;
DROP POLICY IF EXISTS "raw_exams_insert" ON public.raw_clinical_examinations;

CREATE POLICY "raw_exams_select_authorized"
    ON public.raw_clinical_examinations FOR SELECT TO authenticated
    USING (public.can_access_case(case_id));

CREATE POLICY "raw_exams_insert_authorized"
    ON public.raw_clinical_examinations FOR INSERT TO authenticated
    WITH CHECK (
        public.can_edit_case(case_id)
        AND (examiner_id = auth.uid() OR public.is_data_admin())
    );

-- raw_patient_questionnaires
DROP POLICY IF EXISTS "raw_quest_select" ON public.raw_patient_questionnaires;
DROP POLICY IF EXISTS "raw_quest_insert" ON public.raw_patient_questionnaires;

CREATE POLICY "raw_quest_select_authorized"
    ON public.raw_patient_questionnaires FOR SELECT TO authenticated
    USING (public.can_access_case(case_id));

CREATE POLICY "raw_quest_insert_authorized"
    ON public.raw_patient_questionnaires FOR INSERT TO authenticated
    WITH CHECK (
        public.can_edit_case(case_id)
        AND (recorded_by = auth.uid() OR public.is_data_admin())
    );

-- raw_radiological_observations
DROP POLICY IF EXISTS "raw_rad_select" ON public.raw_radiological_observations;
DROP POLICY IF EXISTS "raw_rad_insert" ON public.raw_radiological_observations;
DROP POLICY IF EXISTS "raw_rad_verify_authorized" ON public.raw_radiological_observations;

CREATE POLICY "raw_rad_select_authorized"
    ON public.raw_radiological_observations FOR SELECT TO authenticated
    USING (public.can_access_case(case_id));

CREATE POLICY "raw_rad_insert_authorized"
    ON public.raw_radiological_observations FOR INSERT TO authenticated
    WITH CHECK (
        public.can_edit_case(case_id)
        AND (recorded_by = auth.uid() OR public.is_data_admin())
    );

CREATE POLICY "raw_rad_verify_authorized"
    ON public.raw_radiological_observations
    FOR UPDATE
    TO authenticated
    USING (
        public.can_access_case(case_id)
        AND EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid()
              AND role IN ('Radiologist', 'Oral Radiologist', 'Chief Surgeon', 'Attending Surgeon')
              AND active = TRUE
        )
    )
    WITH CHECK (
        public.can_access_case(case_id)
        AND EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid()
              AND role IN ('Radiologist', 'Oral Radiologist', 'Chief Surgeon', 'Attending Surgeon')
              AND active = TRUE
        )
    );

-- -----------------------------------------------------------------------------
-- 8. Replace Permissive Policies on file_upload_sessions & Harden RPC (007)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "upload_sessions_authenticated_select" ON public.file_upload_sessions;
DROP POLICY IF EXISTS "upload_sessions_authenticated_insert" ON public.file_upload_sessions;
DROP POLICY IF EXISTS "upload_sessions_authenticated_update" ON public.file_upload_sessions;

CREATE POLICY "upload_sessions_select_authorized"
    ON public.file_upload_sessions FOR SELECT TO authenticated
    USING (
        (uploader_id = auth.uid() AND public.can_access_case(case_id))
        OR public.is_data_admin()
        OR public.is_chief_surgeon()
    );

CREATE POLICY "upload_sessions_insert_authorized"
    ON public.file_upload_sessions FOR INSERT TO authenticated
    WITH CHECK (
        (uploader_id = auth.uid() AND public.can_edit_case(case_id))
        OR public.is_data_admin()
    );

CREATE POLICY "upload_sessions_update_authorized"
    ON public.file_upload_sessions FOR UPDATE TO authenticated
    USING (
        (uploader_id = auth.uid() AND public.can_edit_case(case_id))
        OR public.is_data_admin()
        OR public.is_chief_surgeon()
    )
    WITH CHECK (
        (uploader_id = auth.uid() AND public.can_edit_case(case_id))
        OR public.is_data_admin()
        OR public.is_chief_surgeon()
    );

-- Harden confirm_file_upload_atomic with locked search_path and caller check
CREATE OR REPLACE FUNCTION public.confirm_file_upload_atomic(
    p_session_id TEXT,
    p_actual_size_bytes BIGINT,
    p_sha256_hash TEXT,
    p_checksum_status TEXT,
    p_actor_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_session public.file_upload_sessions%ROWTYPE;
    v_file_id UUID;
    v_audit_id UUID;
    v_now TIMESTAMPTZ;
    v_size_formatted TEXT;
    v_view_type TEXT;
    v_ext TEXT;
    v_jwt_role TEXT;
    v_is_trusted_service BOOLEAN;
BEGIN
    v_now := timezone('utc'::text, now());

    SELECT * INTO v_session
    FROM public.file_upload_sessions
    WHERE id = p_session_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Upload session "%" does not exist', p_session_id USING ERRCODE = 'P0002';
    END IF;

    -- Permit NULL auth.uid() ONLY for explicitly trusted server/service_role execution;
    -- reject unauthenticated anon callers even if auth.uid() is NULL.
    v_jwt_role := NULLIF(current_setting('request.jwt.claim.role', true), '');
    v_is_trusted_service := (
        auth.uid() IS NULL
        AND (
            v_jwt_role = 'service_role'
            OR (v_jwt_role IS NULL AND current_user IN ('postgres', 'service_role', 'supabase_admin'))
        )
    );

    IF NOT v_is_trusted_service THEN
        IF auth.uid() IS NULL THEN
            RAISE EXCEPTION 'Authentication required to confirm upload session "%"', p_session_id USING ERRCODE = '42501';
        END IF;

        IF NOT (
            public.is_data_admin()
            OR public.is_chief_surgeon()
            OR (
                auth.uid() = p_actor_id
                AND v_session.uploader_id = auth.uid()
                AND public.can_edit_case(v_session.case_id)
            )
        ) THEN
            RAISE EXCEPTION 'Not authorized to confirm upload session "%"', p_session_id USING ERRCODE = '42501';
        END IF;
    END IF;

    IF v_session.status = 'confirmed' THEN
        RAISE EXCEPTION 'Upload session "%" has already been confirmed', p_session_id USING ERRCODE = '23505';
    END IF;

    IF v_session.status != 'pending' THEN
        RAISE EXCEPTION 'Upload session "%" is not pending (current status: %)', p_session_id, v_session.status USING ERRCODE = '22000';
    END IF;

    IF v_now > v_session.expires_at THEN
        UPDATE public.file_upload_sessions
        SET status = 'expired'
        WHERE id = p_session_id;

        RAISE EXCEPTION 'Upload session "%" has expired', p_session_id USING ERRCODE = '22000';
    END IF;

    IF p_actual_size_bytes >= 1048576 THEN
        v_size_formatted := ROUND((p_actual_size_bytes::NUMERIC / 1048576), 1) || ' MB';
    ELSE
        v_size_formatted := ROUND((p_actual_size_bytes::NUMERIC / 1024), 0) || ' KB';
    END IF;

    v_ext := LOWER(SUBSTRING(v_session.filename FROM '\.[^.]+$'));
    IF v_ext IN ('.stl', '.obj', '.nii', '.nii.gz') THEN
        v_view_type := '3d';
    ELSIF v_ext IN ('.dcm', '.dicom', '.zip', '.tar.gz') THEN
        v_view_type := 'axial';
    ELSE
        v_view_type := 'xray';
    END IF;

    v_file_id := gen_random_uuid();
    v_audit_id := gen_random_uuid();

    INSERT INTO public.case_files (
        id, case_id, name, file_type, type, size, size_bytes, mime_type,
        storage_path, storage_provider, bucket_name, sha256_hash,
        checksum_verification_status, status, uploaded_by, uploader_id,
        upload_date, url, view_type, is_key_imaging, created_at
    ) VALUES (
        v_file_id,
        v_session.case_id,
        v_session.filename,
        CASE
            WHEN v_session.file_type IN ('dicom', 'mesh_stl', 'mesh_obj', 'photograph', 'report_pdf', 'other') THEN v_session.file_type
            ELSE 'other'
        END,
        v_session.file_type,
        v_size_formatted,
        p_actual_size_bytes,
        v_session.mime_type,
        v_session.storage_path,
        'supabase',
        v_session.bucket_name,
        COALESCE(p_sha256_hash, v_session.client_declared_sha256, ''),
        p_checksum_status,
        'available',
        p_actor_id,
        p_actor_id,
        v_now,
        '/api/cases/' || v_session.case_id::TEXT || '/files/' || v_file_id::TEXT || '/download',
        v_view_type,
        v_session.is_key_imaging,
        v_now
    );

    UPDATE public.file_upload_sessions
    SET status = 'confirmed',
        confirmed_at = v_now
    WHERE id = p_session_id;

    UPDATE public.cases
    SET last_updated = v_now,
        updated_at = v_now
    WHERE id = v_session.case_id;

    INSERT INTO public.case_audit_logs (
        id, case_id, user_id, action, details, created_at
    ) VALUES (
        v_audit_id,
        v_session.case_id,
        p_actor_id,
        'CONFIRM_UPLOAD',
        jsonb_build_object(
            'message',
            'Direct upload confirmed for ' || v_session.filename || ' (' || v_size_formatted || ', checksum: ' || p_checksum_status || ').'
        ),
        v_now
    );

    RETURN jsonb_build_object(
        'id', v_file_id::TEXT,
        'caseId', v_session.case_id::TEXT,
        'name', v_session.filename,
        'type', v_session.file_type,
        'size', v_size_formatted,
        'sizeBytes', p_actual_size_bytes,
        'mimeType', v_session.mime_type,
        'storagePath', v_session.storage_path,
        'storageProvider', 'supabase',
        'bucketName', v_session.bucket_name,
        'sha256Hash', COALESCE(p_sha256_hash, v_session.client_declared_sha256, ''),
        'checksumVerificationStatus', p_checksum_status,
        'status', 'available',
        'uploaderId', p_actor_id::TEXT,
        'uploadDate', v_now,
        'url', '/api/cases/' || v_session.case_id::TEXT || '/files/' || v_file_id::TEXT || '/download',
        'viewType', v_view_type,
        'isKeyImaging', v_session.is_key_imaging,
        'createdAt', v_now
    );
END;
$$;

-- -----------------------------------------------------------------------------
-- 9. Lock Down EXECUTE Privileges on SECURITY DEFINER Functions
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.is_active_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_user() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_data_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_data_admin() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_chief_surgeon() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_chief_surgeon() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_surgical_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_surgical_staff() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_case(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_case(UUID) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_edit_case(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_edit_case(UUID) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.prevent_profile_privilege_escalation() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prevent_profile_privilege_escalation() TO service_role;

REVOKE ALL ON FUNCTION public.confirm_file_upload_atomic(TEXT, BIGINT, TEXT, TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_file_upload_atomic(TEXT, BIGINT, TEXT, TEXT, UUID) TO authenticated, service_role;

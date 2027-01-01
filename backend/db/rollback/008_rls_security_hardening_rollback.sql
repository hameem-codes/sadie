-- =============================================================================
-- ADRAB / SADIE Database Rollback: 008_rls_security_hardening_rollback.sql
-- Description: Transactional, data-preserving rollback for Migration 008.
--              Removes Migration 008 RLS policies, triggers, and new helper
--              functions, and restores exact pre-008 policies, functions, ACLs,
--              and migration_history from migrations 002, 003, and 007.
--
-- SAFETY INVARIANTS:
-- - DO NOT execute unless rolling back a deployed Migration 008.
-- - NEVER unconditionally drops `public.case_members` or `cases.primary_surgeon_id`,
--   preserving any rows created after Migration 008 deployment.
-- - If removal of `public.case_members` is explicitly desired afterward, perform
--   a separate verified operation only after confirming zero rows exist:
--     SELECT count(*) FROM public.case_members;
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Remove Migration 008 Trigger
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_profiles_prevent_escalation ON public.profiles;

-- -----------------------------------------------------------------------------
-- 2. Remove All 37 Policies Introduced or Replaced by Migration 008
-- -----------------------------------------------------------------------------
-- public.profiles (4)
DROP POLICY IF EXISTS "profiles_select_authenticated" ON public.profiles;
DROP POLICY IF EXISTS "profiles_update_self_or_admin" ON public.profiles;
DROP POLICY IF EXISTS "profiles_insert_admin_only" ON public.profiles;
DROP POLICY IF EXISTS "profiles_delete_admin_only" ON public.profiles;

-- public.cases (4)
DROP POLICY IF EXISTS "cases_select_authorized" ON public.cases;
DROP POLICY IF EXISTS "cases_insert_surgical_staff" ON public.cases;
DROP POLICY IF EXISTS "cases_update_authorized" ON public.cases;
DROP POLICY IF EXISTS "cases_delete_authorized" ON public.cases;

-- public.case_members (2) — keep table & data intact
DROP POLICY IF EXISTS "case_members_select_authorized" ON public.case_members;
DROP POLICY IF EXISTS "case_members_manage_authorized" ON public.case_members;

-- public.case_findings (4)
DROP POLICY IF EXISTS "case_findings_select_authorized" ON public.case_findings;
DROP POLICY IF EXISTS "case_findings_insert_authorized" ON public.case_findings;
DROP POLICY IF EXISTS "case_findings_update_authorized" ON public.case_findings;
DROP POLICY IF EXISTS "case_findings_delete_authorized" ON public.case_findings;

-- public.case_measurements (4)
DROP POLICY IF EXISTS "case_measurements_select_authorized" ON public.case_measurements;
DROP POLICY IF EXISTS "case_measurements_insert_authorized" ON public.case_measurements;
DROP POLICY IF EXISTS "case_measurements_update_authorized" ON public.case_measurements;
DROP POLICY IF EXISTS "case_measurements_delete_authorized" ON public.case_measurements;

-- public.case_timeline_events (4)
DROP POLICY IF EXISTS "case_timeline_select_authorized" ON public.case_timeline_events;
DROP POLICY IF EXISTS "case_timeline_insert_authorized" ON public.case_timeline_events;
DROP POLICY IF EXISTS "case_timeline_update_authorized" ON public.case_timeline_events;
DROP POLICY IF EXISTS "case_timeline_delete_authorized" ON public.case_timeline_events;

-- public.case_files (3)
DROP POLICY IF EXISTS "case_files_select_authorized" ON public.case_files;
DROP POLICY IF EXISTS "case_files_insert_authorized" ON public.case_files;
DROP POLICY IF EXISTS "case_files_delete_authorized" ON public.case_files;

-- public.case_audit_logs (2)
DROP POLICY IF EXISTS "audit_logs_select_authorized" ON public.case_audit_logs;
DROP POLICY IF EXISTS "audit_logs_insert_append_only" ON public.case_audit_logs;

-- public.raw_clinical_examinations (2)
DROP POLICY IF EXISTS "raw_exams_select_authorized" ON public.raw_clinical_examinations;
DROP POLICY IF EXISTS "raw_exams_insert_authorized" ON public.raw_clinical_examinations;

-- public.raw_patient_questionnaires (2)
DROP POLICY IF EXISTS "raw_quest_select_authorized" ON public.raw_patient_questionnaires;
DROP POLICY IF EXISTS "raw_quest_insert_authorized" ON public.raw_patient_questionnaires;

-- public.raw_radiological_observations (3)
DROP POLICY IF EXISTS "raw_rad_select_authorized" ON public.raw_radiological_observations;
DROP POLICY IF EXISTS "raw_rad_insert_authorized" ON public.raw_radiological_observations;
DROP POLICY IF EXISTS "raw_rad_verify_authorized" ON public.raw_radiological_observations;

-- public.file_upload_sessions (3)
DROP POLICY IF EXISTS "upload_sessions_select_authorized" ON public.file_upload_sessions;
DROP POLICY IF EXISTS "upload_sessions_insert_authorized" ON public.file_upload_sessions;
DROP POLICY IF EXISTS "upload_sessions_update_authorized" ON public.file_upload_sessions;

-- -----------------------------------------------------------------------------
-- 3. Drop Newly Created Migration 008 Functions
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.prevent_profile_privilege_escalation();
DROP FUNCTION IF EXISTS public.can_edit_case(UUID);
DROP FUNCTION IF EXISTS public.can_access_case(UUID);
DROP FUNCTION IF EXISTS public.is_chief_surgeon();
DROP FUNCTION IF EXISTS public.is_active_user();

-- -----------------------------------------------------------------------------
-- 4. Restore Original Function Definitions & Pre-008 Snapshot ACLs
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT role FROM public.profiles WHERE id = auth.uid() AND active = TRUE;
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
          AND role = 'Data Administrator'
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

DROP FUNCTION IF EXISTS public.confirm_file_upload_atomic(TEXT, BIGINT, TEXT, TEXT, UUID);
CREATE FUNCTION public.confirm_file_upload_atomic(
    p_session_id TEXT,
    p_actual_size_bytes BIGINT,
    p_sha256_hash TEXT,
    p_checksum_status TEXT,
    p_actor_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_session public.file_upload_sessions%ROWTYPE;
    v_file_id UUID;
    v_audit_id UUID;
    v_now TIMESTAMPTZ;
    v_size_formatted TEXT;
    v_view_type TEXT;
    v_ext TEXT;
BEGIN
    v_now := timezone('utc'::text, now());

    -- Lock session row for update to prevent concurrent double confirmation
    SELECT * INTO v_session
    FROM public.file_upload_sessions
    WHERE id = p_session_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Upload session "%" does not exist', p_session_id USING ERRCODE = 'P0002';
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

    -- Format human readable size
    IF p_actual_size_bytes >= 1048576 THEN
        v_size_formatted := ROUND((p_actual_size_bytes::NUMERIC / 1048576), 1) || ' MB';
    ELSE
        v_size_formatted := ROUND((p_actual_size_bytes::NUMERIC / 1024), 0) || ' KB';
    END IF;

    -- Infer viewType from file extension
    v_ext := LOWER(SUBSTRING(v_session.filename FROM '\.[^.]+$'));
    IF v_ext IN ('.stl', '.obj', '.nii', '.nii.gz') THEN
        v_view_type := '3d';
    ELSIF v_ext IN ('.dcm', '.dicom', '.zip', '.tar.gz') THEN
        v_view_type := 'axial';
    ELSE
        v_view_type := 'xray';
    END IF;

    -- Generate persistent UUID file & audit IDs
    v_file_id := gen_random_uuid();
    v_audit_id := gen_random_uuid();

    -- 1. Insert into case_files
    INSERT INTO public.case_files (
        id,
        case_id,
        name,
        file_type,
        type,
        size,
        size_bytes,
        mime_type,
        storage_path,
        storage_provider,
        bucket_name,
        sha256_hash,
        checksum_verification_status,
        status,
        uploaded_by,
        uploader_id,
        upload_date,
        url,
        view_type,
        is_key_imaging,
        created_at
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

    -- 2. Transition session to confirmed
    UPDATE public.file_upload_sessions
    SET status = 'confirmed',
        confirmed_at = v_now
    WHERE id = p_session_id;

    -- 3. Update case last_updated timestamp
    UPDATE public.cases
    SET last_updated = v_now,
        updated_at = v_now
    WHERE id = v_session.case_id;

    -- 4. Record immutable audit log
    INSERT INTO public.case_audit_logs (
        id,
        case_id,
        user_id,
        action,
        details,
        created_at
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

    -- Return full confirmed record as JSON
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

-- Restore exact pre-008 pg_proc.proacl permissions from staging_pre_008_snapshot.json
GRANT EXECUTE ON FUNCTION public.current_user_role() TO PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_data_admin() TO PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_surgical_staff() TO PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.confirm_file_upload_atomic(TEXT, BIGINT, TEXT, TEXT, UUID) TO PUBLIC, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Restore All Original Policies from Migrations 002, 003, and 007
-- -----------------------------------------------------------------------------
-- public.profiles (002)
CREATE POLICY "profiles_select_authenticated"
    ON public.profiles
    FOR SELECT
    TO authenticated
    USING (active = TRUE);

CREATE POLICY "profiles_update_self_or_admin"
    ON public.profiles
    FOR UPDATE
    TO authenticated
    USING (id = auth.uid() OR public.is_data_admin())
    WITH CHECK (id = auth.uid() OR public.is_data_admin());

-- public.cases (002)
CREATE POLICY "cases_select_clinical_staff"
    ON public.cases
    FOR SELECT
    TO authenticated
    USING (TRUE);

CREATE POLICY "cases_insert_surgical_staff"
    ON public.cases
    FOR INSERT
    TO authenticated
    WITH CHECK (public.is_surgical_staff() OR public.is_data_admin());

CREATE POLICY "cases_update_authorized_staff"
    ON public.cases
    FOR UPDATE
    TO authenticated
    USING (owner_id = auth.uid() OR public.is_surgical_staff() OR public.is_data_admin())
    WITH CHECK (owner_id = auth.uid() OR public.is_surgical_staff() OR public.is_data_admin());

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

-- public.case_findings (002)
CREATE POLICY "case_findings_select" ON public.case_findings FOR SELECT TO authenticated USING (TRUE);
CREATE POLICY "case_findings_insert" ON public.case_findings FOR INSERT TO authenticated WITH CHECK (TRUE);
CREATE POLICY "case_findings_update" ON public.case_findings FOR UPDATE TO authenticated USING (TRUE);
CREATE POLICY "case_findings_delete" ON public.case_findings FOR DELETE TO authenticated USING (public.is_surgical_staff() OR public.is_data_admin());

-- public.case_measurements (002)
CREATE POLICY "case_measurements_select" ON public.case_measurements FOR SELECT TO authenticated USING (TRUE);
CREATE POLICY "case_measurements_insert" ON public.case_measurements FOR INSERT TO authenticated WITH CHECK (TRUE);
CREATE POLICY "case_measurements_update" ON public.case_measurements FOR UPDATE TO authenticated USING (TRUE);
CREATE POLICY "case_measurements_delete" ON public.case_measurements FOR DELETE TO authenticated USING (public.is_surgical_staff() OR public.is_data_admin());

-- public.case_timeline_events (002)
CREATE POLICY "case_timeline_select" ON public.case_timeline_events FOR SELECT TO authenticated USING (TRUE);
CREATE POLICY "case_timeline_insert" ON public.case_timeline_events FOR INSERT TO authenticated WITH CHECK (TRUE);
CREATE POLICY "case_timeline_update" ON public.case_timeline_events FOR UPDATE TO authenticated USING (TRUE);
CREATE POLICY "case_timeline_delete" ON public.case_timeline_events FOR DELETE TO authenticated USING (public.is_surgical_staff() OR public.is_data_admin());

-- public.case_files (002)
CREATE POLICY "case_files_select" ON public.case_files FOR SELECT TO authenticated USING (TRUE);
CREATE POLICY "case_files_insert" ON public.case_files FOR INSERT TO authenticated WITH CHECK (TRUE);
CREATE POLICY "case_files_delete" ON public.case_files FOR DELETE TO authenticated USING (public.is_surgical_staff() OR public.is_data_admin());

-- public.case_audit_logs (002)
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

CREATE POLICY "audit_logs_insert_append_only"
    ON public.case_audit_logs
    FOR INSERT
    TO authenticated
    WITH CHECK (TRUE);

-- public.raw_clinical_examinations (003)
CREATE POLICY "raw_exams_select" ON public.raw_clinical_examinations FOR SELECT TO authenticated USING (TRUE);
CREATE POLICY "raw_exams_insert" ON public.raw_clinical_examinations FOR INSERT TO authenticated WITH CHECK (TRUE);

-- public.raw_patient_questionnaires (003)
CREATE POLICY "raw_quest_select" ON public.raw_patient_questionnaires FOR SELECT TO authenticated USING (TRUE);
CREATE POLICY "raw_quest_insert" ON public.raw_patient_questionnaires FOR INSERT TO authenticated WITH CHECK (TRUE);

-- public.raw_radiological_observations (003)
CREATE POLICY "raw_rad_select" ON public.raw_radiological_observations FOR SELECT TO authenticated USING (TRUE);
CREATE POLICY "raw_rad_insert" ON public.raw_radiological_observations FOR INSERT TO authenticated WITH CHECK (TRUE);

CREATE POLICY "raw_rad_verify_authorized"
    ON public.raw_radiological_observations
    FOR UPDATE
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid()
              AND role IN ('Radiologist', 'Chief Surgeon', 'Attending Surgeon')
              AND active = TRUE
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid()
              AND role IN ('Radiologist', 'Chief Surgeon', 'Attending Surgeon')
              AND active = TRUE
        )
    );

-- public.file_upload_sessions (007)
CREATE POLICY "upload_sessions_authenticated_select" ON public.file_upload_sessions
    FOR SELECT TO authenticated USING (TRUE);

CREATE POLICY "upload_sessions_authenticated_insert" ON public.file_upload_sessions
    FOR INSERT TO authenticated WITH CHECK (TRUE);

CREATE POLICY "upload_sessions_authenticated_update" ON public.file_upload_sessions
    FOR UPDATE TO authenticated USING (TRUE) WITH CHECK (TRUE);

-- -----------------------------------------------------------------------------
-- 6. Remove Migration 008 Record from Migration History
-- -----------------------------------------------------------------------------
DELETE FROM adrab_meta.migration_history WHERE version = '008';

COMMIT;

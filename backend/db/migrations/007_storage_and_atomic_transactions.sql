-- =============================================================================
-- ADRAB / SADIE Database Migration: 007_storage_and_atomic_transactions.sql
-- Description: Establishes persistent storage tables, upload session lifecycle tracking,
--              atomic confirmation RPC functions, and storage metadata parity.
-- Dialect: PostgreSQL 15+ (Supabase compatible)
--
-- Safety Invariant:
-- - No clinical scoring, rubric evaluation, or prediction models.
-- - Storage tracking and attributable audit logging only.
-- - Immutable append-only audit trail preserved.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Persistent Upload Sessions Table
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.file_upload_sessions (
    id TEXT PRIMARY KEY,
    case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
    uploader_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    filename TEXT NOT NULL,
    file_type TEXT NOT NULL,
    declared_size_bytes BIGINT NOT NULL CHECK (declared_size_bytes > 0),
    mime_type TEXT NOT NULL,
    storage_path TEXT NOT NULL,
    bucket_name TEXT NOT NULL DEFAULT 'case-files',
    upload_token TEXT,
    signed_upload_url TEXT,
    upload_method TEXT NOT NULL DEFAULT 'signed-put' CHECK (upload_method IN ('signed-put', 'resumable-tus')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'expired', 'aborted')),
    client_declared_sha256 TEXT,
    is_key_imaging BOOLEAN NOT NULL DEFAULT FALSE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    confirmed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_upload_sessions_case_id ON public.file_upload_sessions(case_id);
CREATE INDEX IF NOT EXISTS idx_upload_sessions_uploader ON public.file_upload_sessions(uploader_id);
CREATE INDEX IF NOT EXISTS idx_upload_sessions_status ON public.file_upload_sessions(status);
CREATE INDEX IF NOT EXISTS idx_upload_sessions_expires_at ON public.file_upload_sessions(expires_at);

-- -----------------------------------------------------------------------------
-- 2. Extended Metadata Columns on case_files
-- -----------------------------------------------------------------------------
ALTER TABLE public.case_files ADD COLUMN IF NOT EXISTS storage_provider TEXT DEFAULT 'supabase' CHECK (storage_provider IN ('local', 'supabase'));
ALTER TABLE public.case_files ADD COLUMN IF NOT EXISTS bucket_name TEXT DEFAULT 'case-files';
ALTER TABLE public.case_files ADD COLUMN IF NOT EXISTS checksum_verification_status TEXT DEFAULT 'unverified' CHECK (checksum_verification_status IN ('unverified', 'client_declared', 'verified_server'));
ALTER TABLE public.case_files ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'available' CHECK (status IN ('pending_upload', 'available', 'archived'));

-- -----------------------------------------------------------------------------
-- 3. Database-Side Atomic Transaction: confirm_file_upload_atomic
--
-- Executes upload session verification, session state transition, file metadata
-- creation, case timestamp update, and append-only audit logging in a single
-- atomic PostgreSQL transaction block.
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- 4. Row-Level Security for Upload Sessions
-- -----------------------------------------------------------------------------
ALTER TABLE public.file_upload_sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "upload_sessions_authenticated_select" ON public.file_upload_sessions
    FOR SELECT TO authenticated USING (TRUE);

CREATE POLICY "upload_sessions_authenticated_insert" ON public.file_upload_sessions
    FOR INSERT TO authenticated WITH CHECK (TRUE);

CREATE POLICY "upload_sessions_authenticated_update" ON public.file_upload_sessions
    FOR UPDATE TO authenticated USING (TRUE) WITH CHECK (TRUE);


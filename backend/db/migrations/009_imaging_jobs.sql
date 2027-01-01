-- =============================================================================
-- ADRAB / SADIE Database Migration: 009_imaging_jobs.sql (UNAPPLIED — PENDING APPROVAL)
-- Description: Additive asynchronous imaging processing job queue and evidence
--              contract metadata table for the containerized 3D Slicer worker.
-- Dialect: PostgreSQL 15+ (Supabase compatible)
--
-- Why This Migration Is Needed:
--   Heavy 3D Slicer / VTK processing cannot execute inside Vercel serverless
--   functions (4.5 MB payload cap & short timeouts). An explicit job table
--   tracks asynchronous worker runs (`queued` -> `running` -> `succeeded`/`failed`),
--   pins `result_contract_json` validated against `imaging_evidence_output.schema.json`,
--   links derived `.stl`/`.vtk` meshes in `case_files`, and enforces human review
--   (`AUTOMATED_EXTRACTION_UNCONFIRMED`) without modifying any existing tables or RLS policies.
--
-- Safety Invariants:
-- - Additive only: does NOT alter existing tables, functions, or 008 RLS policies.
-- - Does NOT store or compute clinical outcome scores or pass/fail verdicts.
-- - Reuses Migration 008 case-scoped helpers `can_access_case` and `can_edit_case`.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.imaging_processing_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
    source_file_id UUID NOT NULL REFERENCES public.case_files(id) ON DELETE CASCADE,
    secondary_file_id UUID REFERENCES public.case_files(id) ON DELETE SET NULL,
    scan_epoch TEXT NOT NULL DEFAULT 'post_op' CHECK (
        scan_epoch IN ('pre_op', 'post_op', 'baseline', 'followup')
    ),
    output_mesh_file_id UUID REFERENCES public.case_files(id) ON DELETE SET NULL,
    mirrored_mesh_file_id UUID REFERENCES public.case_files(id) ON DELETE SET NULL,
    job_type TEXT NOT NULL CHECK (
        job_type IN ('inspect_ct_volume', 'export_bone_surface', 'surface_mirror_distance')
    ),
    status TEXT NOT NULL DEFAULT 'queued' CHECK (
        status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')
    ),
    parameters_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    result_contract_json JSONB,
    human_review_status TEXT NOT NULL DEFAULT 'AUTOMATED_EXTRACTION_UNCONFIRMED' CHECK (
        human_review_status IN (
            'AUTOMATED_EXTRACTION_UNCONFIRMED',
            'VERIFIED_BY_RADIOLOGY_TECHNOLOGIST',
            'VERIFIED_BY_ATTENDING_RADIOLOGIST',
            'VERIFIED_BY_OPERATING_SURGEON'
        )
    ),
    worker_pipeline_version TEXT,
    worker_id TEXT,
    attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts >= 1),
    idempotency_key TEXT,
    completion_token_hash TEXT,
    lease_expires_at TIMESTAMPTZ,
    result_persisted_at TIMESTAMPTZ,
    error_code TEXT,
    error_message TEXT,
    requested_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_imaging_jobs_case_id ON public.imaging_processing_jobs(case_id);
CREATE INDEX IF NOT EXISTS idx_imaging_jobs_source_file ON public.imaging_processing_jobs(source_file_id);
CREATE INDEX IF NOT EXISTS idx_imaging_jobs_secondary_file ON public.imaging_processing_jobs(secondary_file_id);
CREATE INDEX IF NOT EXISTS idx_imaging_jobs_status ON public.imaging_processing_jobs(status);
CREATE INDEX IF NOT EXISTS idx_imaging_jobs_created_at ON public.imaging_processing_jobs(created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_imaging_jobs_case_idempotency
    ON public.imaging_processing_jobs(case_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

ALTER TABLE public.imaging_processing_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "imaging_jobs_select_authorized" ON public.imaging_processing_jobs;
CREATE POLICY "imaging_jobs_select_authorized"
    ON public.imaging_processing_jobs
    FOR SELECT
    TO authenticated
    USING (
        public.can_access_case(case_id)
        OR public.is_data_admin()
    );

DROP POLICY IF EXISTS "imaging_jobs_insert_authorized" ON public.imaging_processing_jobs;
CREATE POLICY "imaging_jobs_insert_authorized"
    ON public.imaging_processing_jobs
    FOR INSERT
    TO authenticated
    WITH CHECK (
        public.can_edit_case(case_id)
        AND (requested_by IS NULL OR requested_by = auth.uid())
    );

DROP POLICY IF EXISTS "imaging_jobs_update_authorized" ON public.imaging_processing_jobs;
CREATE POLICY "imaging_jobs_update_authorized"
    ON public.imaging_processing_jobs
    FOR UPDATE
    TO authenticated
    USING (
        public.can_edit_case(case_id)
        OR public.is_data_admin()
    )
    WITH CHECK (
        public.can_edit_case(case_id)
        OR public.is_data_admin()
    );

DROP POLICY IF EXISTS "imaging_jobs_delete_admin_only" ON public.imaging_processing_jobs;
CREATE POLICY "imaging_jobs_delete_admin_only"
    ON public.imaging_processing_jobs
    FOR DELETE
    TO authenticated
    USING (public.is_data_admin());

-- Defense-in-depth: Protect server-managed execution fields, completion token hashes,
-- and clinical guardrail fields from direct PostgREST tampering by non-service callers.
CREATE OR REPLACE FUNCTION public.prevent_direct_imaging_job_tampering()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_jwt_role TEXT;
BEGIN
    v_jwt_role := NULLIF(current_setting('request.jwt.claim.role', true), '');
    IF v_jwt_role = 'service_role' OR current_user IN ('postgres', 'service_role', 'supabase_admin') THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.status <> 'queued'
           OR NEW.attempt_count <> 0
           OR NEW.completion_token_hash IS NOT NULL
           OR NEW.lease_expires_at IS NOT NULL
           OR NEW.worker_id IS NOT NULL
           OR NEW.result_contract_json IS NOT NULL
           OR NEW.result_persisted_at IS NOT NULL
           OR NEW.output_mesh_file_id IS NOT NULL
           OR NEW.mirrored_mesh_file_id IS NOT NULL
           OR NEW.human_review_status <> 'AUTOMATED_EXTRACTION_UNCONFIRMED' THEN
            RAISE EXCEPTION 'Direct insert may only enqueue initial queued jobs with unconfirmed review status.'
                USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
    END IF;

    IF NEW.completion_token_hash IS DISTINCT FROM OLD.completion_token_hash
       OR NEW.lease_expires_at IS DISTINCT FROM OLD.lease_expires_at
       OR NEW.worker_id IS DISTINCT FROM OLD.worker_id
       OR NEW.attempt_count IS DISTINCT FROM OLD.attempt_count
       OR NEW.result_contract_json IS DISTINCT FROM OLD.result_contract_json
       OR NEW.human_review_status IS DISTINCT FROM OLD.human_review_status
       OR NEW.result_persisted_at IS DISTINCT FROM OLD.result_persisted_at
       OR NEW.output_mesh_file_id IS DISTINCT FROM OLD.output_mesh_file_id
       OR NEW.mirrored_mesh_file_id IS DISTINCT FROM OLD.mirrored_mesh_file_id
       OR NEW.status = 'succeeded' THEN
        RAISE EXCEPTION 'Direct modification of worker execution state, completion token, or evidence contract requires trusted backend service_role.'
            USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_imaging_jobs_prevent_tampering ON public.imaging_processing_jobs;
CREATE TRIGGER trg_imaging_jobs_prevent_tampering
    BEFORE INSERT OR UPDATE ON public.imaging_processing_jobs
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_direct_imaging_job_tampering();

-- Explicit least-privilege table grants: anon receives zero access; worker/completion mutations run via service_role.
REVOKE ALL ON public.imaging_processing_jobs FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.imaging_processing_jobs TO authenticated;
GRANT ALL ON public.imaging_processing_jobs TO service_role;

-- =============================================================================
-- ADRAB / SADIE Database Migration: 003_raw_clinical_records.sql
-- Description: Raw clinical examinations, patient-reported questionnaires (PROMs),
--              and raw radiological observations with epistemic state handling.
-- Dialect: PostgreSQL 15+ (Supabase compatible)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Raw Clinical Examination Notes
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.raw_clinical_examinations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
    examiner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
    examiner_name TEXT,
    examiner_role TEXT,
    exam_date DATE NOT NULL,
    clinical_stage TEXT NOT NULL,
    domain TEXT NOT NULL,
    notes TEXT,
    epistemic_state TEXT NOT NULL DEFAULT 'observed' CHECK (
        epistemic_state IN ('observed', 'missing', 'not_assessed', 'not_applicable', 'uncertain', 'conflicting')
    ),
    state_reason TEXT,
    findings_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- -----------------------------------------------------------------------------
-- 2. Patient-Reported Questionnaire Responses (PROMs)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.raw_patient_questionnaires (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
    instrument_name TEXT NOT NULL,
    instrument_version TEXT NOT NULL DEFAULT '1.0',
    respondent_type TEXT NOT NULL DEFAULT 'patient' CHECK (
        respondent_type IN ('patient', 'proxy', 'parent')
    ),
    completion_date DATE NOT NULL,
    responses_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    epistemic_state TEXT NOT NULL DEFAULT 'observed' CHECK (
        epistemic_state IN ('observed', 'missing', 'not_assessed', 'not_applicable', 'uncertain', 'conflicting')
    ),
    recorded_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- -----------------------------------------------------------------------------
-- 3. Raw Radiological Observations
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.raw_radiological_observations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
    anatomical_region TEXT NOT NULL,
    observation_text TEXT NOT NULL,
    observation_source TEXT NOT NULL CHECK (
        observation_source IN ('CBCT', 'CT 3D', 'Cephalogram', 'Panoramic', 'Intraoral Scan', 'MRI', 'Standard X-ray')
    ),
    observation_method TEXT NOT NULL CHECK (
        observation_method IN ('manual_caliper', '3d_multiplanar_reconstruction', 'volumetric_segmentation', 'visual_inspection')
    ),
    imaging_file_id UUID REFERENCES public.case_files(id) ON DELETE SET NULL,
    measurement_value NUMERIC(10, 3),
    measurement_unit TEXT,
    reference_range_min NUMERIC(10, 3),
    reference_range_max NUMERIC(10, 3),
    epistemic_state TEXT NOT NULL DEFAULT 'observed' CHECK (
        epistemic_state IN ('observed', 'missing', 'not_assessed', 'not_applicable', 'uncertain', 'conflicting')
    ),
    epistemic_notes TEXT,
    recorded_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
    reviewer_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    reviewer_role TEXT,
    review_timestamp TIMESTAMPTZ,
    verification_status TEXT NOT NULL DEFAULT 'pending_review' CHECK (
        verification_status IN ('pending_review', 'verified', 'refuted', 'amended')
    ),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- -----------------------------------------------------------------------------
-- Performance Indexes
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_raw_exams_case ON public.raw_clinical_examinations(case_id);
CREATE INDEX IF NOT EXISTS idx_raw_quest_case ON public.raw_patient_questionnaires(case_id);
CREATE INDEX IF NOT EXISTS idx_raw_rad_case ON public.raw_radiological_observations(case_id);
CREATE INDEX IF NOT EXISTS idx_raw_rad_verif ON public.raw_radiological_observations(verification_status);

-- -----------------------------------------------------------------------------
-- Row-Level Security
-- -----------------------------------------------------------------------------
ALTER TABLE public.raw_clinical_examinations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.raw_patient_questionnaires ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.raw_radiological_observations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "raw_exams_select" ON public.raw_clinical_examinations FOR SELECT TO authenticated USING (TRUE);
CREATE POLICY "raw_exams_insert" ON public.raw_clinical_examinations FOR INSERT TO authenticated WITH CHECK (TRUE);

CREATE POLICY "raw_quest_select" ON public.raw_patient_questionnaires FOR SELECT TO authenticated USING (TRUE);
CREATE POLICY "raw_quest_insert" ON public.raw_patient_questionnaires FOR INSERT TO authenticated WITH CHECK (TRUE);

CREATE POLICY "raw_rad_select" ON public.raw_radiological_observations FOR SELECT TO authenticated USING (TRUE);
CREATE POLICY "raw_rad_insert" ON public.raw_radiological_observations FOR INSERT TO authenticated WITH CHECK (TRUE);

-- Verification update policy: only Radiologist, Chief Surgeon, or Attending Surgeon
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


/**
 * ADRAB / SADIE — Phase 03 Step 02 Scanner Foundation & Migration 009 Contract Tests
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ALLOWED_EXTENSIONS, BLOCKED_EXTENSIONS, StorageService } from '../services/storage-service.js';
import { CasesDatabase } from '../db/cases-db.js';
import { CasesService } from '../services/cases-service.js';
import { EXPECTED_MIGRATION_009_SHA256 } from '../scripts/apply-migration-009.js';

test('Storage Format Alignment: Supports .nrrd and .vtk while keeping unsupported/executable formats blocked', () => {
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);
  const storageService = new StorageService('data/test_storage_fmt_' + Date.now(), db, casesService);

  assert.ok('.nrrd' in ALLOWED_EXTENSIONS, '.nrrd volumetric format must be allowed');
  assert.ok('.vtk' in ALLOWED_EXTENSIONS, '.vtk surface mesh format must be allowed');
  assert.ok('.stl' in ALLOWED_EXTENSIONS, '.stl surface mesh format must be allowed');

  // Unsupported formats remain rejected cleanly
  assert.strictEqual('.ply' in ALLOWED_EXTENSIONS, false, '.ply is unsupported and must not be allowed');
  assert.ok(BLOCKED_EXTENSIONS.has('.py'), 'Executable scripts must remain blocked');

  const nrrdValidated = storageService.validateFile({
    name: 'phantom_ct.nrrd',
    buffer: Buffer.from('NRRD0004\n'),
  });
  assert.strictEqual(nrrdValidated.ext, '.nrrd');
  assert.strictEqual(nrrdValidated.type, 'CT 3D');

  const vtkValidated = storageService.validateFile({
    name: 'bone_surface.vtk',
    buffer: Buffer.from('# vtk DataFile Version 5.1\n'),
  });
  assert.strictEqual(vtkValidated.ext, '.vtk');

  assert.throws(
    () =>
      storageService.validateFile({
        name: 'unsupported_scan.ply',
        buffer: Buffer.from('ply\nformat ascii 1.0\n'),
      }),
    (err: unknown) => err instanceof Error && err.message.includes('Unsupported file type')
  );
});

test('Migration 009 SQL: Defines additive imaging_processing_jobs table with strict RLS and zero modifications to 001-008', () => {
  const mig009Path = path.resolve('backend/db/migrations/009_imaging_jobs.sql');
  assert.strictEqual(fs.existsSync(mig009Path), true);
  const sql = fs.readFileSync(mig009Path, 'utf8');
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(mig009Path)).digest('hex').toLowerCase();
  assert.strictEqual(sha256, EXPECTED_MIGRATION_009_SHA256);

  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.imaging_processing_jobs'));
  assert.ok(sql.includes('ALTER TABLE public.imaging_processing_jobs ENABLE ROW LEVEL SECURITY;'));
  assert.ok(sql.includes('public.can_access_case(case_id)'));
  assert.ok(sql.includes('public.can_edit_case(case_id)'));
  assert.ok(sql.includes('AUTOMATED_EXTRACTION_UNCONFIRMED'));
  assert.ok(sql.includes('prevent_direct_imaging_job_tampering'));
  assert.ok(sql.includes('REVOKE ALL ON public.imaging_processing_jobs FROM PUBLIC, anon;'));

  // Must remain strictly additive (never alters 001-008 policies or tables)
  assert.strictEqual(/ALTER TABLE public\.(cases|profiles|case_files|raw_radiological_observations)/i.test(sql), false);
  assert.strictEqual(/DROP POLICY/i.test(sql.replace(/DROP POLICY IF EXISTS "imaging_jobs_[^"]+" ON public\.imaging_processing_jobs;/gi, '')), false);
});

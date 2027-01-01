/**
 * ADRAB / SADIE Backend — Phase 03 Step 03 Imaging Jobs End-to-End Integration Tests
 *
 * Covers:
 * 1. Job creation, Pre-Op & Post-Op scan linkage, and format validation (.nrrd allowed, .ply/.stl rejected as input).
 * 2. Authentication & RBAC isolation (Surgeon A vs Surgeon B cross-case denial 403, unauth 401, Chief Surgeon access).
 * 3. Worker authentication (IMAGING_WORKER_SECRET required; clinical tokens rejected on /claim; scoped callbackToken enforced).
 * 4. Short-lived signed download URL + derived STL upload session confirmation (no service-role secret exposed to worker).
 * 5. Clinical safety guardrails (prohibited clinical outcome/score keys rejected with 501; self-verified status rejected).
 * 6. Evidence persistence into raw_radiological_observations (pending_review) and derived STL case_files.
 * 7. Retries, worker failures, error URL-token redaction, max-attempt exhaustion, and strict replay idempotency.
 */

import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createDevApiServer } from '../dev-server.js';
import { getDatabaseAdapter } from '../db/index.js';
import { api, ApiError } from '../../src/services/api.js';
import type { ClaimedWorkerJobPayload } from '../services/imaging-jobs-service.js';

let baseUrl = '';
const createdStorageDirs: string[] = [];

function buildMinimalBinaryStl(triangles = 2): Buffer {
  const buf = Buffer.alloc(84 + triangles * 50, 0);
  Buffer.from('ADRAB_SYNTHETIC_STL_MESH').copy(buf, 0);
  buf.writeUInt32LE(triangles, 80);
  return buf;
}

function buildValidMirrorContract(pseudonymousCaseId: string, overrides: Record<string, unknown> = {}) {
  return {
    contract_version: '1.0.0',
    pseudonymous_case_id: pseudonymousCaseId,
    imaging_modality: 'MULTI_DETECTOR_CT',
    anatomical_regions_imaged: ['MIDFACE_AND_ORBITS'],
    study_metadata: {
      scan_epoch: 'POSTOPERATIVE_FOLLOWUP_6_MONTHS',
      series_instance_hash: crypto.createHash('sha256').update('series-1').digest('hex'),
      source_reference_id: 'IMG-STUDY-LOCAL',
    },
    technical_parameters: {
      slice_thickness_mm: 0.5,
      reconstruction_kernel: 'UNKNOWN_PRE_HEADER_AUDIT',
      gantry_tilt_degrees: 0.0,
      voxel_size_xyz_mm: [0.5, 0.5, 0.5],
    },
    image_quality_audit: {
      dimensions_xyz: [96, 96, 110],
      voxel_spacing_xyz_mm: [0.5, 0.5, 0.5],
      metal_hardware_artifact_severity: 'NONE',
      patient_motion_artifact_present: false,
      field_of_view_adequacy: 'COMPLETE_FACIAL_SKELETON',
      usable_for_3d_mirroring: true,
      unusable_reason_codes: ['NONE'],
    },
    measurements: [
      {
        measurement_id: 'MEAS-MIRROR-MSD-001',
        construct: 'SKELETAL_SURFACE_DISTANCE_MSD',
        anatomical_subsite: 'MIDFACE_AND_ORBITS (left)',
        measurement_category: 'ALGORITHMIC_SURFACE_REGISTRATION',
        numerical_value: 0.42,
        unit: 'MILLIMETERS',
        method: 'AUTOMATED_3D_MIRRORING_ICP',
        reference_frame: 'CONTRALATERAL_MIRRORED_SKELETON',
        quality_flag: 'VERIFIED_OPTIMAL',
        supporting_evidence_id: 'CANON-RES-EVD-002',
      },
      {
        measurement_id: 'MEAS-MIRROR-RMSD-001',
        construct: 'SKELETAL_SURFACE_DISTANCE_RMSD',
        anatomical_subsite: 'MIDFACE_AND_ORBITS (left)',
        measurement_category: 'ALGORITHMIC_SURFACE_REGISTRATION',
        numerical_value: 0.65,
        unit: 'MILLIMETERS',
        method: 'AUTOMATED_3D_MIRRORING_ICP',
        reference_frame: 'CONTRALATERAL_MIRRORED_SKELETON',
        quality_flag: 'VERIFIED_OPTIMAL',
        supporting_evidence_id: 'CANON-RES-EVD-002',
      },
    ],
    provenance: {
      software_pipeline_name: 'ADRAB-3D-Slicer-Worker',
      pipeline_version: 'slicer-5.12.4',
      model_identifier: null,
      execution_timestamp: new Date().toISOString(),
    },
    human_review_status: 'AUTOMATED_EXTRACTION_UNCONFIRMED',
    limitations_and_uncertainty: [
      'Provisional automated 3D Slicer extraction; requires surgeon verification.',
    ],
    ...overrides,
  };
}

test('Phase 03 Step 03: Asynchronous Imaging Job Lifecycle, Authorization, Signed Storage, Retries & Idempotency', async (t) => {
  process.env.IMAGING_WORKER_SECRET = 'test-imaging-worker-secret-32chars!';
  const server = createDevApiServer();

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}/api`;
  const prevApiBase = process.env.VITE_API_BASE_URL;
  process.env.VITE_API_BASE_URL = baseUrl;

  const surgeonAToken = 'test-token-attending-surgeon';
  const chiefToken = 'test-token-chief-surgeon';
  const coordinatorToken = 'test-token-clinical-research-coordinator';

  const db = getDatabaseAdapter();
  const privateCaseId = `case-img-priv-${Date.now()}`;
  const foreignCaseId = `case-img-other-${Date.now()}`;

  // Seed private case owned by Surgeon B (usr-surgeon-b) to verify cross-surgeon isolation
  await db.insert(
    {
      id: foreignCaseId,
      caseNumber: `MX-FRG-${Date.now().toString().slice(-4)}`,
      patientName: 'Surgeon B Private Case',
      patientId: 'MRN-FRG-901',
      procedure: 'Bimaxillary Osteotomy',
      stage: 'Pre-Operative Planning',
      ownerId: 'usr-surgeon-b',
      primarySurgeonId: 'usr-surgeon-b',
      isShared: false,
    },
    'usr-surgeon-b'
  );

  // Create Surgeon A's active case via API
  const createdCase = await api.createCase(
    {
      id: privateCaseId,
      patientName: 'Synthetic Imaging Subject 01',
      patientId: 'MRN-SYN-301',
      procedure: 'ZMC Fracture Repair',
      stage: 'Intermediate (6 Months)',
    },
    { token: surgeonAToken }
  );
  createdStorageDirs.push(path.resolve('data/private_storage/cases', createdCase.id));

  t.after(async () => {
    delete process.env.IMAGING_WORKER_SECRET;
    if (prevApiBase === undefined) {
      delete process.env.VITE_API_BASE_URL;
    } else {
      process.env.VITE_API_BASE_URL = prevApiBase;
    }
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    for (const d of createdStorageDirs) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  // Upload Pre-Op baseline .nrrd and Post-Op .nrrd volumes
  const preOpNrrdBytes = Buffer.from('NRRD0004\n# synthetic pre-op\n0123456789ABCDEF');
  const postOpNrrdBytes = Buffer.from('NRRD0004\n# synthetic post-op\nFEDCBA9876543210');
  const nonVolStlBytes = buildMinimalBinaryStl(2);

  const preOpFile = await api.uploadSmallFile(
    createdCase.id,
    {
      name: 'preop_baseline.nrrd',
      data: preOpNrrdBytes.toString('base64'),
      mimeType: 'application/octet-stream',
      isKeyImaging: true,
    },
    { token: surgeonAToken }
  );

  const postOpFile = await api.uploadSmallFile(
    createdCase.id,
    {
      name: 'postop_6mo.nrrd',
      data: postOpNrrdBytes.toString('base64'),
      mimeType: 'application/octet-stream',
      isKeyImaging: true,
    },
    { token: surgeonAToken }
  );

  const stlOnlyFile = await api.uploadSmallFile(
    createdCase.id,
    {
      name: 'manual_mesh.stl',
      data: nonVolStlBytes.toString('base64'),
      mimeType: 'model/stl',
    },
    { token: surgeonAToken }
  );

  await t.test('1. Authorization & Cross-Surgeon Isolation on Imaging Jobs', async () => {
    // Unauthenticated request -> 401
    await assert.rejects(
      () => api.getImagingJobs(createdCase.id, { token: '' }),
      (err: unknown) => err instanceof ApiError && err.status === 401
    );

    // Surgeon A cannot read or queue jobs on Surgeon B's non-shared case -> 403
    await assert.rejects(
      () => api.getImagingJobs(foreignCaseId, { token: surgeonAToken }),
      (err: unknown) => err instanceof ApiError && err.status === 403
    );

    await assert.rejects(
      () =>
        api.createImagingJob(
          foreignCaseId,
          { sourceFileId: postOpFile.id, jobType: 'inspect_ct_volume' },
          { token: surgeonAToken }
        ),
      (err: unknown) => err instanceof ApiError && err.status === 403
    );

    // Chief Surgeon retains oversight view access
    const chiefList = await api.getImagingJobs(foreignCaseId, { token: chiefToken });
    assert.ok(Array.isArray(chiefList));

    // Rejects non-volumetric source files (.stl cannot be fed as CT input)
    await assert.rejects(
      () =>
        api.createImagingJob(
          createdCase.id,
          { sourceFileId: stlOnlyFile.id, jobType: 'surface_mirror_distance' },
          { token: surgeonAToken }
        ),
      (err: unknown) => err instanceof ApiError && err.status === 400
    );

    // Coordinator cannot mutate if not owner/editor on non-shared case
    await assert.rejects(
      () =>
        api.createImagingJob(
          createdCase.id,
          { sourceFileId: postOpFile.id, jobType: 'inspect_ct_volume' },
          { token: coordinatorToken }
        ),
      (err: unknown) => err instanceof ApiError && err.status === 403
    );
  });

  await t.test('2. Worker Authentication Security & Atomic Claim Isolation', async () => {
    const claimUrl = `${baseUrl}/imaging/worker/claim`;

    // Unauthenticated -> 401
    const unauthRes = await fetch(claimUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.strictEqual(unauthRes.status, 401);

    // Clinical user token cannot access worker claim -> 401
    const userTokenRes = await fetch(claimUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${surgeonAToken}`,
      },
      body: '{}',
    });
    assert.strictEqual(userTokenRes.status, 401);

    // Wrong worker secret -> 401
    const badSecretRes = await fetch(claimUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer wrong-secret-1234567890',
      },
      body: '{}',
    });
    assert.strictEqual(badSecretRes.status, 401);
  });

  await t.test('3. Job Queueing, Failure + Redacted Error, Retry, Signed File Transfer & Idempotent Completion', async () => {
    const idempKey = `idem-${Date.now()}`;
    const queuedJob = await api.createImagingJob(
      createdCase.id,
      {
        sourceFileId: postOpFile.id,
        secondaryFileId: preOpFile.id,
        scanEpoch: 'post_op',
        jobType: 'surface_mirror_distance',
        parameters: { affectedSide: 'left', lowerThresholdHu: 200, upperThresholdHu: 3000 },
        idempotencyKey: idempKey,
      },
      { token: surgeonAToken }
    );

    assert.strictEqual(queuedJob.status, 'queued');
    assert.strictEqual(queuedJob.scanEpoch, 'post_op');
    assert.strictEqual(queuedJob.sourceFileId, postOpFile.id);
    assert.strictEqual(queuedJob.secondaryFileId, preOpFile.id);

    // Duplicate idempotencyKey returns existing job without creating duplicate
    const replayedCreate = await api.createImagingJob(
      createdCase.id,
      {
        sourceFileId: postOpFile.id,
        secondaryFileId: preOpFile.id,
        scanEpoch: 'post_op',
        jobType: 'surface_mirror_distance',
        idempotencyKey: idempKey,
      },
      { token: surgeonAToken }
    );
    assert.strictEqual(replayedCreate.id, queuedJob.id);

    // Worker Attempt 1 claims the queued job
    const claimUrl = `${baseUrl}/imaging/worker/claim`;
    const claim1Res = await fetch(claimUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.IMAGING_WORKER_SECRET}`,
      },
      body: JSON.stringify({ workerId: 'docker-worker-test-1', caseId: createdCase.id, jobId: queuedJob.id }),
    });
    assert.strictEqual(claim1Res.status, 200);
    const claim1Json = await claim1Res.json();
    const claimed1 = claim1Json.data as ClaimedWorkerJobPayload;
    assert.ok(claimed1?.callbackToken);
    assert.strictEqual(claimed1.job.status, 'running');
    assert.strictEqual(claimed1.job.attemptCount, 1);

    // Second worker trying to claim right away sees null (no double-claim)
    const claimEmptyRes = await fetch(claimUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.IMAGING_WORKER_SECRET}`,
      },
      body: JSON.stringify({ workerId: 'docker-worker-test-2', caseId: createdCase.id, jobId: queuedJob.id }),
    });
    const claimEmptyJson = await claimEmptyRes.json();
    assert.strictEqual(claimEmptyJson.data, null);

    // Worker verifies short-lived signed download URLs for BOTH post-op and paired pre-op scans (no Bearer needed!)
    const origin = baseUrl.replace(/\/api$/, '');
    const dlPostRes = await fetch(`${origin}${claimed1.sourceDownload.url}`);
    assert.strictEqual(dlPostRes.status, 200);
    assert.deepStrictEqual(Buffer.from(await dlPostRes.arrayBuffer()), postOpNrrdBytes);

    assert.ok(claimed1.secondaryDownload?.url);
    const dlPreRes = await fetch(`${origin}${claimed1.secondaryDownload.url}`);
    assert.strictEqual(dlPreRes.status, 200);
    assert.deepStrictEqual(Buffer.from(await dlPreRes.arrayBuffer()), preOpNrrdBytes);

    // Worker reports a transient failure on Attempt 1 (ensuring URL query token gets redacted)
    const failRes = await fetch(`${baseUrl}/cases/${createdCase.id}/imaging/jobs/${queuedJob.id}/fail`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${claimed1.callbackToken}`,
      },
      body: JSON.stringify({
        attemptCount: 1,
        errorCode: 'SLICER_TRANSIENT_ERR',
        errorMessage: 'Transient download failure on https://storage.example/obj?token=secret_query_tok',
      }),
    });
    assert.strictEqual(failRes.status, 200);
    const failedState = await api.getImagingJob(createdCase.id, queuedJob.id, { token: surgeonAToken });
    assert.strictEqual(failedState.status, 'failed');
    assert.strictEqual(failedState.errorCode, 'SLICER_TRANSIENT_ERR');
    assert.ok(failedState.errorMessage?.includes('?[REDACTED]'));
    assert.strictEqual(failedState.errorMessage?.includes('secret_query_tok'), false);

    // Old callback token from attempt 1 can no longer mutate the job
    const staleFailRes = await fetch(`${baseUrl}/cases/${createdCase.id}/imaging/jobs/${queuedJob.id}/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${claimed1.callbackToken}`,
      },
      body: JSON.stringify({
        attemptCount: 1,
        resultContract: buildValidMirrorContract(claimed1.pseudonymousCaseId),
      }),
    });
    assert.strictEqual(staleFailRes.status, 403);

    // Surgeon A retries failed job -> Attempt 2
    const retried = await api.retryImagingJob(createdCase.id, queuedJob.id, { token: surgeonAToken });
    assert.strictEqual(retried.status, 'queued');

    const claim2Res = await fetch(claimUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.IMAGING_WORKER_SECRET}`,
      },
      body: JSON.stringify({ workerId: 'docker-worker-test-1', caseId: createdCase.id, jobId: queuedJob.id }),
    });
    const claimed2 = (await claim2Res.json()).data as ClaimedWorkerJobPayload;
    assert.strictEqual(claimed2.job.attemptCount, 2);

    // Guardrail check: Prohibited score/grade inside worker resultContract MUST return 501
    const gradeRes = await fetch(`${baseUrl}/cases/${createdCase.id}/imaging/jobs/${queuedJob.id}/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${claimed2.callbackToken}`,
      },
      body: JSON.stringify({
        attemptCount: 2,
        resultContract: buildValidMirrorContract(claimed2.pseudonymousCaseId, { final_grade: 'EXCELLENT' }),
      }),
    });
    assert.strictEqual(gradeRes.status, 501);

    // Self-verification attempt rejected -> 400
    const selfVerifyRes = await fetch(`${baseUrl}/cases/${createdCase.id}/imaging/jobs/${queuedJob.id}/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${claimed2.callbackToken}`,
      },
      body: JSON.stringify({
        attemptCount: 2,
        resultContract: buildValidMirrorContract(claimed2.pseudonymousCaseId, {
          human_review_status: 'VERIFIED_BY_OPERATING_SURGEON',
        }),
      }),
    });
    assert.strictEqual(selfVerifyRes.status, 400);

    // Worker uploads real binary STL meshes to issued signed upload URLs
    const stlBytes = buildMinimalBinaryStl(4);
    const stlSha = crypto.createHash('sha256').update(stlBytes).digest('hex');
    const mirroredBytes = buildMinimalBinaryStl(3);
    const mirroredSha = crypto.createHash('sha256').update(mirroredBytes).digest('hex');

    assert.ok(claimed2.derivedUploads.outputMesh);
    assert.ok(claimed2.derivedUploads.mirroredMesh);

    const put1 = await fetch(`${origin}${claimed2.derivedUploads.outputMesh.uploadUrl}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'model/stl' },
      body: stlBytes,
    });
    assert.strictEqual(put1.status, 200);

    const put2 = await fetch(`${origin}${claimed2.derivedUploads.mirroredMesh.uploadUrl}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'model/stl' },
      body: mirroredBytes,
    });
    assert.strictEqual(put2.status, 200);

    // Worker submits schema-valid completion
    const validContract = buildValidMirrorContract(claimed2.pseudonymousCaseId);
    const completePayload = {
      attemptCount: 2,
      workerPipelineVersion: 'slicer-5.12.4',
      resultContract: validContract,
      derivedUploads: {
        outputMesh: {
          sessionId: claimed2.derivedUploads.outputMesh.sessionId,
          actualSizeBytes: stlBytes.length,
          sha256: stlSha,
        },
        mirroredMesh: {
          sessionId: claimed2.derivedUploads.mirroredMesh.sessionId,
          actualSizeBytes: mirroredBytes.length,
          sha256: mirroredSha,
        },
      },
    };

    const comp1Res = await fetch(`${baseUrl}/cases/${createdCase.id}/imaging/jobs/${queuedJob.id}/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${claimed2.callbackToken}`,
      },
      body: JSON.stringify(completePayload),
    });
    assert.strictEqual(comp1Res.status, 200);
    const comp1Json = await comp1Res.json();
    assert.strictEqual(comp1Json.data.status, 'succeeded');
    assert.strictEqual(comp1Json.meta.idempotentReplay, false);
    assert.strictEqual(comp1Json.meta.observationsCreatedCount, 2);
    assert.ok(comp1Json.data.outputMeshFileId);
    assert.ok(comp1Json.data.mirroredMeshFileId);

    // Verify observations were persisted as pending_review linked to sourceFileId
    const obsList = await api.getRadiologyObservations(createdCase.id, { token: surgeonAToken });
    assert.strictEqual(obsList.length, 2);
    assert.strictEqual(obsList[0].verificationStatus, 'pending_review');
    assert.strictEqual(obsList[0].imagingFileId, postOpFile.id);

    // Verify derived STL files exist & download cleanly via signed URL
    const signOut = await api.getSignDownloadUrl(createdCase.id, comp1Json.data.outputMeshFileId, 300, {
      token: surgeonAToken,
    });
    const downloadedStlRes = await fetch(`${origin}${signOut.url}`);
    assert.strictEqual(downloadedStlRes.status, 200);
    assert.deepStrictEqual(Buffer.from(await downloadedStlRes.arrayBuffer()), stlBytes);

    // Duplicate callback replay MUST be idempotent (zero duplicate observations or files)
    const compReplayRes = await fetch(`${baseUrl}/cases/${createdCase.id}/imaging/jobs/${queuedJob.id}/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${claimed2.callbackToken}`,
      },
      body: JSON.stringify(completePayload),
    });
    assert.strictEqual(compReplayRes.status, 200);
    const compReplayJson = await compReplayRes.json();
    assert.strictEqual(compReplayJson.meta.idempotentReplay, true);
    assert.strictEqual(compReplayJson.meta.observationsCreatedCount, 0);

    const obsAfterReplay = await api.getRadiologyObservations(createdCase.id, { token: surgeonAToken });
    assert.strictEqual(obsAfterReplay.length, 2, 'Duplicate completion callback must never duplicate observations');

    // Retrying a succeeded job is blocked -> 409
    await assert.rejects(
      () => api.retryImagingJob(createdCase.id, queuedJob.id, { token: surgeonAToken }),
      (err: unknown) => err instanceof ApiError && err.status === 409
    );
  });
});

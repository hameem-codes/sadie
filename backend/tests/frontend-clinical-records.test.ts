/**
 * ADRAB / SADIE Backend — Frontend Clinical Records Integration Tests (Phase 3)
 *
 * Verifies Phase 3 integration requirements (OP-15 to OP-21):
 * 1. OP-15 & OP-16: api.getExaminations / api.recordExamination (clinician attribution, timestamps, all 6 epistemic states).
 * 2. OP-17 & OP-18: api.getQuestionnaires / api.recordQuestionnaire (PROMs with item-level epistemic states).
 * 3. OP-19 & OP-20: api.getRadiologyObservations / api.recordRadiologyObservation (raw observations & provenance).
 * 4. OP-21: api.verifyRadiologyObservation (verify, refute, amend with reviewer attribution & role enforcement).
 * 5. Refresh persistence: saved clinical records persist across subsequent reads.
 * 6. Clinical Safety Invariant: strictly rejects scores, grades, predictions, and recommendations.
 * 7. Access isolation & error handling: throws ApiError without silent mock fallback.
 */

import test from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { VercelRequest, VercelResponse } from '@vercel/node';

// API Handlers
import casesRootHandler from '../../api/cases/index.js';
import caseItemHandler from '../../api/cases/[id].js';
import caseClinicalExamsHandler from '../../api/cases/[id]/clinical/examinations.js';
import caseClinicalQuestionnairesHandler from '../../api/cases/[id]/clinical/questionnaires.js';
import caseClinicalRadiologyHandler from '../../api/cases/[id]/clinical/radiology/index.js';
import caseClinicalRadiologyVerifyHandler from '../../api/cases/[id]/clinical/radiology/[obsId]/verify.js';

// Frontend API Service Under Test
import { api, ApiError } from '../../src/services/api.js';
import type { EpistemicState } from '../../src/types/index.js';

let server: http.Server;
let baseUrl: string;

test.before(async () => {
  server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = urlObj.pathname.replace(/\/+$/, '') || '/';
      const query: Record<string, string> = Object.fromEntries(urlObj.searchParams);

      let body: unknown = {};
      if (req.method && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
        const raw = await new Promise<string>((resolve, reject) => {
          const chunks: Buffer[] = [];
          req.on('data', (c) => chunks.push(Buffer.from(c)));
          req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
          req.on('error', reject);
        });
        if (raw.trim()) {
          try {
            body = JSON.parse(raw);
          } catch {
            body = {};
          }
        }
      }

      const vRes = res as unknown as VercelResponse;
      if (!vRes.status) {
        vRes.status = (code: number) => {
          res.statusCode = code;
          return vRes;
        };
      }
      if (!vRes.json) {
        vRes.json = (data: unknown) => {
          if (!res.headersSent) {
            res.setHeader('Content-Type', 'application/json');
          }
          res.end(JSON.stringify(data));
          return vRes;
        };
      }
      if (!vRes.send) {
        vRes.send = (data: unknown) => {
          res.end(typeof data === 'string' ? data : JSON.stringify(data));
          return vRes;
        };
      }

      const vReq = req as unknown as VercelRequest;
      vReq.query = query;
      vReq.body = body;

      if (pathname === '/api/cases') {
        return await casesRootHandler(vReq, vRes);
      }

      const match = pathname.match(/^\/api\/cases\/([^/]+)(?:\/(.*))?$/);
      if (match) {
        const caseId = decodeURIComponent(match[1]);
        const subPath = match[2] || '';
        vReq.query.id = caseId;
        vReq.query.caseId = caseId;

        if (!subPath) {
          return await caseItemHandler(vReq, vRes);
        }
        if (subPath === 'clinical/examinations') {
          return await caseClinicalExamsHandler(vReq, vRes);
        }
        if (subPath === 'clinical/questionnaires') {
          return await caseClinicalQuestionnairesHandler(vReq, vRes);
        }
        if (subPath === 'clinical/radiology') {
          return await caseClinicalRadiologyHandler(vReq, vRes);
        }
        const radVerifyMatch = subPath.match(/^clinical\/radiology\/([^/]+)\/verify$/);
        if (radVerifyMatch) {
          vReq.query.obsId = decodeURIComponent(radVerifyMatch[1]);
          return await caseClinicalRadiologyVerifyHandler(vReq, vRes);
        }
      }

      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: 'Route not found' } }));
    } catch (err: any) {
      if (!res.headersSent) {
        res.statusCode = err?.status || 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ success: false, error: { message: err?.message || 'Server error' } }));
      }
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}/api`;
  process.env.VITE_API_BASE_URL = baseUrl;
});

test.after(async () => {
  if (server) {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
  delete process.env.VITE_API_BASE_URL;
});

// ============================================================================
// Phase 3 Frontend Clinical Records Integration Tests
// ============================================================================

test('Phase 3 Integration: OP-15 & OP-16 Examinations preserve all 6 epistemic states & attribution', async () => {
  const createdCase = await api.createCase({
    patientName: 'Synthetic Clinical Exam Patient',
    procedure: 'Bimaxillary Osteotomy',
  });

  const allStates: EpistemicState[] = [
    'observed',
    'missing',
    'not_assessed',
    'not_applicable',
    'uncertain',
    'conflicting',
  ];

  for (const state of allStates) {
    const rec = await api.recordExamination(createdCase.id, {
      domain: `Domain_${state}`,
      clinicalStage: 'Post-op Week 6',
      examDate: '2026-11-29',
      epistemicState: state,
      stateReason: state !== 'observed' ? `Reason for ${state}` : undefined,
      notes: `Synthetic raw note for epistemic state ${state}`,
    });

    assert.ok(rec.id, 'Examination record must have an ID');
    assert.strictEqual(rec.caseId, createdCase.id);
    assert.strictEqual(rec.epistemicState, state);
    assert.ok(rec.examinerId, 'Must preserve examinerId');
    assert.ok(rec.examinerRole, 'Must preserve examinerRole');
    assert.ok(rec.createdAt, 'Must preserve createdAt timestamp');
  }

  // Simulate browser refresh retrieval
  const fetched = await api.getExaminations(createdCase.id);
  assert.strictEqual(fetched.length, 6, 'All 6 examination records must persist across refresh');
  for (const state of allStates) {
    assert.ok(fetched.some((e) => e.epistemicState === state), `Missing persisted state ${state}`);
  }
});

test('Phase 3 Integration: OP-17 & OP-18 Patient Questionnaires (PROMs) persist item-level states', async () => {
  const createdCase = await api.createCase({
    patientName: 'Synthetic PROM Patient',
    procedure: 'Mandibular Advancement',
  });

  const prom = await api.recordQuestionnaire(createdCase.id, {
    instrumentName: 'FACE-Q Craniofacial',
    instrumentVersion: '2.0',
    respondentType: 'patient',
    completionDate: '2026-11-28',
    epistemicState: 'observed',
    responses: [
      {
        itemCode: 'FQ_SYMMETRY',
        question: 'Facial symmetry satisfaction',
        rawValue: 4,
        epistemicState: 'observed',
      },
      {
        itemCode: 'FQ_SPEECH',
        question: 'Post-op articulation clarity',
        epistemicState: 'not_assessed',
        notes: 'Deferred until splint removal',
      },
    ],
  });

  assert.ok(prom.id);
  assert.strictEqual(prom.instrumentName, 'FACE-Q Craniofacial');
  assert.strictEqual(prom.responses.length, 2);
  assert.ok(prom.recordedBy);
  assert.ok(prom.createdAt);

  const fetched = await api.getQuestionnaires(createdCase.id);
  assert.strictEqual(fetched.length, 1);
  assert.strictEqual(fetched[0].id, prom.id);
  assert.strictEqual(fetched[0].responses[1].epistemicState, 'not_assessed');
});

test('Phase 3 Integration: OP-19, OP-20 & OP-21 Radiological Observations & Verification Lifecycle', async () => {
  const createdCase = await api.createCase({
    patientName: 'Synthetic Radiology Patient',
    procedure: 'Le Fort I Osteotomy',
    isShared: true,
  });

  // OP-20: Record raw observation
  const obs1 = await api.recordRadiologyObservation(createdCase.id, {
    anatomicalRegion: 'Left Condylar Head',
    observationText: 'Cortical continuity intact within glenoid fossa without step-off.',
    observationSource: 'CBCT',
    observationMethod: '3d_multiplanar_reconstruction',
    measurementValue: 1.8,
    measurementUnit: 'mm',
    epistemicState: 'observed',
  });

  const obs2 = await api.recordRadiologyObservation(createdCase.id, {
    anatomicalRegion: 'Right Maxillary Sinus',
    observationText: 'Beam-hardening artifact from fixation plate obscures medial wall.',
    observationSource: 'CT 3D',
    observationMethod: 'visual_inspection',
    epistemicState: 'uncertain',
    epistemicNotes: 'Metal scatter present',
  });

  assert.strictEqual(obs1.verificationStatus, 'pending_review');
  assert.strictEqual(obs2.verificationStatus, 'pending_review');

  // OP-21: Verify obs1
  const verifiedObs1 = await api.verifyRadiologyObservation(
    createdCase.id,
    obs1.id,
    'verified',
    undefined,
    { token: 'test-token-attending-surgeon' }
  );
  assert.strictEqual(verifiedObs1.verificationStatus, 'verified');
  assert.ok(verifiedObs1.reviewerId);
  assert.strictEqual(verifiedObs1.reviewerRole, 'Attending Surgeon');
  assert.ok(verifiedObs1.reviewTimestamp);

  // OP-21: Amend obs2
  const amendedObs2 = await api.verifyRadiologyObservation(
    createdCase.id,
    obs2.id,
    'amended',
    'Amended: Scatter limits lateral wall visualization; medial wall appears continuous.',
    { token: 'test-token-radiologist' }
  );
  assert.strictEqual(amendedObs2.verificationStatus, 'amended');
  assert.ok(amendedObs2.observationText.startsWith('Amended:'));
  assert.strictEqual(amendedObs2.reviewerRole, 'Radiologist');

  // OP-21: Refute check (using a 3rd observation)
  const obs3 = await api.recordRadiologyObservation(createdCase.id, {
    anatomicalRegion: 'Nasal Septum',
    observationText: 'Suspected 3mm deviation.',
    observationSource: 'Cephalogram',
    observationMethod: 'manual_caliper',
    epistemicState: 'conflicting',
  });
  const refutedObs3 = await api.verifyRadiologyObservation(
    createdCase.id,
    obs3.id,
    'refuted',
    undefined,
    { token: 'test-token-chief-surgeon' }
  );
  assert.strictEqual(refutedObs3.verificationStatus, 'refuted');

  // OP-19: Retrieve & verify refresh persistence
  const fetched = await api.getRadiologyObservations(createdCase.id);
  assert.strictEqual(fetched.length, 3);
  assert.strictEqual(fetched.find((o) => o.id === obs1.id)?.verificationStatus, 'verified');
  assert.strictEqual(fetched.find((o) => o.id === obs2.id)?.verificationStatus, 'amended');
  assert.strictEqual(fetched.find((o) => o.id === obs3.id)?.verificationStatus, 'refuted');
});

test('Phase 3 Integration: Role enforcement blocks Surgical Resident from verifying radiology', async () => {
  const createdCase = await api.createCase(
    { patientName: 'Shared Verification Case', procedure: 'ZMC Repair', isShared: true },
    { token: 'test-token-attending-surgeon' }
  );

  const obs = await api.recordRadiologyObservation(
    createdCase.id,
    {
      anatomicalRegion: 'Infraorbital Rim',
      observationText: 'Step deformity measured at 0.5mm.',
      observationSource: 'CBCT',
      observationMethod: 'manual_caliper',
    },
    { token: 'test-token-attending-surgeon' }
  );

  await assert.rejects(
    async () => {
      await api.verifyRadiologyObservation(
        createdCase.id,
        obs.id,
        'verified',
        undefined,
        { token: 'test-token-senior-resident' }
      );
    },
    (err: ApiError) => {
      assert.strictEqual(err.status, 403);
      return true;
    }
  );
});

test('Phase 3 Integration: Clinical safety invariant rejects scores, grades, and predictions', async () => {
  const createdCase = await api.createCase({
    patientName: 'Safety Invariant Patient',
    procedure: 'Genioplasty',
  });

  // Attempt to inject prohibited fields via raw payload
  await assert.rejects(
    async () => {
      await api.recordRadiologyObservation(createdCase.id, {
        anatomicalRegion: 'Chin',
        observationText: 'Normal healing',
        observationSource: 'CBCT',
        observationMethod: 'visual_inspection',
        healingGrade: 'A+',
      } as any);
    },
    (err: ApiError) => {
      assert.strictEqual(err.status, 400);
      assert.ok(err.message.includes('SAFETY INVARIANT VIOLATION'));
      return true;
    }
  );
});

test('Phase 3 Integration: Missing case throws 404 ApiError without silent mock fallback', async () => {
  await assert.rejects(
    async () => {
      await api.getExaminations('case-non-existent-phase3');
    },
    (err: ApiError) => {
      assert.ok(err instanceof ApiError);
      assert.strictEqual(err.status, 404);
      return true;
    }
  );
});

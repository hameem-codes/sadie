/**
 * ADRAB / SADIE Backend — Frontend Case Management Integration Tests
 *
 * Verifies Phase 1 integration requirements:
 * 1. api.getCases: listing, search serialization, procedure/status/tab filtering.
 * 2. api.getCaseById: retrieval of case details and null return on 404.
 * 3. api.createCase: creation with validation and SQLite persistence.
 * 4. api.updateCase: PATCH updates with persistence.
 * 5. api.deleteCase: DELETE soft-archive according to backend behavior.
 * 6. api.duplicateCase: POST duplication as new draft.
 * 7. Error handling: 400 validation error, 401 unauthorized, 404 not found, 501 guardrail.
 * 8. Network failure handling: ApiError with NETWORK_ERROR thrown, zero silent mock fallback.
 * 9. Refresh persistence: data persists across subsequent requests.
 */

import test from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { VercelRequest, VercelResponse } from '@vercel/node';

// API Handlers
import casesRootHandler from '../../api/cases/index.js';
import caseItemHandler from '../../api/cases/[id].js';
import caseDuplicateHandler from '../../api/cases/[id]/duplicate.js';
import caseAnalyzeHandler from '../../api/cases/[id]/analyze.js';

// Frontend API Service Under Test
import { api, apiFetch, ApiError, getAuthToken } from '../../src/services/api.js';
import type { CaseItem } from '../../src/types/index.js';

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
        const action = match[2];
        vReq.query.id = caseId;
        vReq.query.caseId = caseId;

        if (!action) {
          return await caseItemHandler(vReq, vRes);
        }
        if (action === 'duplicate') {
          return await caseDuplicateHandler(vReq, vRes);
        }
        if (action === 'analyze') {
          return await caseAnalyzeHandler(vReq, vRes);
        }
      }

      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: 'Route not found' } }));
    } catch (err: any) {
      if (!res.headersSent) {
        res.statusCode = 500;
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
// Phase 1 Frontend Integration Test Cases
// ============================================================================

test('Phase 1 Integration: OP-01 api.getCases loads cases and unwraps response envelope', async () => {
  const cases = await api.getCases();

  assert.ok(Array.isArray(cases), 'api.getCases() must return an array');
  assert.ok(cases.length > 0, 'Cases list should contain seeded cases');

  const first = cases[0];
  assert.ok(first.id, 'CaseItem must have an id');
  assert.ok(first.caseNumber, 'CaseItem must have a caseNumber');
  assert.ok(first.patientName, 'CaseItem must have a patientName');
  assert.ok(first.procedure, 'CaseItem must have a procedure');
  assert.ok(first.stage, 'CaseItem must have a stage');
  assert.ok(first.status, 'CaseItem must have a status');
});

test('Phase 1 Integration: OP-01 api.getCases supports search, procedure, and tab filtering', async () => {
  // Test search query serialization
  const searchResults = await api.getCases({ search: 'Le Fort' });
  assert.ok(Array.isArray(searchResults), 'Search should return array');

  // Test procedure filter
  const osteotomyCases = await api.getCases({ procedure: 'Bimaxillary Osteotomy' });
  assert.ok(Array.isArray(osteotomyCases));
  for (const c of osteotomyCases) {
    assert.strictEqual(c.procedure, 'Bimaxillary Osteotomy');
  }

  // Test tab 'all'
  const allCases = await api.getCases({ tab: 'all' });
  assert.ok(allCases.length >= osteotomyCases.length);
});

test('Phase 1 Integration: OP-03 api.createCase persists a new surgical case record', async () => {
  const newCasePayload: Partial<CaseItem> = {
    patientName: 'Sarah Jenkins',
    patientId: 'MRN-902100',
    age: 28,
    gender: 'Female',
    procedure: 'Bimaxillary Osteotomy',
    stage: 'Pre-Operative Planning',
    notes: 'Virtual surgical planning for maxillomandibular advancement.',
  };

  const created = await api.createCase(newCasePayload);

  assert.ok(created.id, 'Created case must have an id');
  assert.ok(created.caseNumber, 'Created case must have an auto-generated caseNumber');
  assert.strictEqual(created.patientName, 'Sarah Jenkins');
  assert.strictEqual(created.procedure, 'Bimaxillary Osteotomy');
  assert.strictEqual(created.status, 'draft');

  // OP-02 Verification: Retrieve the newly created case by ID
  const retrieved = await api.getCaseById(created.id);
  assert.ok(retrieved, 'Should retrieve newly created case by ID');
  assert.strictEqual(retrieved?.id, created.id);
  assert.strictEqual(retrieved?.patientName, 'Sarah Jenkins');
  assert.strictEqual(retrieved?.notes, 'Virtual surgical planning for maxillomandibular advancement.');
});

test('Phase 1 Integration: OP-02 api.getCaseById returns null for non-existent case', async () => {
  const nonExistent = await api.getCaseById('case-missing-999999');
  assert.strictEqual(nonExistent, null, 'Non-existent case should return null');
});

test('Phase 1 Integration: OP-04 api.updateCase updates case metadata and persists changes', async () => {
  // Create a case to update
  const initial = await api.createCase({
    patientName: 'Update Test Patient',
    procedure: 'Genioplasty',
    stage: 'Pre-Operative Planning',
    notes: 'Initial pre-op notes',
  });

  // Update notes and stage
  const updated = await api.updateCase(initial.id, {
    stage: 'Immediate Post-Op (24-48h)',
    notes: 'Genioplasty complete. Chin point advanced 6mm.',
  });

  assert.strictEqual(updated.id, initial.id);
  assert.strictEqual(updated.stage, 'Immediate Post-Op (24-48h)');
  assert.strictEqual(updated.notes, 'Genioplasty complete. Chin point advanced 6mm.');

  // Verify persistence on fresh read
  const freshRead = await api.getCaseById(initial.id);
  assert.strictEqual(freshRead?.stage, 'Immediate Post-Op (24-48h)');
  assert.strictEqual(freshRead?.notes, 'Genioplasty complete. Chin point advanced 6mm.');
});

test('Phase 1 Integration: OP-06 api.duplicateCase duplicates case as a new draft', async () => {
  const source = await api.createCase({
    patientName: 'Duplicate Source Patient',
    procedure: 'Le Fort I Osteotomy',
    stage: 'Pre-Operative Planning',
    notes: 'Original osteotomy plan.',
  });

  const duplicated = await api.duplicateCase(source.id);

  assert.ok(duplicated.id, 'Duplicated case must have a distinct ID');
  assert.notStrictEqual(duplicated.id, source.id, 'Duplicated case ID must differ from source');
  assert.ok(duplicated.caseNumber.includes('COPY'), 'Duplicated case number must contain COPY');
  assert.strictEqual(duplicated.procedure, source.procedure);
  assert.strictEqual(duplicated.status, 'draft');
});

test('Phase 1 Integration: OP-05 api.deleteCase soft-archives case and excludes from list', async () => {
  const toDelete = await api.createCase({
    patientName: 'Delete Test Patient',
    procedure: 'BSSO (Bilateral Sagittal Split)',
    stage: 'Pre-Operative Planning',
  });

  const deleteResult = await api.deleteCase(toDelete.id);
  assert.strictEqual(deleteResult, true, 'api.deleteCase should return true on success');

  // Verify it is excluded from normal listing
  const allCases = await api.getCases();
  const foundInList = allCases.some((c) => c.id === toDelete.id);
  assert.strictEqual(foundInList, false, 'Deleted case must be excluded from active case listing');

  // Verify getCaseById returns null for soft-deleted case
  const getDeleted = await api.getCaseById(toDelete.id);
  assert.strictEqual(getDeleted, null, 'Deleted case should return null on getCaseById');
});

test('Phase 1 Integration: Refresh persistence - records remain across multiple reads', async () => {
  const caseItem = await api.createCase({
    caseNumber: `MX-PERSIST-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
    patientName: 'Persistence Verification Patient',
    procedure: 'Distraction Osteogenesis',
    stage: 'Pre-Operative Planning',
    notes: 'Latency period day 5.',
  });

  // Simulate multiple page navigation/refresh requests
  const read1 = await api.getCaseById(caseItem.id);
  const read2 = await api.getCaseById(caseItem.id);
  const allCases = await api.getCases();
  const read3 = allCases.find((c) => c.id === caseItem.id);

  assert.ok(read1);
  assert.ok(read2);
  assert.ok(read3);
  assert.strictEqual(read1?.patientName, 'Persistence Verification Patient');
  assert.strictEqual(read2?.patientName, 'Persistence Verification Patient');
  assert.strictEqual(read3?.patientName, 'Persistence Verification Patient');
});

test('Phase 1 Integration: Backend validation errors throw ApiError with status 400', async () => {
  try {
    // Missing required procedure
    await api.createCase({
      patientName: 'Missing Procedure Patient',
      procedure: '' as any,
    });
    assert.fail('Should have thrown ApiError on invalid payload');
  } catch (err) {
    assert.ok(err instanceof ApiError, 'Error must be an ApiError instance');
    assert.strictEqual(err.status, 400, 'HTTP status must be 400');
    assert.strictEqual(err.code, 'BAD_REQUEST');
  }
});

test('Phase 1 Integration: Unauthorized requests throw ApiError with status 401', async () => {
  try {
    // Make request with explicit empty token
    await apiFetch('/cases', {
      method: 'GET',
      token: '', // No token provided
    });
    assert.fail('Should have thrown ApiError on unauthorized request');
  } catch (err) {
    assert.ok(err instanceof ApiError, 'Error must be an ApiError instance');
    assert.strictEqual(err.status, 401, 'HTTP status must be 401');
    assert.strictEqual(err.code, 'UNAUTHORIZED');
  }
});

test('Phase 1 Integration: Expired or invalid session tokens throw ApiError with status 401', async () => {
  try {
    await apiFetch('/cases', {
      method: 'GET',
      token: 'expired-or-tampered-jwt-token-string',
    });
    assert.fail('Should have thrown ApiError on expired/invalid session token');
  } catch (err) {
    assert.ok(err instanceof ApiError, 'Error must be an ApiError instance');
    assert.strictEqual(err.status, 401, 'HTTP status must be 401');
    assert.strictEqual(err.code, 'UNAUTHORIZED');
  }
});

test('Phase 1 Integration: Duplicate case numbers throw ApiError with status 409 CONFLICT', async () => {
  const uniqueNum = `MX-CONFLICT-${Date.now()}`;
  // Create first case
  await api.createCase({
    caseNumber: uniqueNum,
    patientName: 'Original Case Patient',
    procedure: 'Le Fort I Osteotomy',
  });

  // Attempt to create second case with exact same caseNumber
  try {
    await api.createCase({
      caseNumber: uniqueNum,
      patientName: 'Colliding Case Patient',
      procedure: 'Genioplasty',
    });
    assert.fail('Should have thrown ApiError on duplicate caseNumber');
  } catch (err) {
    assert.ok(err instanceof ApiError, 'Error must be an ApiError instance');
    assert.strictEqual(err.status, 409, 'HTTP status must be 409 for duplicate conflict');
    assert.strictEqual(err.code, 'CONFLICT');
    assert.ok(err.message.includes('already exists'));
  }
});

test('Phase 1 Integration: Network failures throw ApiError with status 0 and NETWORK_ERROR', async () => {
  // Save active base and point to non-listening port
  process.env.VITE_API_BASE_URL = 'http://127.0.0.1:59999/api';

  try {
    await api.getCases();
    assert.fail('Should have thrown ApiError on network failure');
  } catch (err) {
    assert.ok(err instanceof ApiError, 'Error must be an ApiError instance');
    assert.strictEqual(err.status, 0, 'Network failure status must be 0');
    assert.strictEqual(err.code, 'NETWORK_ERROR');
  } finally {
    process.env.VITE_API_BASE_URL = baseUrl;
  }
});

test('Phase 1 Integration: OP-07 api.runAnalysis strictly triggers HTTP 501 CLINICAL_GUARDRAIL_BLOCKED', async () => {
  try {
    await api.runAnalysis('case-test-1');
    assert.fail('Should have thrown ApiError for blocked clinical analysis');
  } catch (err) {
    assert.ok(err instanceof ApiError, 'Error must be an ApiError instance');
    assert.strictEqual(err.status, 501, 'HTTP status must be 501');
    assert.strictEqual(err.code, 'CLINICAL_GUARDRAIL_BLOCKED');
    assert.ok(err.message.includes('Automated clinical evaluation'));
  }
});

/**
 * ADRAB / SADIE Backend — Comprehensive Frontend API Contract Tests
 *
 * Verifies that all HTTP API route handlers conform to the contract
 * expected by the frontend (src/services/api.ts, src/types/index.ts):
 *
 * 1. Cases: list, filter, create, get, update, duplicate, delete
 * 2. Case Files: list, upload-url, confirm, signed download, delete
 * 3. Copilot: conversations list, create, rename, messages, delete
 * 4. Users: list, get, invite, update, toggle status
 * 5. Knowledge & Rubrics: documents, criteria, versions
 * 6. Clinical Analysis Guardrail: strict HTTP 501 blocking
 * 7. Error handling & envelopes: 400, 401, 403, 404, 405, 501
 */

import test from 'node:test';
import assert from 'node:assert';
import type { VercelRequest, VercelResponse } from '@vercel/node';

// API Handlers
import casesRootHandler from '../../api/cases/index.js';
import caseItemHandler from '../../api/cases/[id].js';
import caseDuplicateHandler from '../../api/cases/[id]/duplicate.js';
import caseAnalyzeHandler from '../../api/cases/[id]/analyze.js';
import caseFilesRootHandler from '../../api/cases/[id]/files/index.js';
import caseFileUploadUrlHandler from '../../api/cases/[id]/files/upload-url.js';
import caseFileConfirmHandler from '../../api/cases/[id]/files/confirm.js';
import caseFileDownloadHandler from '../../api/cases/[id]/files/[fileId]/download.js';
import caseFileItemHandler from '../../api/cases/[id]/files/[fileId]/index.js';
import caseFileSignHandler from '../../api/cases/[id]/files/[fileId]/sign.js';
import clinicalExamsHandler from '../../api/cases/[id]/clinical/examinations.js';
import clinicalQuestionnairesHandler from '../../api/cases/[id]/clinical/questionnaires.js';
import clinicalRadiologyHandler from '../../api/cases/[id]/clinical/radiology/index.js';
import clinicalRadiologyVerifyHandler from '../../api/cases/[id]/clinical/radiology/[obsId]/verify.js';
import copilotConvosHandler from '../../api/copilot/conversations/index.js';
import copilotConvoItemHandler from '../../api/copilot/conversations/[id]/index.js';
import copilotMessagesHandler from '../../api/copilot/conversations/[id]/messages.js';
import usersRootHandler from '../../api/users/index.js';
import userItemHandler from '../../api/users/[id].js';
import knowledgeDocsHandler from '../../api/knowledge/documents.js';
import rubricCriteriaHandler from '../../api/rubrics/criteria.js';
import rubricVersionsHandler from '../../api/rubrics/versions.js';
import healthHandler from '../../api/health.js';
import researchSourcesHandler from '../../api/research/sources.js';
import researchQueryHandler from '../../api/research/query.js';

import type { ApiResponse } from '../types/api.js';
import type { CaseItem, UserItem, CopilotConversation, CopilotMessage, KnowledgeDocument, RubricCriterion, RubricVersion } from '../../src/types/index.js';

/**
 * Helper to invoke an API handler with mocked VercelRequest and VercelResponse
 */
interface MockReqOptions {
  method: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: unknown;
  token?: string;
}

interface MockResResult<T = unknown> {
  statusCode: number;
  headers: Record<string, string>;
  data: ApiResponse<T> | null;
  rawBody: unknown;
}

async function invokeHandler<T = unknown>(
  handler: (req: VercelRequest, res: VercelResponse) => Promise<unknown>,
  options: MockReqOptions
): Promise<MockResResult<T>> {
  let statusCode = 200;
  const headers: Record<string, string> = {};
  let data: ApiResponse<T> | null = null;
  let rawBody: unknown = null;

  const reqHeaders: Record<string, string> = {
    ...(options.headers || {}),
  };

  if (options.token !== undefined) {
    if (options.token) {
      reqHeaders.authorization = `Bearer ${options.token}`;
    }
  } else {
    // Default to authorized Chief Surgeon unless explicitly overridden
    reqHeaders.authorization = 'Bearer test-token-chief-surgeon';
  }

  const req = {
    method: options.method,
    query: options.query || {},
    headers: reqHeaders,
    body: options.body || {},
  } as unknown as VercelRequest;

  const res = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(body: ApiResponse<T>) {
      data = body;
      rawBody = body;
      return this;
    },
    send(body: unknown) {
      rawBody = body;
      return this;
    },
  } as unknown as VercelResponse;

  await handler(req, res);

  return { statusCode, headers, data, rawBody };
}

// ============================================================================
// 1. CASES CONTRACT TESTS
// ============================================================================

test('Contract: GET /api/cases returns standardized envelope and matches CaseItem structure', async () => {
  const res = await invokeHandler<CaseItem[]>(casesRootHandler, {
    method: 'GET',
    query: { tab: 'all' },
  });

  assert.strictEqual(res.statusCode, 200);
  assert.ok(res.data);
  assert.strictEqual(res.data.success, true);
  assert.ok(Array.isArray(res.data.data), 'data must be an array');
  assert.ok(res.data.meta?.count !== undefined, 'meta.count should be present');
  assert.ok(res.data.meta?.timestamp, 'meta.timestamp should be present');

  if (res.data.data.length > 0) {
    const c = res.data.data[0];
    assert.ok(typeof c.id === 'string', 'CaseItem.id must be string');
    assert.ok(typeof c.caseNumber === 'string', 'CaseItem.caseNumber must be string');
    assert.ok(typeof c.patientName === 'string', 'CaseItem.patientName must be string');
    assert.ok(typeof c.procedure === 'string', 'CaseItem.procedure must be string');
    assert.ok(typeof c.stage === 'string', 'CaseItem.stage must be string');
    assert.ok(typeof c.status === 'string', 'CaseItem.status must be string');
  }
});

test('Contract: GET /api/cases supports search and procedure filtering', async () => {
  const res = await invokeHandler<CaseItem[]>(casesRootHandler, {
    method: 'GET',
    query: { search: 'Vance' },
  });

  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.data?.success, true);
  assert.ok(Array.isArray(res.data?.data));
});

test('Contract: POST /api/cases creates new case and returns HTTP 201 with CaseItem', async () => {
  const newCasePayload = {
    patientName: 'Jane Contract Patient',
    procedure: 'Le Fort I Osteotomy',
    stage: 'Pre-Operative Planning',
    age: 34,
    gender: 'Female',
    notes: 'Contract test surgical case notes.',
  };

  const res = await invokeHandler<CaseItem>(casesRootHandler, {
    method: 'POST',
    body: newCasePayload,
  });

  assert.strictEqual(res.statusCode, 201);
  assert.ok(res.data?.success);
  const created = res.data?.data;
  assert.ok(created?.id);
  assert.strictEqual(created?.patientName, 'Jane Contract Patient');
  assert.strictEqual(created?.procedure, 'Le Fort I Osteotomy');
  assert.strictEqual(created?.status, 'draft');

  // Verify GET /api/cases/:id retrieves this case
  const getRes = await invokeHandler<CaseItem>(caseItemHandler, {
    method: 'GET',
    query: { id: created.id },
  });

  assert.strictEqual(getRes.statusCode, 200);
  assert.strictEqual(getRes.data?.data?.id, created.id);
  assert.strictEqual(getRes.data?.data?.patientName, 'Jane Contract Patient');

  // Verify PATCH /api/cases/:id updates case metadata
  const patchRes = await invokeHandler<CaseItem>(caseItemHandler, {
    method: 'PATCH',
    query: { id: created.id },
    body: { notes: 'Updated notes via contract test' },
  });

  assert.strictEqual(patchRes.statusCode, 200);
  assert.strictEqual(patchRes.data?.data?.notes, 'Updated notes via contract test');

  // Verify POST /api/cases/:id/duplicate creates a duplicated draft
  const dupRes = await invokeHandler<CaseItem>(caseDuplicateHandler, {
    method: 'POST',
    query: { id: created.id },
  });

  assert.strictEqual(dupRes.statusCode, 201);
  assert.ok(dupRes.data?.data?.id);
  assert.notStrictEqual(dupRes.data?.data?.id, created.id);
  assert.ok(dupRes.data?.data?.caseNumber.includes('COPY'));

  // Verify DELETE /api/cases/:id soft deletes case
  const delRes = await invokeHandler<{ success: boolean; id: string }>(caseItemHandler, {
    method: 'DELETE',
    query: { id: created.id },
  });

  assert.strictEqual(delRes.statusCode, 200);
  assert.strictEqual(delRes.data?.data?.success, true);
});

test('Contract: POST /api/cases/:id/analyze strictly returns HTTP 501 CLINICAL_GUARDRAIL_BLOCKED', async () => {
  const res = await invokeHandler<never>(caseAnalyzeHandler, {
    method: 'POST',
    query: { id: 'case-test-safety' },
  });

  assert.strictEqual(res.statusCode, 501);
  assert.strictEqual(res.data?.success, false);
  assert.strictEqual(res.data?.error?.code, 'CLINICAL_GUARDRAIL_BLOCKED');
  assert.ok(res.data?.error?.message.includes('Automated clinical evaluation'));
  assert.ok(res.data?.meta?.timestamp);
});

// ============================================================================
// 2. CASE FILES CONTRACT TESTS
// ============================================================================

test('Contract: Case Files endpoints (list, upload-url, confirm, download, delete)', async () => {
  // 1. Create a case for file operations
  const caseRes = await invokeHandler<CaseItem>(casesRootHandler, {
    method: 'POST',
    body: {
      patientName: 'Imaging Test Patient',
      procedure: 'ZMC Fracture Repair',
      stage: 'Pre-Operative Planning',
    },
  });
  const caseId = caseRes.data!.data!.id;

  // 2. GET /api/cases/:id/files -> empty list initially
  const listRes = await invokeHandler<unknown[]>(caseFilesRootHandler, {
    method: 'GET',
    query: { id: caseId },
  });
  assert.strictEqual(listRes.statusCode, 200);
  assert.ok(Array.isArray(listRes.data?.data));

  // 3. POST /api/cases/:id/files/upload-url -> request direct upload session
  const uploadUrlRes = await invokeHandler<{
    sessionId: string;
    uploadUrl: string;
    transport: string;
    storagePath: string;
  }>(caseFileUploadUrlHandler, {
    method: 'POST',
    query: { id: caseId },
    body: {
      filename: 'preop_facial_ct.dcm',
      fileSizeBytes: 1024 * 1024 * 10, // 10 MB
      mimeType: 'application/dicom',
    },
  });

  assert.strictEqual(uploadUrlRes.statusCode, 201);
  assert.ok(uploadUrlRes.data?.data?.sessionId);
  assert.ok(uploadUrlRes.data?.data?.uploadUrl);
  assert.ok(uploadUrlRes.data?.data?.storagePath);

  const sessionId = uploadUrlRes.data!.data!.sessionId;
  const storagePath = uploadUrlRes.data!.data!.storagePath;

  // Write simulated payload to storage location so confirmation verifies object existence
  const fs = await import('node:fs');
  const path = await import('node:path');
  const crypto = await import('node:crypto');
  const localTarget = path.isAbsolute(storagePath)
    ? storagePath
    : path.resolve('data/private_storage', storagePath);

  fs.mkdirSync(path.dirname(localTarget), { recursive: true });
  const payload = Buffer.from('DICOM_SIMULATED_TEST_PAYLOAD');
  fs.writeFileSync(localTarget, payload);
  const hash = crypto.createHash('sha256').update(payload).digest('hex');

  // 4. POST /api/cases/:id/files/confirm -> confirm upload metadata
  const confirmRes = await invokeHandler<{
    id: string;
    name: string;
    storagePath: string;
    sha256Hash: string;
  }>(caseFileConfirmHandler, {
    method: 'POST',
    query: { id: caseId },
    body: {
      sessionId,
      actualSizeBytes: payload.length,
      clientSha256: hash,
    },
  });

  assert.strictEqual(confirmRes.statusCode, 200);
  assert.ok(confirmRes.data?.data?.id);
  const fileId = confirmRes.data!.data!.id;

  // 5. GET /api/cases/:id/files/:fileId/download -> download authorization
  const downloadRes = await invokeHandler(caseFileDownloadHandler, {
    method: 'GET',
    query: { id: caseId, fileId },
  });
  assert.strictEqual(downloadRes.statusCode, 200);
  assert.ok(downloadRes.headers['content-type']);
  assert.ok(downloadRes.headers['content-disposition']);

  // 6. DELETE /api/cases/:id/files/:fileId -> file deletion
  const delFileRes = await invokeHandler<{ success: boolean; fileId: string }>(caseFileItemHandler, {
    method: 'DELETE',
    query: { id: caseId, fileId },
  });
  assert.strictEqual(delFileRes.statusCode, 200);
  assert.strictEqual(delFileRes.data?.data?.success, true);
});

test('Contract: Case Files buffered upload (POST /files) and signed URL generation (POST /files/:id/sign)', async () => {
  // 1. Create a test case
  const caseRes = await invokeHandler<CaseItem>(casesRootHandler, {
    method: 'POST',
    body: {
      patientName: 'Buffered File Test Patient',
      procedure: 'Le Fort I Osteotomy',
      stage: 'Pre-Operative Planning',
    },
  });
  const caseId = caseRes.data!.data!.id;

  // 2. POST /api/cases/:id/files -> buffered upload <= 4.5 MB
  const uploadRes = await invokeHandler<{ id: string; name: string }>(caseFilesRootHandler, {
    method: 'POST',
    query: { id: caseId },
    body: {
      name: 'small_preop_slice.dcm',
      data: Buffer.from('DICOM_BUFFERED_DATA_BYTES').toString('base64'),
      mimeType: 'application/dicom',
      isKeyImaging: true,
    },
  });

  assert.strictEqual(uploadRes.statusCode, 201);
  assert.ok(uploadRes.data?.data?.id);
  const fileId = uploadRes.data!.data!.id;

  // 3. POST /api/cases/:id/files/:fileId/sign -> generate short-lived signed URL
  const signRes = await invokeHandler<{ url: string; token: string; expiresAt: string }>(caseFileSignHandler, {
    method: 'POST',
    query: { id: caseId, fileId },
    body: { expiresInSeconds: 600 },
  });

  assert.strictEqual(signRes.statusCode, 200);
  assert.ok(signRes.data?.data?.url);
  assert.ok(signRes.data?.data?.expiresAt);
});

// ============================================================================
// 3. CLINICAL RECORDS CONTRACT TESTS (Raw Attributable Observations)
// ============================================================================

test('Contract: Clinical Records endpoints (examinations, questionnaires, radiology observations & verification)', async () => {
  // 1. Create a test case for clinical records
  const caseRes = await invokeHandler<CaseItem>(casesRootHandler, {
    method: 'POST',
    body: {
      patientName: 'Clinical Records Patient',
      procedure: 'Bimaxillary Osteotomy',
      stage: 'Early Follow-up (6 Weeks)',
    },
  });
  const caseId = caseRes.data!.data!.id;

  // 2. Clinician Examination Notes: GET & POST /api/cases/:id/clinical/examinations
  const postExamRes = await invokeHandler<{ id: string; domain: string }>(clinicalExamsHandler, {
    method: 'POST',
    query: { id: caseId },
    body: {
      domain: 'Occlusal Alignment',
      clinicalStage: 'Early Follow-up (6 Weeks)',
      notes: 'Stable Class I canine relationship observed bilaterally.',
      epistemicState: 'observed',
    },
  });
  assert.strictEqual(postExamRes.statusCode, 201);
  assert.ok(postExamRes.data?.data?.id);

  const getExamsRes = await invokeHandler<unknown[]>(clinicalExamsHandler, {
    method: 'GET',
    query: { id: caseId },
  });
  assert.strictEqual(getExamsRes.statusCode, 200);
  assert.ok(Array.isArray(getExamsRes.data?.data));
  assert.strictEqual(getExamsRes.data!.data!.length, 1);

  // 3. Patient PROM Questionnaires: GET & POST /api/cases/:id/clinical/questionnaires
  const postPromRes = await invokeHandler<{ id: string; instrumentName: string }>(clinicalQuestionnairesHandler, {
    method: 'POST',
    query: { id: caseId },
    body: {
      instrumentName: 'Masticatory Function Questionnaire (MFQ-OMFS)',
      instrumentVersion: '2.1',
      responses: [
        { itemCode: 'MFQ-01', questionText: 'Chewing solid food', rawResponse: 'Mild difficulty', epistemicState: 'observed' },
      ],
    },
  });
  assert.strictEqual(postPromRes.statusCode, 201);
  assert.ok(postPromRes.data?.data?.id);

  const getPromsRes = await invokeHandler<unknown[]>(clinicalQuestionnairesHandler, {
    method: 'GET',
    query: { id: caseId },
  });
  assert.strictEqual(getPromsRes.statusCode, 200);
  assert.ok(Array.isArray(getPromsRes.data?.data));
  assert.strictEqual(getPromsRes.data!.data!.length, 1);

  // 4. Raw Radiology Observations: GET & POST /api/cases/:id/clinical/radiology
  const postRadRes = await invokeHandler<{ id: string; anatomicalRegion: string }>(clinicalRadiologyHandler, {
    method: 'POST',
    query: { id: caseId },
    body: {
      anatomicalRegion: 'Mandibular Condyle Left',
      observationText: 'Condyle concentric in fossa without torque.',
      observationSource: 'CBCT',
      observationMethod: '3d_multiplanar_reconstruction',
      measurementValue: 1.8,
      measurementUnit: 'mm',
      epistemicState: 'observed',
    },
  });
  assert.strictEqual(postRadRes.statusCode, 201);
  assert.ok(postRadRes.data?.data?.id);
  const obsId = postRadRes.data!.data!.id;

  const getRadsRes = await invokeHandler<unknown[]>(clinicalRadiologyHandler, {
    method: 'GET',
    query: { id: caseId },
  });
  assert.strictEqual(getRadsRes.statusCode, 200);
  assert.ok(Array.isArray(getRadsRes.data?.data));
  assert.strictEqual(getRadsRes.data!.data!.length, 1);

  // 5. Verification: PATCH /api/cases/:id/clinical/radiology/:obsId/verify
  const verifyRes = await invokeHandler<{ id: string; verificationStatus: string }>(clinicalRadiologyVerifyHandler, {
    method: 'PATCH',
    query: { id: caseId, obsId },
    body: {
      status: 'verified',
      amendedText: 'Verified by Chief Surgeon on coronal reconstruction.',
    },
  });
  assert.strictEqual(verifyRes.statusCode, 200);
  assert.strictEqual(verifyRes.data?.data?.verificationStatus, 'verified');
});

// ============================================================================
// 3. COPILOT CONTRACT TESTS
// ============================================================================

test('Contract: Copilot endpoints (list, create, rename, send message, delete)', async () => {
  // 1. GET /api/copilot/conversations -> list conversations
  const listRes = await invokeHandler<CopilotConversation[]>(copilotConvosHandler, {
    method: 'GET',
  });
  assert.strictEqual(listRes.statusCode, 200);
  assert.ok(Array.isArray(listRes.data?.data));

  // 2. POST /api/copilot/conversations -> create conversation
  const createRes = await invokeHandler<CopilotConversation>(copilotConvosHandler, {
    method: 'POST',
    body: { title: 'Contract Test Conversation' },
  });
  assert.strictEqual(createRes.statusCode, 201);
  const convo = createRes.data!.data!;
  assert.ok(convo.id);
  assert.strictEqual(convo.title, 'Contract Test Conversation');

  // 3. PATCH /api/copilot/conversations/:id -> rename conversation
  const renameRes = await invokeHandler(copilotConvoItemHandler, {
    method: 'PATCH',
    query: { id: convo.id },
    body: { title: 'Renamed Contract Review' },
  });
  assert.strictEqual(renameRes.statusCode, 200);

  // 4. POST /api/copilot/conversations/:id/messages -> send message and get assistant response
  const msgRes = await invokeHandler<CopilotMessage>(copilotMessagesHandler, {
    method: 'POST',
    query: { id: convo.id },
    body: { text: 'How do the radiographic observations compare with standard guidelines?' },
  });
  assert.strictEqual(msgRes.statusCode, 201);
  const aiMsg = msgRes.data!.data!;
  assert.strictEqual(aiMsg.role, 'assistant');
  assert.ok(aiMsg.content);
  assert.strictEqual(aiMsg.intent, 'case_review');

  // Guardrail verification: No fabricated clinical scores or fake nested cards
  assert.ok(!aiMsg.content.includes('94.6%'), 'Must NOT contain fake 94.6% score');

  // 5. DELETE /api/copilot/conversations/:id -> delete conversation
  const delRes = await invokeHandler(copilotConvoItemHandler, {
    method: 'DELETE',
    query: { id: convo.id },
  });
  assert.strictEqual(delRes.statusCode, 200);
});

// ============================================================================
// 4. USERS CONTRACT TESTS
// ============================================================================

test('Contract: Users endpoints (list, get, invite, update, toggle status)', async () => {
  // 1. GET /api/users -> list users
  const listRes = await invokeHandler<UserItem[]>(usersRootHandler, {
    method: 'GET',
  });
  assert.strictEqual(listRes.statusCode, 200);
  assert.ok(Array.isArray(listRes.data?.data));
  assert.ok(listRes.data!.data!.length >= 1);

  // 2. GET /api/users/:id -> get single user
  const chief = listRes.data!.data![0];
  const getRes = await invokeHandler<UserItem>(userItemHandler, {
    method: 'GET',
    query: { id: chief.id },
  });
  assert.strictEqual(getRes.statusCode, 200);
  assert.strictEqual(getRes.data?.data?.id, chief.id);

  // 3. POST /api/users -> invite new user
  const uniqueEmail = `invited-${Date.now()}@sadie-omfs.org`;
  const inviteRes = await invokeHandler<UserItem>(usersRootHandler, {
    method: 'POST',
    body: {
      name: 'Dr. Test Invited',
      email: uniqueEmail,
      role: 'Fellow',
      department: 'Maxillofacial Surgery',
    },
  });
  assert.strictEqual(inviteRes.statusCode, 201);
  const invitedUser = inviteRes.data!.data!;
  assert.strictEqual(invitedUser.email, uniqueEmail);
  assert.strictEqual(invitedUser.role, 'Fellow');

  // 4. PATCH /api/users/:id -> update user
  const updateRes = await invokeHandler<UserItem>(userItemHandler, {
    method: 'PATCH',
    query: { id: invitedUser.id },
    body: { department: 'Pediatric Craniofacial' },
  });
  assert.strictEqual(updateRes.statusCode, 200);
  assert.strictEqual(updateRes.data?.data?.department, 'Pediatric Craniofacial');

  // 5. PATCH /api/users/:id with toggleStatus -> toggle active/suspended
  const toggleRes = await invokeHandler<UserItem>(userItemHandler, {
    method: 'PATCH',
    query: { id: invitedUser.id },
    body: { toggleStatus: true },
  });
  assert.strictEqual(toggleRes.statusCode, 200);
  assert.strictEqual(toggleRes.data?.data?.status, 'Suspended');
});

// ============================================================================
// 5. KNOWLEDGE & RUBRICS CONTRACT TESTS
// ============================================================================

test('Contract: GET /api/knowledge/documents lists reference knowledge docs', async () => {
  const res = await invokeHandler<KnowledgeDocument[]>(knowledgeDocsHandler, {
    method: 'GET',
  });
  assert.strictEqual(res.statusCode, 200);
  assert.ok(Array.isArray(res.data?.data));
  assert.ok(res.data!.data!.length > 0);
  const doc = res.data!.data![0];
  assert.ok(doc.title);
  assert.ok(doc.category);
});

test('Contract: GET /api/rubrics/criteria lists clinical rubric criteria catalog', async () => {
  const res = await invokeHandler<RubricCriterion[]>(rubricCriteriaHandler, {
    method: 'GET',
  });
  assert.strictEqual(res.statusCode, 200);
  assert.ok(Array.isArray(res.data?.data));
  assert.ok(res.data!.data!.length >= 8);
  const crit = res.data!.data![0];
  assert.ok(crit.code);
  assert.ok(crit.domain);
});

test('Contract: GET /api/rubrics/versions lists rubric versions and changelog', async () => {
  const res = await invokeHandler<RubricVersion[]>(rubricVersionsHandler, {
    method: 'GET',
  });
  assert.strictEqual(res.statusCode, 200);
  assert.ok(Array.isArray(res.data?.data));
  assert.ok(res.data!.data!.length >= 1);
  const ver = res.data!.data![0];
  assert.ok(ver.version);
  assert.ok(Array.isArray(ver.changelog));
});

// ============================================================================
// 6. HEALTH & RESEARCH CONTRACT TESTS
// ============================================================================

test('Contract: GET /api/health returns health metadata and guardrail statuses', async () => {
  const res = await invokeHandler<{
    status: string;
    guardrails: Record<string, string>;
  }>(healthHandler, {
    method: 'GET',
    token: '', // Health check does not require auth
  });

  assert.strictEqual(res.statusCode, 200);
  assert.ok(res.data?.data?.status);
  assert.strictEqual(res.data?.data?.guardrails?.clinicalEvaluation, 'disabled_by_policy');
  assert.strictEqual(res.data?.data?.guardrails?.rubricScoring, 'disabled_by_policy');
});

test('Contract: Research endpoints (sources, query)', async () => {
  // 1. GET /api/research/sources
  const sourcesRes = await invokeHandler<unknown[]>(researchSourcesHandler, {
    method: 'GET',
  });
  assert.strictEqual(sourcesRes.statusCode, 200);
  assert.ok(Array.isArray(sourcesRes.data?.data));

  // 2. POST /api/research/query
  const queryRes = await invokeHandler<{
    answer: string;
    citations: unknown[];
  }>(researchQueryHandler, {
    method: 'POST',
    body: { query: 'What are the reported relapse rates in mandibular setbacks?' },
  });
  assert.strictEqual(queryRes.statusCode, 200);
  assert.ok(queryRes.data?.data?.answer);
  assert.ok(Array.isArray(queryRes.data?.data?.citations));
});

// ============================================================================
// 7. ERROR HANDLING & ENVELOPE CONTRACT TESTS
// ============================================================================

test('Contract: Unauthenticated requests return HTTP 401 Unauthorized envelope', async () => {
  const res = await invokeHandler<never>(casesRootHandler, {
    method: 'GET',
    token: '', // Empty token
  });

  assert.strictEqual(res.statusCode, 401);
  assert.strictEqual(res.data?.success, false);
  assert.strictEqual(res.data?.error?.code, 'UNAUTHORIZED');
  assert.ok(res.data?.error?.message);
  assert.ok(res.data?.meta?.timestamp);
});

test('Contract: Non-authorized role returns HTTP 403 Forbidden envelope', async () => {
  const res = await invokeHandler<never>(casesRootHandler, {
    method: 'POST',
    token: 'test-token-junior-resident', // Junior Resident cannot create surgical cases
    body: {
      patientName: 'Forbidden Test Patient',
      procedure: 'Le Fort I Osteotomy',
    },
  });

  assert.strictEqual(res.statusCode, 403);
  assert.strictEqual(res.data?.success, false);
  assert.strictEqual(res.data?.error?.code, 'FORBIDDEN');
});

test('Contract: Invalid payload returns HTTP 400 Bad Request envelope', async () => {
  const res = await invokeHandler<never>(casesRootHandler, {
    method: 'POST',
    body: {
      // Missing required procedure
      patientName: 'Missing Procedure Patient',
    },
  });

  assert.strictEqual(res.statusCode, 400);
  assert.strictEqual(res.data?.success, false);
  assert.strictEqual(res.data?.error?.code, 'BAD_REQUEST');
});

test('Contract: Non-existent resource returns HTTP 404 Not Found envelope', async () => {
  const res = await invokeHandler<never>(caseItemHandler, {
    method: 'GET',
    query: { id: 'non-existent-case-id-99999' },
  });

  assert.strictEqual(res.statusCode, 404);
  assert.strictEqual(res.data?.success, false);
  assert.strictEqual(res.data?.error?.code, 'NOT_FOUND');
});

test('Contract: Unsupported HTTP method returns HTTP 405 Method Not Allowed envelope', async () => {
  const res = await invokeHandler<never>(caseAnalyzeHandler, {
    method: 'GET', // Analyze only accepts POST
    query: { id: 'case-test' },
  });

  assert.strictEqual(res.statusCode, 405);
  assert.strictEqual(res.data?.success, false);
  assert.strictEqual(res.data?.error?.code, 'METHOD_NOT_ALLOWED');
});

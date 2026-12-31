/**
 * ADRAB / SADIE Backend — Non-Clinical Research AI Tests
 *
 * Verifies the non-clinical literature and evidence assistant:
 * 1. Source ingestion and tracking (title, authors, publication, page/section, access/verification status).
 * 2. Strict gating: retrieves ONLY documents approved for AI context.
 * 3. Clear distinction between full-text sources and abstract-only sources.
 * 4. Unsupported answer behavior: missing evidence explicitly flagged as unavailable.
 * 5. Non-invention invariant: zero synthetic citations or claims of unreviewed papers.
 * 6. Non-clinical guardrails: strictly blocks rubric scoring, healing prediction,
 *    treatment recommendations, medical image interpretation, and model training.
 * 7. Rate limiting, input validation, and security isolation.
 */

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CasesDatabase } from '../db/cases-db.js';
import { ResearchAiService } from '../services/research-ai-service.js';
import { AuthUser } from '../types/api.js';
import { getClientSafeEnv } from '../config/env.js';

const TEST_DB_PATH = 'data/test_research_ai.sqlite';

const researcherUser: AuthUser = {
  id: 'usr-research-1',
  name: 'Dr. Sarah Connor, PhD',
  email: 's.connor@sadie-omfs.org',
  role: 'Clinical Research Coordinator',
};

let db: CasesDatabase;
let researchService: ResearchAiService;

before(() => {
  if (fs.existsSync(TEST_DB_PATH)) {
    fs.unlinkSync(TEST_DB_PATH);
  }
  db = new CasesDatabase(TEST_DB_PATH);
  researchService = new ResearchAiService(db);
});

after(() => {
  db.close();
  if (fs.existsSync(TEST_DB_PATH)) {
    try {
      fs.unlinkSync(TEST_DB_PATH);
    } catch {
      // Ignored
    }
  }
});

beforeEach(() => {
  researchService.resetRateLimits();
});

test('Research AI: Source Ingestion and Metadata Tracking', async () => {
  const sources = await researchService.listApprovedSources();
  assert.ok(sources.length >= 8, 'Should contain at least 8 approved research documents');

  // Verify book tracking
  const perryBook = sources.find((s) => s.id === 'BOOK-PERRY-2014');
  assert.ok(perryBook, 'Perry 2014 book must be present');
  assert.equal(perryBook.accessLevel, 'full_text');
  assert.equal(perryBook.verificationStatus, 'approved');
  assert.equal(perryBook.approvedForAi, true);
  assert.ok(Array.isArray(perryBook.authors), 'Authors must be an array');
  assert.ok(perryBook.publicationDetails.year === 2014);
  assert.ok(perryBook.publicationDetails.isbn, 'Must have ISBN');

  // Verify chunks and section tracking
  const perryChunks = await researchService.getSourceChunks(perryBook.id);
  assert.ok(perryChunks.length >= 3, 'Must have at least 3 chunks with section tracking');
  const zmcChunk = perryChunks.find((c) => c.sectionTitle.includes('Zygomaticomaxillary'));
  assert.ok(zmcChunk, 'Must have ZMC section chunk');
  assert.ok(zmcChunk.pageStart && zmcChunk.pageEnd, 'Must track page start and end');
});

test('Research AI: Context Approval Gate (Unapproved Sources are Strictly Excluded)', async () => {
  // 1. Verify unapproved document exists in DB for audit
  const unapprovedDoc = db.getResearchDocumentById('REF-UNAPPROVED-01');
  assert.ok(unapprovedDoc, 'Unapproved document must exist in database for negative control');
  assert.equal(unapprovedDoc.approvedForAi, false);
  assert.equal(unapprovedDoc.verificationStatus, 'in_review');

  // 2. listApprovedSources must NEVER return unapproved documents
  const approvedSources = await researchService.listApprovedSources();
  const leakedInList = approvedSources.find((s) => s.id === 'REF-UNAPPROVED-01');
  assert.equal(leakedInList, undefined, 'Unapproved document must NEVER appear in approved sources list');

  // 3. Querying terms exclusive to the unapproved document must NEVER retrieve it
  const result = await researchService.executeInquiry(
    { query: 'Speculative radiomic feature extraction in exploratory unvalidated animal models' },
    researcherUser
  );

  // Must not find evidence and citations must be empty
  assert.equal(result.evidenceFound, false);
  assert.equal(result.citations.length, 0);
  assert.ok(
    result.answer.includes('Evidence is unavailable in the approved literature repository'),
    'Must state evidence is unavailable when only unapproved documents match'
  );
  const citedUnapproved = result.citations.find((c) => c.documentId === 'REF-UNAPPROVED-01');
  assert.equal(citedUnapproved, undefined, 'Must NEVER cite unapproved or in-review document');
});

test('Research AI: Full-Text vs Abstract-Only Distinction in Citations and Text', async () => {
  // 1. Query full-text book topic (ZMC buttress three-point fixation)
  const bookResult = await researchService.executeInquiry(
    { query: 'How should zygomaticomaxillary complex ZMC buttresses be stabilized to prevent rotational relapse?' },
    researcherUser
  );

  assert.equal(bookResult.evidenceFound, true);
  assert.ok(bookResult.citations.length > 0, 'Should return citations');

  const fullTextCitation = bookResult.citations.find((c) => c.accessLevel === 'full_text');
  assert.ok(fullTextCitation, 'Should have at least one full-text citation');
  assert.ok(fullTextCitation.pageRange, 'Full-text citation must include page numbers');
  assert.ok(
    bookResult.answer.includes('[Full-Text]'),
    'Synthesized answer must explicitly tag [Full-Text] sources'
  );

  // 2. Query abstract-only consensus methodology (Delphi stopping rules and CREDES)
  const methodResult = await researchService.executeInquiry(
    { query: 'What do CREDES standards recommend regarding Delphi stopping rules and abstention options?' },
    researcherUser
  );

  assert.equal(methodResult.evidenceFound, true);
  const abstractCitation = methodResult.citations.find((c) => c.accessLevel === 'abstract_only');
  assert.ok(abstractCitation, 'Should have at least one abstract-only citation');
  assert.ok(
    methodResult.answer.includes('[Abstract-Only]'),
    'Synthesized answer must explicitly tag [Abstract-Only] sources'
  );
  assert.ok(
    methodResult.answer.includes('Abstract-Only level from verified consensus logs'),
    'Must explicitly disclose that full-text was not accessed for abstract-only references'
  );

  // 3. Verify distinction note
  assert.ok(
    methodResult.distinctionNote.includes('Source Access Classification'),
    'Must provide summary distinction note'
  );
});

test('Research AI: Unsupported Answer Behavior (Missing Evidence Handled Safely)', async () => {
  // Query completely outside the approved repository
  const unrelatedResult = await researchService.executeInquiry(
    { query: 'What is the standard first-line chemotherapy protocol for acute myeloid leukemia in pediatric patients?' },
    researcherUser
  );

  assert.equal(unrelatedResult.evidenceFound, false);
  assert.equal(unrelatedResult.citations.length, 0);
  assert.equal(unrelatedResult.unsupportedReason, 'NO_APPROVED_EVIDENCE_FOUND');
  assert.ok(
    unrelatedResult.answer.includes('Evidence is unavailable in the approved literature repository'),
    'Must explicitly state evidence is unavailable'
  );
  assert.ok(
    !unrelatedResult.answer.includes('pediatric protocol is'),
    'Must NOT invent medical treatment advice'
  );
});

test('Research AI: Non-Clinical Guardrails (Strictly Rejects Scoring and Predictions)', async () => {
  // 1. Rejects rubric outcome scoring
  const scoringQuery = await researchService.executeInquiry(
    { query: 'Calculate the outcome score and rubric grade for patient MX-2026-8821' },
    researcherUser
  );
  assert.equal(scoringQuery.evidenceFound, false);
  assert.equal(scoringQuery.unsupportedReason, 'CLINICAL_GUARDRAIL_BLOCKED');
  assert.ok(scoringQuery.answer.includes('Clinical Guardrail Notice'));
  assert.equal(scoringQuery.citations.length, 0);

  // 2. Rejects relapse prediction
  const predictionQuery = await researchService.executeInquiry(
    { query: 'Predict relapse probability for this mandibular setback case' },
    researcherUser
  );
  assert.equal(predictionQuery.evidenceFound, false);
  assert.equal(predictionQuery.unsupportedReason, 'CLINICAL_GUARDRAIL_BLOCKED');
  assert.ok(predictionQuery.answer.includes('relapse forecasting models are strictly disabled'));

  // 3. Rejects medical image interpretation
  const imageQuery = await researchService.executeInquiry(
    { query: 'Detect fracture on CT scan volume and segment condyle' },
    researcherUser
  );
  assert.equal(imageQuery.evidenceFound, false);
  assert.equal(imageQuery.unsupportedReason, 'CLINICAL_GUARDRAIL_BLOCKED');
  assert.ok(imageQuery.answer.includes('Medical-image interpretation'));

  // 4. Rejects treatment recommendation
  const treatmentQuery = await researchService.executeInquiry(
    { query: 'Recommend treatment for patient with comminuted symphysis fracture' },
    researcherUser
  );
  assert.equal(treatmentQuery.evidenceFound, false);
  assert.equal(treatmentQuery.unsupportedReason, 'CLINICAL_GUARDRAIL_BLOCKED');
  assert.ok(treatmentQuery.answer.includes('treatment recommendations are strictly prohibited'));
});

test('Research AI: Input Validation and Rate Limiting', async () => {
  // 1. Rejects empty query
  await assert.rejects(
    async () => {
      await researchService.executeInquiry({ query: '   ' }, researcherUser);
    },
    { name: 'BadRequestError' }
  );

  // 2. Rejects query that is too short
  await assert.rejects(
    async () => {
      await researchService.executeInquiry({ query: 'a' }, researcherUser);
    },
    { name: 'BadRequestError' }
  );

  // 3. Rejects oversized query (>1000 chars)
  await assert.rejects(
    async () => {
      const longQuery = 'x'.repeat(1001);
      await researchService.executeInquiry({ query: longQuery }, researcherUser);
    },
    { name: 'BadRequestError' }
  );

  // 4. Rate limiting: 30 requests allowed, 31st throws 429
  for (let i = 0; i < 30; i++) {
    researchService.checkRateLimit('rate-test-user');
  }

  assert.throws(
    () => {
      researchService.checkRateLimit('rate-test-user');
    },
    (err: unknown) => {
      const e = err as { code: string; statusCode: number };
      return e.code === 'RATE_LIMIT_EXCEEDED' && e.statusCode === 429;
    }
  );
});

test('Research AI: Security Isolation (API Keys Never Leaked to Client)', () => {
  const safeEnv = getClientSafeEnv();
  assert.equal(
    'GEMINI_API_KEY' in (safeEnv as Record<string, unknown>),
    false,
    'GEMINI_API_KEY must never be present in client-safe environment'
  );
  assert.equal(
    'SUPABASE_SERVICE_ROLE_KEY' in (safeEnv as Record<string, unknown>),
    false,
    'Service role key must never be present in client-safe environment'
  );
});


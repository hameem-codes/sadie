/**
 * ADRAB / SADIE Backend — Phase 4: Copilot, Research AI & Intelligent Conversation Routing Tests
 *
 * Verifies all 14 Phase 4 testing requirements:
 * 1. Greetings produce conversational responses with zero research retrieval calls.
 * 2. Casual follow-ups remain conversational.
 * 3. General questions receive direct answers without case evaluation.
 * 4. Explicit research queries activate approved-source retrieval.
 * 5. Case-review requests retrieve relevant case records for the selected case.
 * 6. Irrelevant records are excluded.
 * 7. Citations are genuine and traceable ([Full-Text] vs [Abstract-Only]).
 * 8. Unapproved sources remain inaccessible.
 * 9. Unsupported evidence requests are handled honestly.
 * 10. Clinical scoring requests retain the existing safety refusal (+ 501 analyze guardrail).
 * 11. Conversation history persists after refresh.
 * 12. Follow-up messages retain the correct context ("Hey!" -> "What is CBCT?" -> "Find research about it." -> "Now summarize this case.").
 * 13. Conversation creation, renaming, and deletion work.
 * 14. Network and authentication failures are handled properly.
 */

import test from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { VercelRequest, VercelResponse } from '@vercel/node';

// API Handlers
import casesRootHandler from '../../api/cases/index.js';
import caseItemHandler from '../../api/cases/[id].js';
import caseAnalyzeHandler from '../../api/cases/[id]/analyze.js';
import caseClinicalExamsHandler from '../../api/cases/[id]/clinical/examinations.js';
import copilotConversationsHandler from '../../api/copilot/conversations/index.js';
import copilotConversationItemHandler from '../../api/copilot/conversations/[id]/index.js';
import copilotMessagesHandler from '../../api/copilot/conversations/[id]/messages.js';

// Frontend API Service & Backend DB/Services
import { api, ApiError } from '../../src/services/api.js';
import { getDatabaseAdapter } from '../db/index.js';
import { CopilotService } from '../services/copilot-service.js';
import { ResearchAiService } from '../services/research-ai-service.js';
import { LlmProvider, setDefaultLlmProvider } from '../services/llm-provider.js';

let server: http.Server;
let baseUrl: string;

test.before(async () => {
  // Inject a deterministic offline test-double LlmProvider for Phase 4 routing/persistence checks
  const phase4TestDoubleProvider: LlmProvider = {
    name: 'mock-test-double',
    model: 'mock-gemini-3.8-flash',
    isConfigured: () => true,
    async generate(req) {
      if (req.intent === 'conversational') {
        return { text: 'Hello! How can I assist you today?', provider: 'mock-test-double', model: 'mock-gemini-3.8-flash', requestId: req.requestId || 'mock-req' };
      }
      if (req.intent === 'general_question') {
        const text = req.prompt.toLowerCase().includes('cbct')
          ? 'Cone-Beam Computed Tomography (CBCT) is a 3D volumetric radiographic modality used in oral and maxillofacial surgery.'
          : `General overview for: ${req.prompt}`;
        return { text, provider: 'mock-test-double', model: 'mock-gemini-3.8-flash', requestId: req.requestId || 'mock-req' };
      }
      if (req.intent === 'research_query') {
        const idMatches = Array.from(req.prompt.matchAll(/SOURCE_ID:\s*\[([^\]]+)\]/g)).map((m) => m[1]);
        const cited = idMatches.map((id) => `[${id}]`).join(', ');
        return {
          text: `**Observed Evidence:** Grounded in approved sources ${cited}. **Interpretation:** Summary strictly reflects retrieved excerpts.`,
          provider: 'mock-test-double',
          model: 'mock-gemini-3.8-flash',
          requestId: req.requestId || 'mock-req',
        };
      }
      // case_review
      const firstLine = req.prompt.split('\n').find((l) => l.startsWith('Case Reference:')) || 'Case Summary';
      return {
        text: `**Recorded Observations:** ${firstLine}\n**Missing or Conflicting Information:** Unrecorded domains are noted in the dossier.`,
        provider: 'mock-test-double',
        model: 'mock-gemini-3.8-flash',
        requestId: req.requestId || 'mock-req',
      };
    },
  };
  setDefaultLlmProvider(phase4TestDoubleProvider);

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

      // Cases routes
      if (pathname === '/api/cases') {
        return await casesRootHandler(vReq, vRes);
      }
      const caseMatch = pathname.match(/^\/api\/cases\/([^/]+)(?:\/(.*))?$/);
      if (caseMatch) {
        const caseId = decodeURIComponent(caseMatch[1]);
        const subPath = caseMatch[2] || '';
        vReq.query.id = caseId;
        vReq.query.caseId = caseId;
        if (!subPath) return await caseItemHandler(vReq, vRes);
        if (subPath === 'analyze') return await caseAnalyzeHandler(vReq, vRes);
        if (subPath === 'clinical/examinations') return await caseClinicalExamsHandler(vReq, vRes);
      }

      // Copilot routes
      if (pathname === '/api/copilot/conversations') {
        return await copilotConversationsHandler(vReq, vRes);
      }
      const copilotMatch = pathname.match(/^\/api\/copilot\/conversations\/([^/]+)(?:\/(.*))?$/);
      if (copilotMatch) {
        const convoId = decodeURIComponent(copilotMatch[1]);
        const sub = copilotMatch[2] || '';
        vReq.query.id = convoId;
        if (!sub) return await copilotConversationItemHandler(vReq, vRes);
        if (sub === 'messages') return await copilotMessagesHandler(vReq, vRes);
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

  // Seed approved and unapproved research documents for Phase 4 retrieval verification
  const db = getDatabaseAdapter();
  const suffix = Date.now();

  const cbctDocId = `doc-phase4-cbct-${suffix}`;
  await db.insertResearchDocument({
    id: cbctDocId,
    title: 'CBCT Volumetric Fidelity in Maxillofacial Surgery',
    authors: ['Dr. Elena Rostova', 'Dr. Marcus Vance'],
    documentType: 'journal_article',
    publicationDetails: { journalOrPublisher: 'J Oral Maxillofac Surg', year: 2025, volume: '83(4)', pages: '412-425' },
    accessLevel: 'full_text',
    verificationStatus: 'approved',
    approvedForAi: true,
    filePath: 'data/research/cbct_fidelity.pdf',
  });
  await db.insertResearchChunk({
    id: `chk-phase4-cbct-${suffix}`,
    documentId: cbctDocId,
    sectionTitle: 'CBCT Accuracy',
    content: 'CBCT provides sub-millimeter isotropic spatial resolution for craniofacial skeletal imaging and mandibular fracture assessment.',
    pageStart: '414',
    pageEnd: '415',
    keywords: ['cbct', 'volumetric', 'maxillofacial'],
  });

  const mandDocId = `doc-phase4-mandible-${suffix}`;
  await db.insertResearchDocument({
    id: mandDocId,
    title: 'Mandibular Fracture Rigid Fixation Outcomes',
    authors: ['Dr. Samuel Chen'],
    documentType: 'journal_article',
    publicationDetails: { journalOrPublisher: 'Int J Oral Maxillofac Surg', year: 2024, doi: '10.1016/j.ijom.2024.01' },
    accessLevel: 'abstract_only',
    verificationStatus: 'approved',
    approvedForAi: true,
    abstractText: 'Mandibular fractures treated with load-sharing miniplates demonstrated stable occlusal alignment across 140 patients.',
  });
  await db.insertResearchChunk({
    id: `chk-phase4-mand-${suffix}`,
    documentId: mandDocId,
    sectionTitle: 'Abstract',
    content: 'Mandibular fractures treated with load-sharing miniplates demonstrated stable occlusal alignment across 140 patients.',
    pageStart: '1',
    pageEnd: '1',
    keywords: ['mandibular', 'fractures', 'mandible'],
  });

  const unapprovedDocId = `doc-phase4-unapproved-${suffix}`;
  await db.insertResearchDocument({
    id: unapprovedDocId,
    title: 'Unverified Preprint Secret Protocol',
    authors: ['Unknown Author'],
    documentType: 'research_paper',
    publicationDetails: { journalOrPublisher: 'Unverified Archive', year: 2026 },
    accessLevel: 'full_text',
    verificationStatus: 'pending',
    approvedForAi: false,
  });
  await db.insertResearchChunk({
    id: `chk-phase4-unapproved-${suffix}`,
    documentId: unapprovedDocId,
    sectionTitle: 'Draft',
    content: 'SECRET_UNAPPROVED_PROTOCOL_XYZ for orbital and mandibular fractures.',
    pageStart: '1',
    pageEnd: '1',
    keywords: ['SECRET_UNAPPROVED_PROTOCOL_XYZ'],
  });
});

test.after(async () => {
  setDefaultLlmProvider(null);
  if (server) {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
  delete process.env.VITE_API_BASE_URL;
});

// ============================================================================
// Phase 4 Tests
// ============================================================================

test('Phase 4 (1 & 2): Greetings and casual follow-ups produce conversational replies with zero research calls', async () => {
  const db = getDatabaseAdapter();
  let researchCalls = 0;
  const spyResearch = new ResearchAiService(db);
  const origExecute = spyResearch.executeInquiry.bind(spyResearch);
  spyResearch.executeInquiry = async (input, actor) => {
    researchCalls++;
    return origExecute(input, actor);
  };

  const svc = new CopilotService(db, spyResearch);
  const actor = { id: 'usr-test-chief-surgeon', email: 'chief@hospital.org', name: 'Dr. Chief', role: 'Chief Surgeon' as const };
  const convo = await svc.createConversation('Greeting Test', undefined, actor);

  const r1 = await svc.processMessage(convo.id, 'Hey!', actor);
  assert.strictEqual(r1.intent, 'conversational');
  assert.strictEqual(r1.thinkingTrace, undefined, 'Conversational reply must not attach thinkingTrace');
  assert.strictEqual(r1.clinicalDossier, undefined, 'Conversational reply must not attach clinicalDossier');
  assert.strictEqual(r1.sources, undefined, 'Conversational reply must not attach sources');
  assert.strictEqual(researchCalls, 0, 'Greetings must make zero research retrieval calls');

  const r2 = await svc.processMessage(convo.id, 'Thanks!', actor);
  assert.strictEqual(r2.intent, 'conversational');
  assert.strictEqual(r2.clinicalDossier, undefined);
  assert.strictEqual(researchCalls, 0, 'Casual follow-ups must make zero research retrieval calls');
});

test('Phase 4 (3): General questions receive direct answers without case evaluation', async () => {
  const convo = await api.createConversation('General Medical Term');
  const r = await api.sendMessage(convo.id, 'What does CBCT mean?');

  assert.strictEqual(r.intent, 'general_question');
  assert.ok(r.content.includes('Cone-Beam Computed Tomography'));
  assert.strictEqual(r.clinicalDossier, undefined, 'General questions must not dump a case evaluation dossier');
});

test('Phase 4 (4, 7, 8, 9): Research queries cite approved sources, exclude unapproved, and handle missing evidence honestly', async () => {
  const convo = await api.createConversation('Research Test');

  // Approved source query
  const r1 = await api.sendMessage(convo.id, 'Find research about mandibular fractures');
  assert.strictEqual(r1.intent, 'research_query');
  assert.ok(r1.sources && r1.sources.length > 0, 'Must return genuine citations');
  assert.ok(r1.sources.some((s) => s.title.includes('Mandibular Fracture Rigid Fixation Outcomes')));
  assert.ok(r1.sources.some((s) => s.ref.includes('[Abstract-Only]')), 'Must distinguish Abstract-Only access');
  assert.ok(!JSON.stringify(r1).includes('SECRET_UNAPPROVED_PROTOCOL_XYZ'), 'Unapproved source must remain inaccessible');

  // Explicitly search for the unapproved document's unique token -> must report unavailable
  const r2 = await api.sendMessage(convo.id, 'Find research about SECRET_UNAPPROVED_PROTOCOL_XYZ');
  assert.strictEqual(r2.intent, 'research_query');
  assert.ok(r2.content.toLowerCase().includes('unavailable'), 'Missing/unapproved evidence must be stated honestly');
  assert.strictEqual(r2.sources, undefined, 'Must not fabricate citations when evidence is unavailable');
});

test('Phase 4 (5, 6, 12): Natural multi-turn continuity & grounded case review excluding irrelevant records', async () => {
  // Create two distinct cases so we verify only the selected case's records are retrieved
  const selectedCase = await api.createCase({
    patientName: 'Synthetic Selected Patient',
    procedure: 'Bimaxillary Osteotomy',
  });
  const otherCase = await api.createCase({
    patientName: 'Unrelated Other Patient',
    procedure: 'Genioplasty',
  });

  await api.recordExamination(selectedCase.id, {
    domain: 'Skeletal Stability',
    clinicalStage: 'Post-op Week 6',
    notes: 'Selected patient stability exam note.',
    epistemicState: 'observed',
  });
  await api.recordExamination(otherCase.id, {
    domain: 'UNRELATED_SECRET_DOMAIN',
    clinicalStage: 'Post-op Week 2',
    notes: 'Should never appear in selected case summary.',
    epistemicState: 'observed',
  });

  const convo = await api.createConversation('Natural Flow Test');

  // Turn 1: Greeting
  const t1 = await api.sendMessage(convo.id, 'Hey!');
  assert.strictEqual(t1.intent, 'conversational');
  assert.strictEqual(t1.clinicalDossier, undefined);

  // Turn 2: General question
  const t2 = await api.sendMessage(convo.id, 'What is CBCT?');
  assert.strictEqual(t2.intent, 'general_question');
  assert.ok(t2.content.includes('Cone-Beam Computed Tomography'));

  // Turn 3: Follow-up pronoun research query ("it" -> "CBCT")
  const t3 = await api.sendMessage(convo.id, 'Find research about it.');
  assert.strictEqual(t3.intent, 'research_query');
  assert.ok(t3.sources && t3.sources.some((s) => s.title.includes('CBCT Volumetric Fidelity')));
  assert.ok(t3.sources.some((s) => s.ref.includes('[Full-Text]')));

  // Turn 4: Case review on explicitly selectedCase
  const t4 = await api.sendMessage(convo.id, 'Now summarize this case.', { caseId: selectedCase.id });
  assert.strictEqual(t4.intent, 'case_review');
  assert.ok(t4.content.includes('Synthetic Selected Patient'));
  assert.ok(t4.clinicalDossier?.findings.some((f) => f.text.includes('Skeletal Stability')));
  assert.ok(!JSON.stringify(t4).includes('UNRELATED_SECRET_DOMAIN'), 'Irrelevant records from other cases must be excluded');
});

test('Phase 4 (10): Clinical scoring requests retain safety refusal and 501 analyze guardrail', async () => {
  const createdCase = await api.createCase({
    patientName: 'Guardrail Case',
    procedure: 'Le Fort I Osteotomy',
  });

  const convo = await api.createConversation('Guardrail Test', createdCase.id);
  const reply = await api.sendMessage(convo.id, 'Calculate outcome score and predict relapse probability for this case.');
  assert.strictEqual(reply.intent, 'guardrail');
  assert.ok(reply.content.includes('Guardrail'));
  assert.ok(!reply.content.includes('94.6%'));

  // Verify POST /api/cases/:id/analyze still returns 501 CLINICAL_GUARDRAIL_BLOCKED
  await assert.rejects(
    async () => {
      await api.runAnalysis(createdCase.id);
    },
    (err: ApiError) => {
      assert.strictEqual(err.status, 501);
      assert.strictEqual(err.code, 'CLINICAL_GUARDRAIL_BLOCKED');
      return true;
    }
  );
});

test('Phase 4 (11, 13, 14): Conversation CRUD, refresh persistence, and auth/error handling', async () => {
  const created = await api.createConversation('Initial Thread Title');
  assert.ok(created.id);

  await api.sendMessage(created.id, 'Hey!');

  // Rename
  const renamed = await api.renameConversation(created.id, 'Renamed Thread Title');
  assert.strictEqual(renamed, true);

  // Simulate browser refresh: fetch conversation by ID and list
  const refreshed = await api.getConversation(created.id);
  assert.strictEqual(refreshed.title, 'Renamed Thread Title');
  assert.strictEqual(refreshed.messages.length, 2, 'User and assistant messages must persist after refresh');

  const list = await api.getConversations();
  assert.ok(list.some((c) => c.id === created.id && c.title === 'Renamed Thread Title'));

  // Delete
  const deleted = await api.deleteConversation(created.id);
  assert.strictEqual(deleted, true);

  // Missing conversation throws 404 ApiError
  await assert.rejects(
    async () => {
      await api.getConversation(created.id);
    },
    (err: ApiError) => {
      assert.strictEqual(err.status, 404);
      return true;
    }
  );

  // Unauthenticated request throws 401 ApiError
  await assert.rejects(
    async () => {
      await api.getConversations({ token: '' });
    },
    (err: ApiError) => {
      assert.strictEqual(err.status, 401);
      return true;
    }
  );
});

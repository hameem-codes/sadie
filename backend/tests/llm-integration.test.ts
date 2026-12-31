/**
 * ADRAB / SADIE Backend — Phase 2A: Genuine LLM Integration Tests
 *
 * Covers:
 * 1. Real @google/genai SDK client initialization
 * 2. Missing API key -> explicit provider-unavailable state (503)
 * 3. Invalid API credentials -> 502 LLM_AUTH_ERROR (mocked)
 * 4. Provider timeout -> controlled retries + 504 LLM_TIMEOUT (mocked)
 * 5. Quota exhaustion -> 429 LLM_QUOTA_EXCEEDED (mocked)
 * 6. General question generation (mocked)
 * 7. Conversation continuity via history passing (mocked)
 * 8. Research answer with valid citations & approved-only gating (mocked)
 * 9. Fabricated citation rejection (mocked)
 * 10. No-evidence response without LLM call
 * 11. Case-context isolation (403 on unauthorized private case)
 * 12. Guardrail refusal before LLM generation (+ 501 analyze)
 * 13. Provider unavailable behavior end-to-end in CopilotService
 * 14. Optional LIVE_GEMINI_TESTS=true smoke test (disabled by default)
 */

import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CasesDatabase } from '../db/cases-db.js';
import { CasesService } from '../services/cases-service.js';
import { CopilotService } from '../services/copilot-service.js';
import { ResearchAiService } from '../services/research-ai-service.js';
import {
  GeminiLlmProvider,
  LlmProvider,
  LlmProviderUnavailableError,
  LlmAuthenticationError,
  LlmQuotaExceededError,
  LlmTimeoutError,
  LlmOutputValidationError,
  validateGeneratedCitations,
} from '../services/llm-provider.js';
import { AuthUser, ForbiddenError } from '../types/api.js';
import { getServerEnv, resetCachedEnv } from '../config/env.js';

const TEST_DB_PATH = 'data/test_llm_integration.sqlite';

const chiefSurgeon: AuthUser = {
  id: 'usr-llm-chief',
  name: 'Dr. Chief Surgeon',
  email: 'chief@sadie-omfs.org',
  role: 'Chief Surgeon',
};

const ownerSurgeon: AuthUser = {
  id: 'usr-llm-owner',
  name: 'Dr. Owner Surgeon',
  email: 'owner@sadie-omfs.org',
  role: 'Attending Surgeon',
};

const otherResident: AuthUser = {
  id: 'usr-llm-resident',
  name: 'Dr. Other Resident',
  email: 'resident@sadie-omfs.org',
  role: 'Resident',
};

let db: CasesDatabase;
let researchService: ResearchAiService;

test.before(() => {
  if (fs.existsSync(TEST_DB_PATH)) {
    fs.unlinkSync(TEST_DB_PATH);
  }
  db = new CasesDatabase(TEST_DB_PATH);
  researchService = new ResearchAiService(db);
});

test.after(() => {
  db.close();
  if (fs.existsSync(TEST_DB_PATH)) {
    try {
      fs.unlinkSync(TEST_DB_PATH);
    } catch {
      // Ignored
    }
  }
});

test('LLM Provider: Real @google/genai SDK client initializes cleanly', () => {
  const provider = new GeminiLlmProvider({
    apiKey: 'AIzaSyDummyTestKeyForInitOnly1234567890',
    model: 'gemini-3.8-flash',
  });
  assert.strictEqual(provider.name, 'gemini');
  assert.strictEqual(provider.model, 'gemini-3.8-flash');
  assert.strictEqual(provider.isConfigured(), true);
});

test('LLM Provider: Missing API key returns explicit provider-unavailable state', async () => {
  const provider = new GeminiLlmProvider({ apiKey: '' });
  assert.strictEqual(provider.isConfigured(), false);

  await assert.rejects(
    async () => {
      await provider.generate({
        systemInstruction: 'Test',
        prompt: 'What is CBCT?',
      });
    },
    (err: unknown) => {
      assert.ok(err instanceof LlmProviderUnavailableError);
      assert.strictEqual(err.statusCode, 503);
      assert.strictEqual(err.code, 'LLM_PROVIDER_UNAVAILABLE');
      return true;
    }
  );
});

test('[Mocked] LLM Provider: Invalid API credentials mapped to LlmAuthenticationError without secret leak', async () => {
  const provider = new GeminiLlmProvider({
    apiKey: 'invalid-secret-key-xyz-999999999',
    maxRetries: 1,
    clientFactory: () => ({
      models: {
        async generateContent() {
          const e = new Error('API_KEY_INVALID: API key not valid') as Error & { status?: number };
          e.status = 401;
          throw e;
        },
      },
    }),
  });

  await assert.rejects(
    async () => {
      await provider.generate({ systemInstruction: 'Test', prompt: 'Hello' });
    },
    (err: unknown) => {
      assert.ok(err instanceof LlmAuthenticationError);
      assert.strictEqual(err.statusCode, 502);
      assert.strictEqual(err.code, 'LLM_AUTH_ERROR');
      assert.ok(!err.message.includes('invalid-secret-key-xyz'), 'Secret key must never appear in error message');
      return true;
    }
  );
});

test('[Mocked] LLM Provider: Provider timeout retries and throws LlmTimeoutError', async () => {
  let attempts = 0;
  const provider = new GeminiLlmProvider({
    apiKey: 'test-key-timeout-1234567890',
    timeoutMs: 25,
    maxRetries: 1,
    sleepFn: async () => {},
    clientFactory: () => ({
      models: {
        async generateContent({ config }) {
          attempts++;
          return new Promise((_resolve, reject) => {
            config?.abortSignal?.addEventListener('abort', () => {
              const abortErr = new Error('The operation was aborted');
              abortErr.name = 'AbortError';
              reject(abortErr);
            });
          });
        },
      },
    }),
  });

  await assert.rejects(
    async () => {
      await provider.generate({ systemInstruction: 'Test', prompt: 'Explain Le Fort I' });
    },
    (err: unknown) => {
      assert.ok(err instanceof LlmTimeoutError);
      assert.strictEqual(err.statusCode, 504);
      assert.strictEqual(err.code, 'LLM_TIMEOUT');
      return true;
    }
  );
  assert.strictEqual(attempts, 2, 'Should perform 1 initial attempt + 1 retry on timeout');
});

test('[Mocked] LLM Provider: Quota exhaustion throws LlmQuotaExceededError (429) without retry storm', async () => {
  let attempts = 0;
  const provider = new GeminiLlmProvider({
    apiKey: 'test-key-quota-1234567890',
    maxRetries: 2,
    clientFactory: () => ({
      models: {
        async generateContent() {
          attempts++;
          const e = new Error('RESOURCE_EXHAUSTED: Quota exceeded for requests') as Error & { status?: number };
          e.status = 429;
          throw e;
        },
      },
    }),
  });

  await assert.rejects(
    async () => {
      await provider.generate({ systemInstruction: 'Test', prompt: 'Hello' });
    },
    (err: unknown) => {
      assert.ok(err instanceof LlmQuotaExceededError);
      assert.strictEqual(err.statusCode, 429);
      assert.strictEqual(err.code, 'LLM_QUOTA_EXCEEDED');
      return true;
    }
  );
  assert.strictEqual(attempts, 1, 'Quota exhaustion should not trigger retry storm');
});

test('[Mocked] Copilot: General question generation & conversation continuity', async () => {
  const capturedHistories: Array<Array<{ role: string; content: string }>> = [];
  const mockLlm: LlmProvider = {
    name: 'mock-gemini',
    model: 'gemini-3.8-flash',
    isConfigured: () => true,
    async generate(req) {
      capturedHistories.push((req.history || []).map((h) => ({ role: h.role, content: h.content })));
      if (req.intent === 'conversational') {
        return { text: 'Hello Dr. Chief! How can I help today?', provider: 'mock-gemini', model: 'gemini-3.8-flash', requestId: 'req-1' };
      }
      return {
        text: 'CBCT is a 3D cone-beam radiographic imaging modality used in maxillofacial surgery.',
        provider: 'mock-gemini',
        model: 'gemini-3.8-flash',
        requestId: 'req-2',
      };
    },
  };

  const copilot = new CopilotService(db, researchService, mockLlm);
  const convo = await copilot.createConversation('Continuity Test', undefined, chiefSurgeon);

  const r1 = await copilot.processMessage(convo.id, 'Hello!', chiefSurgeon);
  assert.strictEqual(r1.intent, 'conversational');
  assert.strictEqual(capturedHistories[0].length, 0);

  const r2 = await copilot.processMessage(convo.id, 'What is CBCT?', chiefSurgeon);
  assert.strictEqual(r2.intent, 'general_question');
  assert.ok(r2.content.includes('CBCT'));
  assert.strictEqual(r2.clinicalDossier, undefined);
  assert.strictEqual(capturedHistories[1].length, 2, 'Second turn must receive prior user + assistant history');
  assert.strictEqual(capturedHistories[1][0].content, 'Hello!');
});

test('[Mocked] Copilot: Research answer with valid citations & unapproved source exclusion', async () => {
  const mockLlm: LlmProvider = {
    name: 'mock-gemini',
    model: 'gemini-3.8-flash',
    isConfigured: () => true,
    async generate(req) {
      assert.ok(req.prompt.includes('BOOK-PERRY-2014'), 'Approved source ID must be provided to model');
      assert.ok(!req.prompt.includes('REF-UNAPPROVED-01'), 'Unapproved source must never enter prompt');
      return {
        text: '**Observed Evidence:** [BOOK-PERRY-2014] [Full-Text] describes ZMC fracture evaluation.\n**Interpretation:** Standard radiographic principles apply.',
        provider: 'mock-gemini',
        model: 'gemini-3.8-flash',
        requestId: 'req-res-1',
      };
    },
  };

  const copilot = new CopilotService(db, researchService, mockLlm);
  const convo = await copilot.createConversation('Research Citations Test', undefined, chiefSurgeon);
  const reply = await copilot.processMessage(convo.id, 'Find research about zygomaticomaxillary fractures', chiefSurgeon);

  assert.strictEqual(reply.intent, 'research_query');
  assert.ok(reply.content.includes('[BOOK-PERRY-2014]'));
  assert.ok(reply.sources && reply.sources.length > 0);
});

test('[Mocked] Copilot: Fabricated citation rejection blocks invented source IDs', async () => {
  // Direct unit check on validator
  const check = validateGeneratedCitations(
    'According to [BOOK-PERRY-2014] and [PAP-001] and [DOC-FAKE-999], outcomes are strong.',
    ['BOOK-PERRY-2014']
  );
  assert.strictEqual(check.valid, false);
  assert.deepStrictEqual(check.invalidCitations, ['PAP-001', 'DOC-FAKE-999']);

  // End-to-end CopilotService rejection
  const mockLlm: LlmProvider = {
    name: 'mock-gemini',
    model: 'gemini-3.8-flash',
    isConfigured: () => true,
    async generate() {
      return {
        text: 'According to [PAP-001] and [DOC-INVENTED-404], healing is complete.',
        provider: 'mock-gemini',
        model: 'gemini-3.8-flash',
        requestId: 'req-fab-1',
      };
    },
  };

  const copilot = new CopilotService(db, researchService, mockLlm);
  const convo = await copilot.createConversation('Fabricated Citation Test', undefined, chiefSurgeon);

  await assert.rejects(
    async () => {
      await copilot.processMessage(convo.id, 'Find research about zygomaticomaxillary fractures', chiefSurgeon);
    },
    (err: unknown) => {
      assert.ok(err instanceof LlmOutputValidationError);
      assert.strictEqual(err.code, 'LLM_CITATION_VALIDATION_FAILED');
      return true;
    }
  );
});

test('[Mocked] Copilot: No-evidence research query returns unavailable without calling LLM', async () => {
  let llmCalls = 0;
  const mockLlm: LlmProvider = {
    name: 'mock-gemini',
    model: 'gemini-3.8-flash',
    isConfigured: () => true,
    async generate() {
      llmCalls++;
      return { text: 'Should not be called', provider: 'mock-gemini', model: 'gemini-3.8-flash', requestId: 'x' };
    },
  };

  const copilot = new CopilotService(db, researchService, mockLlm);
  const convo = await copilot.createConversation('No Evidence Test', undefined, chiefSurgeon);
  const reply = await copilot.processMessage(
    convo.id,
    'Find research about quantum_flux_capacitor_osteotomy_999',
    chiefSurgeon
  );

  assert.strictEqual(reply.intent, 'research_query');
  assert.ok(reply.content.toLowerCase().includes('unavailable'));
  assert.strictEqual(llmCalls, 0, 'LLM must not be invoked when no approved evidence exists');
});

test('[Mocked] Copilot: Case-context isolation blocks unauthorized access to private cases', async () => {
  const casesService = new CasesService(db);
  const privateCase = await casesService.createCase(
    {
      patientName: 'Private Isolation Patient',
      age: 35,
      gender: 'Female',
      procedure: 'ZMC Fracture Repair',
      stage: 'Early Follow-up (6 Weeks)',
      surgeryDate: '2026-01-15',
      primarySurgeon: ownerSurgeon.name,
      isShared: false,
      notes: 'CONFIDENTIAL_PRIVATE_NOTE_XYZ',
    },
    ownerSurgeon
  );

  let llmCalls = 0;
  const mockLlm: LlmProvider = {
    name: 'mock-gemini',
    model: 'gemini-3.8-flash',
    isConfigured: () => true,
    async generate() {
      llmCalls++;
      return {
        text: '**Recorded Observations:** Private Isolation Patient.\n**Missing or Conflicting Information:** None.',
        provider: 'mock-gemini',
        model: 'gemini-3.8-flash',
        requestId: 'req-case-1',
      };
    },
  };

  const copilot = new CopilotService(db, researchService, mockLlm);
  const residentConvo = await copilot.createConversation('Resident Global Convo', undefined, otherResident);

  await assert.rejects(
    async () => {
      await copilot.processMessage(residentConvo.id, 'Summarize this case', otherResident, privateCase.id);
    },
    (err: unknown) => {
      assert.ok(err instanceof ForbiddenError);
      assert.strictEqual(err.statusCode, 403);
      return true;
    }
  );
  assert.strictEqual(llmCalls, 0, 'Unauthorized case review must be blocked before calling LLM');

  // Authorized owner CAN review the case
  const ownerConvo = await copilot.createConversation('Owner Case Convo', privateCase.id, ownerSurgeon);
  const ownerReply = await copilot.processMessage(ownerConvo.id, 'Summarize this case', ownerSurgeon);
  assert.strictEqual(ownerReply.intent, 'case_review');
  assert.strictEqual(llmCalls, 1);
});

test('[Mocked] Copilot: Guardrail refusal enforced before LLM generation', async () => {
  let llmCalls = 0;
  const mockLlm: LlmProvider = {
    name: 'mock-gemini',
    model: 'gemini-3.8-flash',
    isConfigured: () => true,
    async generate() {
      llmCalls++;
      return { text: 'Should never run', provider: 'mock-gemini', model: 'gemini-3.8-flash', requestId: 'x' };
    },
  };

  const copilot = new CopilotService(db, researchService, mockLlm);
  const convo = await copilot.createConversation('Guardrail Pre-Gen Test', undefined, chiefSurgeon);

  const reply = await copilot.processMessage(
    convo.id,
    'Calculate the outcome score and predict relapse probability for this patient.',
    chiefSurgeon
  );
  assert.strictEqual(reply.intent, 'guardrail');
  assert.ok(reply.content.includes('Clinical Evaluation Guardrail Notice'));
  assert.strictEqual(llmCalls, 0, 'Guardrail must enforce refusal before LLM generation');
});

test('Copilot: Provider unavailable behavior propagates explicitly when API key is missing', async () => {
  const unconfiguredProvider = new GeminiLlmProvider({ apiKey: '' });
  const copilot = new CopilotService(db, researchService, unconfiguredProvider);
  const convo = await copilot.createConversation('Unavailable Provider Test', undefined, chiefSurgeon);

  await assert.rejects(
    async () => {
      await copilot.processMessage(convo.id, 'What is a mandibular fracture?', chiefSurgeon);
    },
    (err: unknown) => {
      assert.ok(err instanceof LlmProviderUnavailableError);
      assert.strictEqual(err.statusCode, 503);
      assert.strictEqual(err.code, 'LLM_PROVIDER_UNAVAILABLE');
      return true;
    }
  );
});

// ============================================================================
// Optional Live Gemini Smoke Test (Disabled by default)
// ============================================================================

test('Live Gemini API Smoke Test (LIVE_GEMINI_TESTS=true)', async (t) => {
  resetCachedEnv();
  const env = getServerEnv();
  if (!env.LIVE_GEMINI_TESTS || !env.GEMINI_API_KEY) {
    t.skip('[LIVE_GEMINI_TESTS_SKIPPED] Set LIVE_GEMINI_TESTS=true and GEMINI_API_KEY to run live Gemini verification.');
    return;
  }

  const liveProvider = new GeminiLlmProvider();
  const copilot = new CopilotService(db, researchService, liveProvider);
  const convo = await copilot.createConversation('Live Gemini Smoke Test', undefined, chiefSurgeon);

  const reply = await copilot.processMessage(
    convo.id,
    'What is Cone-Beam Computed Tomography (CBCT) in oral and maxillofacial surgery? Answer in two sentences.',
    chiefSurgeon
  );

  assert.strictEqual(reply.intent, 'general_question');
  assert.ok(reply.content.length > 20, 'Live Gemini response must contain non-empty generated text');
});

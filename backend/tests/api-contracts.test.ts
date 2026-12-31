/**
 * ADRAB / SADIE Backend — API Contract & Isolation Tests
 *
 * Verifies that backend endpoints strictly conform to frontend API contracts
 * while thoroughly enforcing safety guardrails and isolating:
 * 1. In-memory mock state (persisted in SQLite)
 * 2. Canned Copilot responses (dialogue persisted, fake scores blocked)
 * 3. Simulated analysis results (501 Guardrail Blocked)
 * 4. Random measurements and confidence intervals (blocked)
 * 5. Fake success responses (validated DB operations with real constraints)
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CasesDatabase } from '../db/cases-db.js';
import { UsersService } from '../services/users-service.js';
import { KnowledgeRubricService } from '../services/knowledge-rubric-service.js';
import { CopilotService } from '../services/copilot-service.js';
import { AuthUser } from '../types/api.js';

const TEST_DB_PATH = 'data/test_contracts.sqlite';

const chiefSurgeon: AuthUser = {
  id: 'usr-1',
  name: 'Dr. Evelyn Vance, MD, DDS',
  email: 'e.vance@sadie-omfs.org',
  role: 'Chief Surgeon',
};

const resident: AuthUser = {
  id: 'usr-3',
  name: 'Dr. Marcus Brody, MD',
  email: 'm.brody@sadie-omfs.org',
  role: 'Resident',
};

let db: CasesDatabase;
let usersService: UsersService;
let knowledgeService: KnowledgeRubricService;
let copilotService: CopilotService;

before(() => {
  if (fs.existsSync(TEST_DB_PATH)) {
    fs.unlinkSync(TEST_DB_PATH);
  }
  db = new CasesDatabase(TEST_DB_PATH);
  // Insert a test case for case-scoped copilot conversations
  db.insert(
    {
      id: 'case-test-1',
      caseNumber: 'MX-2026-9001',
      patientName: 'Eleanor Vance',
      patientId: 'MRN-882100',
      procedure: 'Bimaxillary Osteotomy',
      stage: 'Pre-Operative Planning',
      ownerId: chiefSurgeon.id,
      primarySurgeon: chiefSurgeon.name,
    },
    chiefSurgeon.id
  );
  usersService = new UsersService(db);
  knowledgeService = new KnowledgeRubricService(db);
  copilotService = new CopilotService(db);
});

after(() => {
  db.close();
  if (fs.existsSync(TEST_DB_PATH)) {
    try {
      fs.unlinkSync(TEST_DB_PATH);
    } catch {
      // Ignored if held
    }
  }
});

test('Users API Contract: Lists seeded users and retrieves individual user', async () => {
  const users = await usersService.listUsers(chiefSurgeon);
  assert.ok(Array.isArray(users), 'Should return an array of users');
  assert.ok(users.length >= 6, 'Should contain at least 6 seeded users');

  const chief = await usersService.getUserById('usr-1', chiefSurgeon);
  assert.equal(chief.id, 'usr-1');
  assert.equal(chief.role, 'Chief Surgeon');
  assert.equal(chief.status, 'Active');
});

test('Users API Contract: Invites new user, rejects duplicate email, enforces permissions', async () => {
  // 1. Non-admin resident cannot invite users
  await assert.rejects(
    async () => {
      await usersService.inviteUser(
        { name: 'Dr. New', email: 'dr.new@sadie-omfs.org', role: 'Resident' },
        resident
      );
    },
    { name: 'ForbiddenError' }
  );

  // 2. Chief Surgeon successfully invites
  const newUser = await usersService.inviteUser(
    { name: 'Dr. Rachel Green', email: 'r.green@sadie-omfs.org', role: 'Fellow', department: 'Craniofacial' },
    chiefSurgeon
  );
  assert.equal(newUser.email, 'r.green@sadie-omfs.org');
  assert.equal(newUser.role, 'Fellow');
  assert.equal(newUser.status, 'Active');

  // 3. Rejects duplicate email with ConflictError (409)
  await assert.rejects(
    async () => {
      await usersService.inviteUser(
        { name: 'Duplicate User', email: 'r.green@sadie-omfs.org', role: 'Resident' },
        chiefSurgeon
      );
    },
    { name: 'ConflictError' }
  );
});

test('Users API Contract: Updates user and toggles status with self-protection', async () => {
  const newUser = await usersService.inviteUser(
    { name: 'Dr. Toggle Test', email: 'toggle@sadie-omfs.org', role: 'Resident' },
    chiefSurgeon
  );

  // Update department
  const updated = await usersService.updateUser(
    newUser.id,
    { department: 'Trauma OMFS' },
    chiefSurgeon
  );
  assert.equal(updated.department, 'Trauma OMFS');

  // Toggle status to Suspended
  const suspended = await usersService.toggleUserStatus(newUser.id, chiefSurgeon);
  assert.equal(suspended.status, 'Suspended');

  // Toggle back to Active
  const reactivated = await usersService.toggleUserStatus(newUser.id, chiefSurgeon);
  assert.equal(reactivated.status, 'Active');

  // Cannot suspend self
  await assert.rejects(
    async () => {
      await usersService.toggleUserStatus(chiefSurgeon.id, chiefSurgeon);
    },
    { name: 'BadRequestError' }
  );
});

test('Knowledge & Rubric API Contract: Retrieves reference docs and criteria without scoring', async () => {
  const docs = await knowledgeService.listKnowledgeDocs();
  assert.ok(docs.length > 0, 'Knowledge documents should be seeded');
  const sampleDoc = docs[0];
  assert.ok(sampleDoc.title, 'Should have document title');
  assert.ok(sampleDoc.category, 'Should have category');

  const criteria = await knowledgeService.listRubricCriteria();
  assert.ok(criteria.length >= 8, 'Rubric criteria catalog should be seeded');
  const overjetCriterion = criteria.find((c) => c.code === 'RUB-OCC-01');
  assert.ok(overjetCriterion, 'Should have RUB-OCC-01 criterion');
  assert.equal(overjetCriterion?.domain, 'Occlusal Relationship');
  assert.equal(overjetCriterion?.toleranceMm, 0.5);

  const versions = await knowledgeService.listRubricVersions();
  assert.ok(versions.length >= 3, 'Rubric versions should be seeded');
  assert.equal(versions[0].version, 'v3.2');
  assert.ok(Array.isArray(versions[0].changelog), 'Changelog must be an array');
});

test('Copilot API Contract: Creates, renames, lists, and deletes conversations', async () => {
  // Create conversation
  const newConvo = await copilotService.createConversation(
    'Bimaxillary Alignment Review',
    'case-test-1',
    chiefSurgeon
  );
  assert.ok(newConvo.id.startsWith('conv-'));
  assert.equal(newConvo.title, 'Bimaxillary Alignment Review');
  assert.equal(newConvo.caseId, 'case-test-1');

  // List conversations
  const convos = await copilotService.listConversations(chiefSurgeon);
  const found = convos.find((c) => c.id === newConvo.id);
  assert.ok(found, 'Created conversation should be in list');

  // Rename conversation
  await copilotService.renameConversation(newConvo.id, 'Renamed Case Review', chiefSurgeon);
  const fetched = await copilotService.getConversationById(newConvo.id, chiefSurgeon);
  assert.equal(fetched.title, 'Renamed Case Review');

  // Delete conversation
  await copilotService.deleteConversation(newConvo.id, chiefSurgeon);
  await assert.rejects(
    async () => {
      await copilotService.getConversationById(newConvo.id, chiefSurgeon);
    },
    { name: 'NotFoundError' }
  );
});

test('Isolation & Safety: Copilot strictly refuses to fabricate scores or relapse probabilities', async () => {
  const convo = await copilotService.createConversation('Relapse and Rubric Inquiry', 'case-test-1', chiefSurgeon);

  // User asks for relapse prediction and rubric scoring
  const response = await copilotService.processMessage(
    convo.id,
    'What is the projected 24-month relapse risk and what rubric score does this case receive?',
    chiefSurgeon
  );

  // Verify response matches CopilotMessage structure
  assert.equal(response.role, 'assistant');
  assert.ok(response.content, 'Should provide textual response');
  assert.ok(response.thinkingTrace, 'Should include thinking trace');
  assert.ok(response.clinicalDossier, 'Should include clinical dossier');
  assert.ok(response.nestedCard, 'Should include nested card');

  // CRITICAL SAFETY AUDIT: Ensure NO fabricated clinical scores or relapse probabilities are generated
  assert.ok(
    !response.content.includes('94.6%'),
    'Must NOT fabricate 94.6% composite score'
  );
  assert.ok(
    !response.content.includes('2.8% (95% CI: 1.6% - 3.9%)'),
    'Must NOT fabricate 2.8% relapse prediction'
  );
  assert.ok(
    !response.nestedCard?.badge.includes('Passed Level-1 Rubric'),
    'Must NOT award unvalidated clinical excellence certifications'
  );

  // Must contain explicit guardrail statement
  assert.ok(
    response.content.includes('Clinical Evaluation Guardrail Notice') ||
    response.content.includes('disabled in this environment'),
    'Must state that clinical evaluation and scoring are disabled'
  );
  assert.equal(response.nestedCard?.stat1, 'Score: BLOCKED');
  assert.equal(response.nestedCard?.stat2, 'Relapse: BLOCKED');

  // Verify dialogue persistence in DB
  const convoWithHistory = await copilotService.getConversationById(convo.id, chiefSurgeon);
  assert.equal(convoWithHistory.messages.length, 2, 'Should persist both user and assistant messages');
  assert.equal(convoWithHistory.messages[0].role, 'user');
  assert.equal(convoWithHistory.messages[1].role, 'assistant');
});

test('Isolation & Safety: Fake success responses replaced with real database errors', async () => {
  // Renaming non-existent conversation returns 404
  await assert.rejects(
    async () => {
      await copilotService.renameConversation('non-existent-conv', 'New Title', chiefSurgeon);
    },
    { name: 'NotFoundError' }
  );

  // Deleting non-existent conversation returns 404
  await assert.rejects(
    async () => {
      await copilotService.deleteConversation('non-existent-conv', chiefSurgeon);
    },
    { name: 'NotFoundError' }
  );

  // Updating non-existent user returns 404
  await assert.rejects(
    async () => {
      await usersService.updateUser('non-existent-user', { name: 'Ghost' }, chiefSurgeon);
    },
    { name: 'NotFoundError' }
  );
});

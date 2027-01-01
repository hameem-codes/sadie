import test from 'node:test';
import assert from 'node:assert';
import { CasesDatabase } from '../db/cases-db.js';
import { CasesService } from '../services/cases-service.js';
import { AuthUser, NotFoundError, ConflictError, BadRequestError } from '../types/api.js';

const testUser: AuthUser = {
  id: 'usr-1',
  email: 'e.vance@sadie-omfs.org',
  name: 'Dr. Evelyn Vance',
  role: 'Chief Surgeon',
  department: 'Oral & Maxillofacial Surgery',
  isActive: true,
};

test('Case Management CRUD: Lists seeded cases and supports filtering', async () => {
  // Use in-memory SQLite DB for isolated unit testing
  const db = new CasesDatabase(':memory:');
  const service = new CasesService(db);

  // Initial list
  const cases = await service.listCases({}, testUser);
  assert.ok(cases.length > 0, 'Seeded cases must be present in database');

  // Search filter
  const searchResults = await service.listCases({ search: 'Eleanor' }, testUser);
  assert.ok(searchResults.length > 0);
  assert.ok(searchResults[0].patientName.includes('Eleanor'));

  // Procedure filter
  const procResults = await service.listCases({ procedure: 'Bimaxillary Osteotomy' }, testUser);
  assert.ok(procResults.length > 0);
  assert.strictEqual(procResults[0].procedure, 'Bimaxillary Osteotomy');

  // Tab filter: 'mine'
  const myCases = await service.listCases({ tab: 'mine', currentUserId: 'usr-1' }, testUser);
  assert.ok(myCases.every((c) => c.ownerId === 'usr-1'));

  db.close();
});

test('Case Management CRUD: Creates a new surgical case and persists to database', async () => {
  const db = new CasesDatabase(':memory:');
  const service = new CasesService(db);

  const input = {
    patientName: 'Jonathan Davis',
    patientId: 'MRN-902110',
    age: 34,
    gender: 'Male' as const,
    procedure: 'Le Fort I Osteotomy' as const,
    stage: 'Pre-Operative Planning' as const,
    notes: 'Maxillary retrusion 6mm with vertical excess.',
  };

  const created = await service.createCase(input, testUser);

  assert.ok(created.id);
  assert.ok(created.caseNumber.startsWith('MX-2026-'));
  assert.strictEqual(created.patientName, 'Jonathan Davis');
  assert.strictEqual(created.ownerId, 'usr-1');
  assert.strictEqual(created.status, 'draft');

  // Verify persistence by querying DB directly
  const retrieved = await service.getCaseById(created.id, testUser);
  assert.strictEqual(retrieved.patientName, 'Jonathan Davis');
  assert.strictEqual(retrieved.notes, 'Maxillary retrusion 6mm with vertical excess.');

  db.close();
});

test('Case Management CRUD: Updates case metadata and persists changes', async () => {
  const db = new CasesDatabase(':memory:');
  const service = new CasesService(db);

  const created = await service.createCase(
    {
      patientName: 'Sophia Miller',
      procedure: 'ZMC Fracture Repair' as const,
    },
    testUser
  );

  const updated = await service.updateCase(
    created.id,
    {
      notes: 'Post-reduction plate fixation completed.',
      stage: 'Immediate Post-Op (24-48h)' as const,
      isShared: true,
    },
    testUser
  );

  assert.strictEqual(updated.notes, 'Post-reduction plate fixation completed.');
  assert.strictEqual(updated.stage, 'Immediate Post-Op (24-48h)');
  assert.strictEqual(updated.isShared, true);

  // Verify retrieval reflects update
  const fetched = await service.getCaseById(created.id, testUser);
  assert.strictEqual(fetched.notes, 'Post-reduction plate fixation completed.');
  assert.strictEqual(fetched.isShared, true);

  db.close();
});

test('Case Management CRUD: Duplicates a case into a new planning draft', async () => {
  const db = new CasesDatabase(':memory:');
  const service = new CasesService(db);

  const original = await service.createCase(
    {
      patientName: 'David K.',
      procedure: 'Genioplasty' as const,
      notes: 'Initial plan: 4mm advancement.',
    },
    testUser
  );

  const duplicated = await service.duplicateCase(original.id, testUser);

  assert.notStrictEqual(duplicated.id, original.id);
  assert.ok(duplicated.caseNumber.includes('-COPY-'));
  assert.strictEqual(duplicated.patientName, 'David K. (Copy)');
  assert.strictEqual(duplicated.status, 'draft');

  db.close();
});

test('Case Management CRUD: Soft-deletes a case and excludes from normal listing', async () => {
  const db = new CasesDatabase(':memory:');
  const service = new CasesService(db);

  const created = await service.createCase(
    {
      patientName: 'Temporary Case',
      procedure: 'BSSO (Bilateral Sagittal Split)' as const,
    },
    testUser
  );

  const deleteSuccess = await service.deleteCase(created.id, testUser);
  assert.strictEqual(deleteSuccess, true);

  // Attempting to retrieve deleted case throws NotFoundError
  await assert.rejects(
    async () => {
      await service.getCaseById(created.id, testUser);
    },
    (err: unknown) => {
      assert.ok(err instanceof NotFoundError);
      return true;
    }
  );

  // Ensure deleted case is not listed
  const list = await service.listCases({ search: 'Temporary Case' }, testUser);
  assert.strictEqual(list.length, 0);

  db.close();
});

test('Missing Records & Conflict Handling: Throws 404 for missing and 409 for duplicate numbers', async () => {
  const db = new CasesDatabase(':memory:');
  const service = new CasesService(db);

  // 404 for non-existent case
  await assert.rejects(
    async () => {
      await service.getCaseById('case-does-not-exist-999', testUser);
    },
    (err: unknown) => {
      assert.ok(err instanceof NotFoundError);
      assert.ok(err.message.includes('not found'));
      return true;
    }
  );

  // Create first case with explicit case number
  await service.createCase(
    {
      caseNumber: 'MX-2026-UNIQUE-01',
      patientName: 'Patient One',
      procedure: 'Le Fort I Osteotomy' as const,
    },
    testUser
  );

  // 409 Conflict when attempting to create duplicate caseNumber
  await assert.rejects(
    async () => {
      await service.createCase(
        {
          caseNumber: 'MX-2026-UNIQUE-01',
          patientName: 'Patient Two',
          procedure: 'Genioplasty' as const,
        },
        testUser
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof ConflictError);
      assert.ok(err.message.includes('already exists'));
      return true;
    }
  );

  db.close();
});

test('Clinical Safety Invariant: Does not store or accept clinical scores or predictions', async () => {
  const db = new CasesDatabase(':memory:');
  const service = new CasesService(db);

  // Attempting to inject a score directly triggers validation rejection
  await assert.rejects(
    async () => {
      await service.createCase(
        {
          patientName: 'Illegal Score Attempt',
          procedure: 'Le Fort I Osteotomy' as const,
          // @ts-expect-error Testing runtime injection guard
          score: 95.5,
        },
        testUser
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof BadRequestError);
      assert.ok(err.message.includes('SECURITY GUARDRAIL'));
      return true;
    }
  );

  // Verify normal created case has no clinical score or domain scores
  const created = await service.createCase(
    {
      patientName: 'Safe Case',
      procedure: 'Le Fort I Osteotomy' as const,
    },
    testUser
  );

  assert.strictEqual(created.score, undefined);
  assert.deepStrictEqual(created.domainScores, []);

  db.close();
});


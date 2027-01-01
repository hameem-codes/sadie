import test from 'node:test';
import assert from 'node:assert';
import { CasesDatabase } from '../db/cases-db.js';
import { CasesService } from '../services/cases-service.js';
import { AuthUser, ForbiddenError, UnauthorizedError } from '../types/api.js';

const chiefSurgeon: AuthUser = {
  id: 'usr-1',
  email: 'e.vance@sadie-omfs.org',
  name: 'Dr. Evelyn Vance',
  role: 'Chief Surgeon',
  department: 'Oral & Maxillofacial Surgery',
  isActive: true,
};

const attendingSurgeon: AuthUser = {
  id: 'usr-2',
  email: 'm.sterling@sadie-omfs.org',
  name: 'Dr. Marcus Sterling',
  role: 'Attending Surgeon',
  department: 'Craniofacial Reconstruction',
  isActive: true,
};

const residentUser: AuthUser = {
  id: 'usr-5',
  email: 'c.beauchamp@sadie-omfs.org',
  name: 'Dr. Claire Beauchamp',
  role: 'Junior Resident',
  department: 'Maxillofacial Surgery PGY-3',
  isActive: true,
};

const radiologistUser: AuthUser = {
  id: 'usr-3',
  email: 's.chen@sadie-omfs.org',
  name: 'Dr. Soraya Chen',
  role: 'Radiologist',
  department: 'Diagnostic Radiology',
  isActive: true,
};

test('Case Authorization: Rejects unauthenticated requests', async () => {
  const db = new CasesDatabase(':memory:');
  const service = new CasesService(db);

  // @ts-expect-error Testing missing user
  await assert.rejects(async () => service.listCases({}, null), (err: unknown) => {
    assert.ok(err instanceof UnauthorizedError);
    return true;
  });

  // @ts-expect-error Testing missing user
  await assert.rejects(async () => service.createCase({}, null), (err: unknown) => {
    assert.ok(err instanceof UnauthorizedError);
    return true;
  });

  db.close();
});

test('Case Authorization: Rejects non-surgical roles attempting case creation', async () => {
  const db = new CasesDatabase(':memory:');
  const service = new CasesService(db);

  await assert.rejects(
    async () => {
      await service.createCase(
        {
          patientName: 'Test Patient',
          procedure: 'Le Fort I Osteotomy' as const,
        },
        residentUser
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof ForbiddenError);
      assert.ok(err.message.includes('not authorized to create'));
      return true;
    }
  );

  db.close();
});

test('Case Authorization: Enforces private case access isolation', async () => {
  const db = new CasesDatabase(':memory:');
  const service = new CasesService(db);

  // Attending creates a private case (isShared = false)
  const privateCase = await service.createCase(
    {
      patientName: 'Private Patient A',
      procedure: 'BSSO (Bilateral Sagittal Split)' as const,
      isShared: false,
    },
    attendingSurgeon
  );

  // Owner can view
  const ownerView = await service.getCaseById(privateCase.id, attendingSurgeon);
  assert.strictEqual(ownerView.id, privateCase.id);

  // Chief surgeon can view (leadership access)
  const chiefView = await service.getCaseById(privateCase.id, chiefSurgeon);
  assert.strictEqual(chiefView.id, privateCase.id);

  // Unrelated resident cannot view private case
  await assert.rejects(
    async () => {
      await service.getCaseById(privateCase.id, residentUser);
    },
    (err: unknown) => {
      assert.ok(err instanceof ForbiddenError);
      assert.ok(err.message.includes('Access denied'));
      return true;
    }
  );

  // Unrelated radiologist cannot view private case
  await assert.rejects(
    async () => {
      await service.getCaseById(privateCase.id, radiologistUser);
    },
    (err: unknown) => {
      assert.ok(err instanceof ForbiddenError);
      return true;
    }
  );

  db.close();
});

test('Case Authorization: Shared cases are accessible to team members', async () => {
  const db = new CasesDatabase(':memory:');
  const service = new CasesService(db);

  // Attending creates a shared case (isShared = true)
  const sharedCase = await service.createCase(
    {
      patientName: 'Shared Department Case',
      procedure: 'ZMC Fracture Repair' as const,
      isShared: true,
    },
    attendingSurgeon
  );

  // Resident CAN view shared case
  const residentView = await service.getCaseById(sharedCase.id, residentUser);
  assert.strictEqual(residentView.patientName, 'Shared Department Case');

  // Radiologist CAN view shared case
  const radiologistView = await service.getCaseById(sharedCase.id, radiologistUser);
  assert.strictEqual(radiologistView.patientName, 'Shared Department Case');

  db.close();
});

test('Case Authorization: Non-owner resident cannot update or delete another surgeon case', async () => {
  const db = new CasesDatabase(':memory:');
  const service = new CasesService(db);

  const surgeonsCase = await service.createCase(
    {
      patientName: 'Dr. Vance Case',
      procedure: 'Bimaxillary Osteotomy' as const,
      isShared: true, // Even if shared to view
    },
    chiefSurgeon
  );

  // Resident attempting update throws ForbiddenError
  await assert.rejects(
    async () => {
      await service.updateCase(surgeonsCase.id, { notes: 'Resident trying to modify' }, residentUser);
    },
    (err: unknown) => {
      assert.ok(err instanceof ForbiddenError);
      assert.ok(err.message.includes('not authorized to update'));
      return true;
    }
  );

  // Resident attempting delete throws ForbiddenError
  await assert.rejects(
    async () => {
      await service.deleteCase(surgeonsCase.id, residentUser);
    },
    (err: unknown) => {
      assert.ok(err instanceof ForbiddenError);
      assert.ok(err.message.includes('Only the case owner or surgical leadership'));
      return true;
    }
  );

  // Chief Surgeon CAN update and delete
  const updated = await service.updateCase(surgeonsCase.id, { notes: 'Chief update' }, chiefSurgeon);
  assert.strictEqual(updated.notes, 'Chief update');

  const deleted = await service.deleteCase(surgeonsCase.id, chiefSurgeon);
  assert.strictEqual(deleted, true);

  db.close();
});


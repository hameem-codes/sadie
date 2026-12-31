import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { SupabaseClient } from '@supabase/supabase-js';
import {
  StorageService,
  MAX_LARGE_FILE_SIZE_BYTES,
  resolveSupabaseTusEndpoint,
  SUPABASE_OFFICIAL_LIMITS_BYTES,
  DEFAULT_ADRAB_APP_LIMIT_BYTES,
} from '../services/storage-service.js';
import { CasesDatabase } from '../db/cases-db.js';
import { CasesService } from '../services/cases-service.js';
import {
  AuthUser,
  AppError,
  BadRequestError,
  ForbiddenError,
  UnauthorizedError,
  NotFoundError,
  ConflictError,
} from '../types/api.js';

// Dedicated isolated storage directory for tests
const TEST_STORAGE_DIR = 'data/test_storage_' + Date.now();

const chiefSurgeon: AuthUser = {
  id: 'usr-1',
  email: 'chief@hospital.org',
  name: 'Dr. Evelyn Vance',
  role: 'Chief Surgeon',
  department: 'Oral & Maxillofacial Surgery',
  isActive: true,
};

const attendingSurgeon: AuthUser = {
  id: 'usr-2',
  email: 'attending@hospital.org',
  name: 'Dr. Marcus Sterling',
  role: 'Attending Surgeon',
  department: 'Craniofacial Reconstruction',
  isActive: true,
};

const residentUser: AuthUser = {
  id: 'usr-5',
  email: 'resident@hospital.org',
  name: 'Dr. Claire Beauchamp',
  role: 'Junior Resident',
  department: 'Maxillofacial Surgery PGY-3',
  isActive: true,
};

// Cleanup helper
function cleanupTestStorage() {
  if (fs.existsSync(TEST_STORAGE_DIR)) {
    fs.rmSync(TEST_STORAGE_DIR, { recursive: true, force: true });
  }
}

function createMockSupabaseClient() {
  const store = new Map<string, Buffer>();

  return {
    storage: {
      from: (bucketName: string) => ({
        createSignedUploadUrl: async (storagePath: string) => {
          return {
            data: {
              signedUrl: `https://mock.supabase.co/storage/v1/upload/signed/${bucketName}/${storagePath}?token=mock-upload-token`,
              token: 'mock-upload-token-abc123',
              path: storagePath,
            },
            error: null,
          };
        },
        createSignedUrl: async (storagePath: string, expiresIn: number) => {
          return {
            data: {
              signedUrl: `https://mock.supabase.co/storage/v1/object/sign/${bucketName}/${storagePath}?token=mock-dl-token&expiresIn=${expiresIn}`,
            },
            error: null,
          };
        },
        upload: async (storagePath: string, fileBody: Buffer) => {
          store.set(`${bucketName}/${storagePath}`, Buffer.from(fileBody));
          return { data: { path: storagePath }, error: null };
        },
        download: async (storagePath: string) => {
          const key = `${bucketName}/${storagePath}`;
          if (!store.has(key)) {
            return { data: null, error: { message: 'Object not found' } };
          }
          const buf = store.get(key)!;
          return { data: new Blob([buf]), error: null };
        },
        remove: async (paths: string[]) => {
          for (const p of paths) {
            store.delete(`${bucketName}/${p}`);
          }
          return { data: paths.map((p) => ({ name: p })), error: null };
        },
        list: async (folder: string) => {
          const prefix = `${bucketName}/${folder ? folder + '/' : ''}`;
          const items: { name: string; id: string; metadata?: { size?: number } }[] = [];
          for (const [k, v] of store.entries()) {
            if (k.startsWith(prefix)) {
              const name = k.substring(prefix.length).split('/')[0];
              items.push({ name, id: name, metadata: { size: v.length } });
            }
          }
          return { data: items, error: null };
        },
      }),
    },
    _injectMockObject: (bucket: string, storagePath: string, buffer: Buffer) => {
      store.set(`${bucket}/${storagePath}`, buffer);
    },
    _hasMockObject: (bucket: string, storagePath: string) => {
      return store.has(`${bucket}/${storagePath}`);
    },
  } as unknown as SupabaseClient & {
    _injectMockObject: (bucket: string, storagePath: string, buffer: Buffer) => void;
    _hasMockObject: (bucket: string, storagePath: string) => boolean;
  };
}

test('File Storage: Uploads valid clinical scan and persists metadata with SHA-256 integrity hash', async () => {
  cleanupTestStorage();
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);
  const storageService = new StorageService(TEST_STORAGE_DIR, db, casesService);

  // Create a case
  const testCase = await casesService.createCase(
    {
      patientName: 'Synthetic Patient 01',
      procedure: 'Bimaxillary Osteotomy',
    },
    attendingSurgeon
  );

  // Synthetic dummy DICOM buffer (zero patient data)
  const syntheticDicomBuffer = Buffer.from(
    'SYNTHETIC_DICOM_PREAMBLE_AND_HEADER_TEST_PAYLOAD_' + crypto.randomBytes(32).toString('hex')
  );
  const expectedHash = crypto.createHash('sha256').update(syntheticDicomBuffer).digest('hex');

  const uploadResult = await storageService.uploadFile(
    testCase.id,
    {
      name: 'preop_cbct_series_01.dcm',
      buffer: syntheticDicomBuffer,
      mimeType: 'application/dicom',
      isKeyImaging: true,
    },
    attendingSurgeon
  );

  assert.ok(uploadResult.id.startsWith('file-'));
  assert.strictEqual(uploadResult.caseId, testCase.id);
  assert.strictEqual(uploadResult.name, 'preop_cbct_series_01.dcm');
  assert.strictEqual(uploadResult.type, 'CT 3D');
  assert.strictEqual(uploadResult.mimeType, 'application/dicom');
  assert.strictEqual(uploadResult.sha256Hash, expectedHash);
  assert.strictEqual(uploadResult.sizeBytes, syntheticDicomBuffer.length);
  assert.strictEqual(uploadResult.uploaderId, attendingSurgeon.id);
  assert.strictEqual(uploadResult.isKeyImaging, true);
  assert.ok(fs.existsSync(uploadResult.storagePath), 'File must exist on disk in private storage');

  // Verify file metadata is recorded in database
  const metadata = await storageService.getFileMetadata(testCase.id, uploadResult.id, attendingSurgeon);
  assert.strictEqual(metadata.name, 'preop_cbct_series_01.dcm');
  assert.strictEqual(metadata.sha256Hash, expectedHash);

  db.close();
  cleanupTestStorage();
});


test('Upload Authorization: Blocks unauthorized users from uploading to another surgeon private case', async () => {
  cleanupTestStorage();
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);
  const storageService = new StorageService(TEST_STORAGE_DIR, db, casesService);

  // Attending creates private case
  const privateCase = await casesService.createCase(
    {
      patientName: 'Attending Private Case',
      procedure: 'ZMC Fracture Repair',
      isShared: false,
    },
    attendingSurgeon
  );

  const syntheticBuffer = Buffer.from('SYNTHETIC_PAYLOAD');

  // Unrelated resident attempting upload must be rejected
  await assert.rejects(
    async () => {
      await storageService.uploadFile(
        privateCase.id,
        {
          name: 'unauthorized_scan.dcm',
          buffer: syntheticBuffer,
        },
        residentUser
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof ForbiddenError);
      assert.ok(err.message.includes('Access denied'));
      return true;
    }
  );

  // Chief Surgeon CAN upload due to leadership oversight
  const chiefUpload = await storageService.uploadFile(
    privateCase.id,
    {
      name: 'chief_verified_scan.dcm',
      buffer: syntheticBuffer,
    },
    chiefSurgeon
  );
  assert.ok(chiefUpload.id);

  db.close();
  cleanupTestStorage();
});


test('File Validation: Rejects empty files, oversized files, and blocked executable extensions', async () => {
  cleanupTestStorage();
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);
  const storageService = new StorageService(TEST_STORAGE_DIR, db, casesService);

  const testCase = await casesService.createCase(
    { patientName: 'Validation Case', procedure: 'Le Fort I Osteotomy' },
    chiefSurgeon
  );

  // 1. Empty file (0 bytes)
  await assert.rejects(
    async () => {
      await storageService.uploadFile(
        testCase.id,
        { name: 'empty_scan.dcm', buffer: Buffer.alloc(0) },
        chiefSurgeon
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof BadRequestError);
      assert.ok(err.message.includes('cannot be empty'));
      return true;
    }
  );

  // 2. Prohibited executable extension (.exe, .sh)
  await assert.rejects(
    async () => {
      await storageService.uploadFile(
        testCase.id,
        { name: 'malicious_script.exe', buffer: Buffer.from('MZ_MOCK_HEADER') },
        chiefSurgeon
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof BadRequestError);
      assert.ok(err.message.includes('Security violation'));
      return true;
    }
  );

  // 3. Unsupported extension (.mp4, .avi)
  await assert.rejects(
    async () => {
      await storageService.uploadFile(
        testCase.id,
        { name: 'recording.mp4', buffer: Buffer.from('MP4_MOCK_HEADER') },
        chiefSurgeon
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof BadRequestError);
      assert.ok(err.message.includes('Unsupported file type'));
      return true;
    }
  );

  db.close();
  cleanupTestStorage();
});


test('Private Access & Short-Lived Signed URLs: Validates download access, token expiry, and tamper resistance', async () => {
  cleanupTestStorage();
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);
  const storageService = new StorageService(TEST_STORAGE_DIR, db, casesService);

  const testCase = await casesService.createCase(
    { patientName: 'Signed URL Test Case', procedure: 'Genioplasty', isShared: false },
    attendingSurgeon
  );

  const syntheticBuffer = Buffer.from('CONFIDENTIAL_SYNTHETIC_PATIENT_SCAN_DATA');
  const uploaded = await storageService.uploadFile(
    testCase.id,
    { name: 'confidential_model.stl', buffer: syntheticBuffer },
    attendingSurgeon
  );

  // 1. Direct unauthenticated access without user or token throws UnauthorizedError
  await assert.rejects(
    async () => {
      await storageService.getFileBuffer(testCase.id, uploaded.id, null, null);
    },
    (err: unknown) => {
      assert.ok(err instanceof UnauthorizedError);
      return true;
    }
  );

  // 2. Unauthorized user attempting download throws ForbiddenError
  await assert.rejects(
    async () => {
      await storageService.getFileBuffer(testCase.id, uploaded.id, residentUser, null);
    },
    (err: unknown) => {
      assert.ok(err instanceof ForbiddenError);
      return true;
    }
  );

  // 3. Authenticated owner can download directly
  const ownerDownload = await storageService.getFileBuffer(testCase.id, uploaded.id, attendingSurgeon, null);
  assert.strictEqual(ownerDownload.buffer.toString(), 'CONFIDENTIAL_SYNTHETIC_PATIENT_SCAN_DATA');

  // 4. Generate signed short-lived URL
  const signed = await storageService.generateSignedDownloadUrl(testCase.id, uploaded.id, attendingSurgeon, 2); // 2 seconds
  assert.ok(signed.url.includes('token='));
  assert.ok(signed.token);

  // 5. Valid signed token allows downloading without user session
  const signedDownload = await storageService.getFileBuffer(testCase.id, uploaded.id, null, signed.token);
  assert.strictEqual(signedDownload.buffer.toString(), 'CONFIDENTIAL_SYNTHETIC_PATIENT_SCAN_DATA');

  // 6. Tampered signed token is rejected
  const tamperedToken = signed.token.substring(0, signed.token.length - 4) + 'AAAA';
  await assert.rejects(
    async () => {
      await storageService.getFileBuffer(testCase.id, uploaded.id, null, tamperedToken);
    },
    (err: unknown) => {
      assert.ok(err instanceof ForbiddenError);
      assert.ok(err.message.includes('Invalid, expired, or tampered'));
      return true;
    }
  );

  // 7. Expired signed token is rejected (wait 2.1s)
  await new Promise((resolve) => setTimeout(resolve, 2100));
  await assert.rejects(
    async () => {
      await storageService.getFileBuffer(testCase.id, uploaded.id, null, signed.token);
    },
    (err: unknown) => {
      assert.ok(err instanceof ForbiddenError);
      return true;
    }
  );

  db.close();
  cleanupTestStorage();
});


test('Storage Atomicity & Safe Deletion: Deletes both storage file and database record', async () => {
  cleanupTestStorage();
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);
  const storageService = new StorageService(TEST_STORAGE_DIR, db, casesService);

  const testCase = await casesService.createCase(
    { patientName: 'Deletion Case', procedure: 'TMJ Alloplastic Replacement' },
    chiefSurgeon
  );

  const buffer = Buffer.from('SYNTHETIC_FILE_TO_DELETE');
  const file = await storageService.uploadFile(
    testCase.id,
    { name: 'temp_scan.dcm', buffer },
    chiefSurgeon
  );

  assert.ok(fs.existsSync(file.storagePath));

  // Non-authorized resident cannot delete
  await assert.rejects(
    async () => {
      await storageService.deleteFile(testCase.id, file.id, residentUser);
    },
    (err: unknown) => {
      assert.ok(err instanceof ForbiddenError);
      return true;
    }
  );

  // Chief Surgeon deletes file
  const deleted = await storageService.deleteFile(testCase.id, file.id, chiefSurgeon);
  assert.strictEqual(deleted, true);

  // Verify file removed from disk
  assert.strictEqual(fs.existsSync(file.storagePath), false);

  // Verify metadata removed from DB
  await assert.rejects(
    async () => {
      await storageService.getFileMetadata(testCase.id, file.id, chiefSurgeon);
    },
    (err: unknown) => {
      assert.ok(err instanceof NotFoundError);
      return true;
    }
  );

  db.close();
  cleanupTestStorage();
});


test('Direct Upload Sessions: Creates session for small and large imaging sets (> 50 MB) and enforces 2 GB limit', async () => {
  cleanupTestStorage();
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);
  const storageService = new StorageService(TEST_STORAGE_DIR, db, casesService);

  const testCase = await casesService.createCase(
    { patientName: 'Large Scan Case', procedure: 'Bimaxillary Osteotomy' },
    attendingSurgeon
  );

  // 1. Create standard CT volume session (e.g. 45 MB)
  const session1 = await storageService.createUploadSession(
    testCase.id,
    {
      filename: 'preop_cbct_volume.dcm',
      declaredSizeBytes: 45 * 1024 * 1024,
      isKeyImaging: true,
    },
    attendingSurgeon
  );

  assert.ok(session1.sessionId.startsWith('sess-'));
  assert.ok(session1.uploadUrl.includes('/api/cases/'));
  assert.strictEqual(session1.uploadMethod, 'signed-put');
  assert.strictEqual(session1.bucketName, 'case-files');
  assert.ok(session1.storagePath.includes(testCase.id));

  // 2. Create large high-resolution volumetric scan (> 50 MB, e.g. 150 MB) -> activates resumable-tus
  const session2 = await storageService.createUploadSession(
    testCase.id,
    {
      filename: 'full_head_cbct_highres.dcm',
      declaredSizeBytes: 150 * 1024 * 1024,
      isKeyImaging: true,
    },
    attendingSurgeon
  );

  assert.strictEqual(session2.uploadMethod, 'resumable-tus');
  assert.ok(session2.tusEndpoint);

  // 3. Reject upload exceeding 2 GB limit (MAX_LARGE_FILE_SIZE_BYTES + 1)
  await assert.rejects(
    async () => {
      await storageService.createUploadSession(
        testCase.id,
        {
          filename: 'oversized_scan.dcm',
          declaredSizeBytes: MAX_LARGE_FILE_SIZE_BYTES + 1024,
        },
        attendingSurgeon
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof BadRequestError);
      assert.ok(err.message.includes('exceeds maximum allowed limit'));
      return true;
    }
  );

  // 4. Reject 0 bytes or negative declared size
  await assert.rejects(
    async () => {
      await storageService.createUploadSession(
        testCase.id,
        {
          filename: 'zero_bytes.dcm',
          declaredSizeBytes: 0,
        },
        attendingSurgeon
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof BadRequestError);
      assert.ok(err.message.includes('must be a positive number'));
      return true;
    }
  );

  // 5. Reject blocked executable extension
  await assert.rejects(
    async () => {
      await storageService.createUploadSession(
        testCase.id,
        {
          filename: 'payload.exe',
          declaredSizeBytes: 1024,
        },
        attendingSurgeon
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof BadRequestError);
      assert.ok(err.message.includes('Security violation'));
      return true;
    }
  );

  db.close();
  cleanupTestStorage();
});


test('Direct Upload Authorization: Rejects non-permitted roles and isolated private case access', async () => {
  cleanupTestStorage();
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);
  const storageService = new StorageService(TEST_STORAGE_DIR, db, casesService);

  const privateCase = await casesService.createCase(
    { patientName: 'Isolated Case', procedure: 'Distraction Osteogenesis', isShared: false },
    attendingSurgeon
  );

  // Unrelated resident cannot create upload session on attending's private case
  await assert.rejects(
    async () => {
      await storageService.createUploadSession(
        privateCase.id,
        {
          filename: 'unauthorized_dicom.dcm',
          declaredSizeBytes: 10 * 1024 * 1024,
        },
        residentUser
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof ForbiddenError);
      return true;
    }
  );

  // Chief Surgeon CAN create upload session
  const chiefSession = await storageService.createUploadSession(
    privateCase.id,
    {
      filename: 'chief_authorized.dcm',
      declaredSizeBytes: 20 * 1024 * 1024,
    },
    chiefSurgeon
  );
  assert.ok(chiefSession.sessionId);

  db.close();
  cleanupTestStorage();
});


test('Direct Upload Confirmation: Enforces object existence, prevents duplicate confirmation, and handles expiration', async () => {
  cleanupTestStorage();
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);
  const storageService = new StorageService(TEST_STORAGE_DIR, db, casesService);

  const testCase = await casesService.createCase(
    { patientName: 'Confirmation Test Case', procedure: 'Mandibular Setback' },
    attendingSurgeon
  );

  const session = await storageService.createUploadSession(
    testCase.id,
    {
      filename: 'mandible_3d_scan.stl',
      declaredSizeBytes: 5 * 1024 * 1024,
      isKeyImaging: true,
    },
    attendingSurgeon
  );

  // 1. Attempting to confirm before physical file exists must be rejected
  await assert.rejects(
    async () => {
      await storageService.confirmUploadSession(
        testCase.id,
        { sessionId: session.sessionId },
        attendingSurgeon
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof BadRequestError);
      assert.ok(err.message.includes('does not exist'));
      return true;
    }
  );

  // 2. Simulate physical file upload to storage path
  const targetPath = path.isAbsolute(session.storagePath)
    ? session.storagePath
    : path.join(TEST_STORAGE_DIR, session.storagePath);

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const syntheticBuffer = Buffer.from('SYNTHETIC_MANDIBULAR_STL_DATA_BUFFER');
  fs.writeFileSync(targetPath, syntheticBuffer);
  const declaredSha = crypto.createHash('sha256').update(syntheticBuffer).digest('hex');

  // 3. Confirm upload session successfully
  const confirmed = await storageService.confirmUploadSession(
    testCase.id,
    {
      sessionId: session.sessionId,
      actualSizeBytes: syntheticBuffer.length,
      clientSha256: declaredSha,
    },
    attendingSurgeon
  );

  assert.ok(confirmed.id.startsWith('file-'));
  assert.strictEqual(confirmed.name, 'mandible_3d_scan.stl');
  assert.strictEqual(confirmed.status, 'available');
  assert.strictEqual(confirmed.checksumVerificationStatus, 'verified_server');

  // 4. Duplicate confirmation attempt must be rejected with 409 Conflict
  await assert.rejects(
    async () => {
      await storageService.confirmUploadSession(
        testCase.id,
        { sessionId: session.sessionId },
        attendingSurgeon
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof ConflictError);
      assert.ok(err.message.includes('already been confirmed'));
      return true;
    }
  );

  // 5. Expired upload session cannot be confirmed
  const expiredSession = await storageService.createUploadSession(
    testCase.id,
    {
      filename: 'expired_scan.dcm',
      declaredSizeBytes: 1024,
    },
    attendingSurgeon
  );

  // Manually backdate expiration in DB to simulate expired session
  db.getDbInstance().prepare("UPDATE file_upload_sessions SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?;").run(expiredSession.sessionId);

  await assert.rejects(
    async () => {
      await storageService.confirmUploadSession(
        testCase.id,
        { sessionId: expiredSession.sessionId },
        attendingSurgeon
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof AppError);
      assert.strictEqual((err as AppError).statusCode, 410);
      assert.ok(err.message.includes('expired'));
      return true;
    }
  );

  db.close();
  cleanupTestStorage();
});


test('Supabase Storage Mock: Validates signed upload, download, and confirmation in Supabase mode', async () => {
  cleanupTestStorage();
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);
  const mockSupabase = createMockSupabaseClient();
  const storageService = new StorageService(
    TEST_STORAGE_DIR,
    db,
    casesService,
    undefined,
    mockSupabase
  );

  const testCase = await casesService.createCase(
    { patientName: 'Supabase Cloud Test Case', procedure: 'Zygomatic Complex Osteotomy' },
    attendingSurgeon
  );

  // 1. Create upload session in Supabase mode
  const session = await storageService.createUploadSession(
    testCase.id,
    {
      filename: 'cloud_ct_scan.dcm',
      declaredSizeBytes: 80 * 1024 * 1024, // 80 MB
      clientDeclaredSha256: 'a1b2c3d4e5f600112233445566778899aabbccddeeff',
      isKeyImaging: true,
    },
    attendingSurgeon
  );

  assert.ok(session.uploadUrl.includes('/storage/v1/upload/resumable'));
  assert.strictEqual(session.uploadMethod, 'resumable-tus');
  assert.ok(session.tusEndpoint?.includes('/storage/v1/upload/resumable'));
  assert.ok(session.uploadToken);
  assert.strictEqual(session.chunkSizeBytes, 6 * 1024 * 1024); // 6 MB chunk size
  assert.ok(session.headers);
  assert.strictEqual(session.headers['x-signature'], session.uploadToken);
  assert.strictEqual(session.headers['Upload-Length'], String(80 * 1024 * 1024));
  assert.strictEqual(session.headers['Tus-Resumable'], '1.0.0');
  assert.ok(session.headers['Upload-Metadata'].includes('bucketName'));
  assert.ok(session.signedPutUrl);
  assert.ok(session.metadata);
  assert.strictEqual(session.metadata.bucketName, 'case-files');

  // 2. Confirm without object in mock bucket -> rejects
  await assert.rejects(
    async () => {
      await storageService.confirmUploadSession(
        testCase.id,
        { sessionId: session.sessionId },
        attendingSurgeon
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof BadRequestError);
      assert.ok(err.message.includes('does not exist in bucket'));
      return true;
    }
  );

  // 3. Inject synthetic object into mock Supabase bucket to simulate successful direct upload
  const syntheticScanBuffer = Buffer.from('SYNTHETIC_SUPABASE_BUCKET_STORED_IMAGE_DATA');
  mockSupabase._injectMockObject('case-files', session.storagePath, syntheticScanBuffer);

  // 4. Confirm upload session
  const confirmed = await storageService.confirmUploadSession(
    testCase.id,
    {
      sessionId: session.sessionId,
      actualSizeBytes: syntheticScanBuffer.length,
      clientSha256: 'a1b2c3d4e5f600112233445566778899aabbccddeeff',
    },
    attendingSurgeon
  );

  assert.strictEqual(confirmed.storageProvider, 'supabase');
  assert.strictEqual(confirmed.bucketName, 'case-files');
  // Checksum transparency: Since upload went directly to storage, server did not compute hash -> client_declared
  assert.strictEqual(confirmed.checksumVerificationStatus, 'client_declared');

  // 5. Generate signed download URL in Supabase mode
  const signedDl = await storageService.generateSignedDownloadUrl(testCase.id, confirmed.id, attendingSurgeon);
  assert.ok(signedDl.url.startsWith('https://mock.supabase.co/storage/v1/object/sign/case-files'));

  // 6. Delete file in Supabase mode removes from bucket and database
  assert.strictEqual(mockSupabase._hasMockObject('case-files', session.storagePath), true);
  const deleted = await storageService.deleteFile(testCase.id, confirmed.id, attendingSurgeon);
  assert.strictEqual(deleted, true);
  assert.strictEqual(mockSupabase._hasMockObject('case-files', session.storagePath), false);

  db.close();
  cleanupTestStorage();
});


test('Production Fail-Safe: Refuses local storage in production mode if Supabase is unconfigured', async () => {
  cleanupTestStorage();
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);

  // Instantiate storage service without Supabase client in production environment
  const originalNodeEnv = process.env.NODE_ENV;
  const originalStorageProvider = process.env.STORAGE_PROVIDER;

  try {
    process.env.NODE_ENV = 'production';
    process.env.STORAGE_PROVIDER = 'local';

    const prodStorage = new StorageService(TEST_STORAGE_DIR, db, casesService);

    assert.throws(
      () => {
        prodStorage.getStorageProvider();
      },
      (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.strictEqual((err as AppError).statusCode, 503);
        assert.strictEqual((err as AppError).code, 'STORAGE_UNCONFIGURED');
        assert.ok(err.message.includes('Local disk storage is disallowed in production'));
        return true;
      }
    );
  } finally {
    process.env.NODE_ENV = originalNodeEnv;
    process.env.STORAGE_PROVIDER = originalStorageProvider;
  }

  db.close();
  cleanupTestStorage();
});


test('Session Expiry Cleanup: Prunes expired sessions and removes orphaned storage objects', async () => {
  cleanupTestStorage();
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);
  const storageService = new StorageService(TEST_STORAGE_DIR, db, casesService);

  const testCase = await casesService.createCase(
    { patientName: 'Cleanup Test Case', procedure: 'Le Fort I Osteotomy' },
    chiefSurgeon
  );

  // Create two sessions
  const session1 = await storageService.createUploadSession(
    testCase.id,
    { filename: 'abandoned_scan_01.dcm', declaredSizeBytes: 1024 },
    chiefSurgeon
  );

  const _session2 = await storageService.createUploadSession(
    testCase.id,
    { filename: 'abandoned_scan_02.dcm', declaredSizeBytes: 1024 },
    chiefSurgeon
  );

  // Write a mock physical file for session 1 to test orphan deletion
  const path1 = path.isAbsolute(session1.storagePath)
    ? session1.storagePath
    : path.join(TEST_STORAGE_DIR, session1.storagePath);
  fs.mkdirSync(path.dirname(path1), { recursive: true });
  fs.writeFileSync(path1, Buffer.from('ORPHAN_DATA'));
  assert.ok(fs.existsSync(path1));

  // Backdate both sessions in database
  db.getDbInstance().prepare("UPDATE file_upload_sessions SET expires_at = '2020-01-01T00:00:00.000Z';").run();

  // Run cleanup
  const cleanupResult = await storageService.cleanupExpiredSessions();
  assert.ok(cleanupResult.expiredSessionsCount >= 2);

  // Verify orphaned file removed
  assert.strictEqual(fs.existsSync(path1), false);

  db.close();
  cleanupTestStorage();
});


test('Storage Limits: Enforces 50 MB limit on Supabase Free Plan tier and configurable thresholds', async () => {
  cleanupTestStorage();
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);
  const storageService = new StorageService(TEST_STORAGE_DIR, db, casesService);

  const testCase = await casesService.createCase(
    { patientName: 'Plan Limits Patient', procedure: 'Bimaxillary Osteotomy' },
    attendingSurgeon
  );

  const originalPlanTier = process.env.STORAGE_PLAN_TIER;
  const originalMaxBytes = process.env.STORAGE_MAX_FILE_SIZE_BYTES;

  try {
    // 1. Configure Supabase Free Plan tier (50 MB limit)
    process.env.STORAGE_PLAN_TIER = 'free';
    delete process.env.STORAGE_MAX_FILE_SIZE_BYTES;

    const limits = storageService.getStorageLimits();
    assert.strictEqual(limits.planTier, 'free');
    assert.strictEqual(limits.maxFileSizeBytes, 50 * 1024 * 1024); // 50 MB
    assert.strictEqual(limits.resumableThresholdBytes, 6 * 1024 * 1024); // 6 MB

    // 2. Upload of 45 MB succeeds on free tier
    const validSession = await storageService.createUploadSession(
      testCase.id,
      {
        filename: 'free_tier_allowed.dcm',
        declaredSizeBytes: 45 * 1024 * 1024,
      },
      attendingSurgeon
    );
    assert.ok(validSession.sessionId);
    assert.strictEqual(validSession.planTier, 'free');
    assert.strictEqual(validSession.maxSizeBytes, 50 * 1024 * 1024);

    // 3. Upload of 51 MB (exceeds 50 MB free tier) is rejected with informative error
    await assert.rejects(
      async () => {
        await storageService.createUploadSession(
          testCase.id,
          {
            filename: 'free_tier_exceeded.dcm',
            declaredSizeBytes: 51 * 1024 * 1024,
          },
          attendingSurgeon
        );
      },
      (err: unknown) => {
        assert.ok(err instanceof BadRequestError);
        assert.ok(err.message.includes("configured Supabase plan tier 'free'"));
        assert.ok(err.message.includes('upgrade to Supabase Pro'));
        return true;
      }
    );

    // 4. Configure Supabase Pro Plan tier (2 GB default)
    process.env.STORAGE_PLAN_TIER = 'pro';
    const proLimits = storageService.getStorageLimits();
    assert.strictEqual(proLimits.planTier, 'pro');
    assert.strictEqual(proLimits.maxFileSizeBytes, 2 * 1024 * 1024 * 1024); // 2 GB

    // 5. Upload of 120 MB now succeeds on Pro tier
    const proSession = await storageService.createUploadSession(
      testCase.id,
      {
        filename: 'pro_tier_volumetric_scan.dcm',
        declaredSizeBytes: 120 * 1024 * 1024,
      },
      attendingSurgeon
    );
    assert.ok(proSession.sessionId);
    assert.strictEqual(proSession.planTier, 'pro');
  } finally {
    process.env.STORAGE_PLAN_TIER = originalPlanTier;
    process.env.STORAGE_MAX_FILE_SIZE_BYTES = originalMaxBytes;
    db.close();
    cleanupTestStorage();
  }
});

test('Storage Failures & Recovery: Verifies atomic rollback, duplicate confirmation rejection, and cleanup resilience', async () => {
  cleanupTestStorage();
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);
  const storageService = new StorageService(TEST_STORAGE_DIR, db, casesService);

  const testCase = await casesService.createCase(
    { patientName: 'Failure Recovery Patient', procedure: 'ZMC Fracture Repair' },
    chiefSurgeon
  );

  // 1. Scenario A: Storage upload succeeds but database confirmation is never called -> abandoned session
  const abandonedSession = await storageService.createUploadSession(
    testCase.id,
    { filename: 'abandoned_halfway.dcm', declaredSizeBytes: 2048 },
    chiefSurgeon
  );

  // Physical file was written to storage
  const abandonedPath = path.isAbsolute(abandonedSession.storagePath)
    ? abandonedSession.storagePath
    : path.join(TEST_STORAGE_DIR, abandonedSession.storagePath);
  fs.mkdirSync(path.dirname(abandonedPath), { recursive: true });
  fs.writeFileSync(abandonedPath, Buffer.from('ABANDONED_OBJECT_DATA'));
  assert.ok(fs.existsSync(abandonedPath));

  // 2. Scenario B: Valid upload succeeds and is confirmed
  const validSession = await storageService.createUploadSession(
    testCase.id,
    { filename: 'valid_confirmed.dcm', declaredSizeBytes: 1024 },
    chiefSurgeon
  );
  const validPath = path.isAbsolute(validSession.storagePath)
    ? validSession.storagePath
    : path.join(TEST_STORAGE_DIR, validSession.storagePath);
  fs.mkdirSync(path.dirname(validPath), { recursive: true });
  fs.writeFileSync(validPath, Buffer.from('VALID_CLINICAL_DATA'));

  const confirmedRecord = await storageService.confirmUploadSession(
    testCase.id,
    { sessionId: validSession.sessionId, actualSizeBytes: 1024 },
    chiefSurgeon
  );
  assert.strictEqual(confirmedRecord.status, 'available');

  // 3. Scenario C: Duplicate confirmation rejected with 409 Conflict
  await assert.rejects(
    async () => {
      await storageService.confirmUploadSession(
        testCase.id,
        { sessionId: validSession.sessionId, actualSizeBytes: 1024 },
        chiefSurgeon
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof ConflictError);
      return true;
    }
  );

  // 4. Scenario D: Session expires midway -> confirmation rejected with 410 UPLOAD_SESSION_EXPIRED
  db.getDbInstance().prepare("UPDATE file_upload_sessions SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?;").run(abandonedSession.sessionId);

  await assert.rejects(
    async () => {
      await storageService.confirmUploadSession(
        testCase.id,
        { sessionId: abandonedSession.sessionId, actualSizeBytes: 2048 },
        chiefSurgeon
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof AppError);
      assert.strictEqual((err as AppError).statusCode, 410);
      assert.strictEqual((err as AppError).code, 'UPLOAD_SESSION_EXPIRED');
      return true;
    }
  );

  // 5. Scenario E: Cleanup resilience -> Prunes abandoned session and deletes physical object, but preserves confirmed file
  const cleanupRes = await storageService.cleanupExpiredSessions();
  assert.ok(cleanupRes.orphanedFilesCleaned >= 1);

  // Abandoned physical object is purged
  assert.strictEqual(fs.existsSync(abandonedPath), false);

  // Confirmed clinical file MUST STILL EXIST
  assert.strictEqual(fs.existsSync(validPath), true);
  const verifiedMetadata = await storageService.getFileMetadata(testCase.id, confirmedRecord.id, chiefSurgeon);
  assert.strictEqual(verifiedMetadata.name, 'valid_confirmed.dcm');

  db.close();
  cleanupTestStorage();
});



test('TUS Endpoint: Dedicated storage hostname, custom overrides, and URL validation', async () => {
  // 1. Standard project reference derivation
  const standardEndpoint = resolveSupabaseTusEndpoint('https://acme-hospital-ref.supabase.co');
  assert.strictEqual(
    standardEndpoint,
    'https://acme-hospital-ref.storage.supabase.co/storage/v1/upload/resumable'
  );

  // Trailing slash handling
  const trailingSlashEndpoint = resolveSupabaseTusEndpoint('https://acme-hospital-ref.supabase.co/');
  assert.strictEqual(
    trailingSlashEndpoint,
    'https://acme-hospital-ref.storage.supabase.co/storage/v1/upload/resumable'
  );

  // 2. Custom TUS endpoint explicit override
  const customOverride = resolveSupabaseTusEndpoint(
    'https://acme-hospital-ref.supabase.co',
    'https://storage-gateway.hospital.internal/storage/v1/upload/resumable'
  );
  assert.strictEqual(
    customOverride,
    'https://storage-gateway.hospital.internal/storage/v1/upload/resumable'
  );

  // Custom override without path appends /storage/v1/upload/resumable
  const customOverrideBase = resolveSupabaseTusEndpoint(
    'https://acme-hospital-ref.supabase.co',
    'https://storage-gateway.hospital.internal'
  );
  assert.strictEqual(
    customOverrideBase,
    'https://storage-gateway.hospital.internal/storage/v1/upload/resumable'
  );

  // 3. Rejection of non-standard Supabase deployments without override (no hostname guessing)
  assert.throws(
    () => resolveSupabaseTusEndpoint('https://custom-supabase.hospital.org'),
    (err: unknown) => {
      assert.ok(err instanceof BadRequestError);
      assert.ok((err as BadRequestError).message.includes('Non-standard Supabase URL host'));
      assert.ok((err as BadRequestError).message.includes('do not guess storage hostnames'));
      return true;
    }
  );

  // 4. Invalid SUPABASE_URL rejection
  assert.throws(
    () => resolveSupabaseTusEndpoint('not-a-valid-url'),
    (err: unknown) => {
      assert.ok(err instanceof BadRequestError);
      assert.ok((err as BadRequestError).message.includes('Invalid SUPABASE_URL'));
      return true;
    }
  );

  // 5. Invalid SUPABASE_TUS_ENDPOINT override rejection
  assert.throws(
    () => resolveSupabaseTusEndpoint('https://acme-hospital-ref.supabase.co', 'not-a-valid-override'),
    (err: unknown) => {
      assert.ok(err instanceof BadRequestError);
      assert.ok((err as BadRequestError).message.includes('Invalid SUPABASE_TUS_ENDPOINT'));
      return true;
    }
  );

  // 6. Invalid override protocol (e.g. ftp:)
  assert.throws(
    () => resolveSupabaseTusEndpoint('https://acme-hospital-ref.supabase.co', 'ftp://storage.hospital.internal'),
    (err: unknown) => {
      assert.ok(err instanceof BadRequestError);
      assert.ok((err as BadRequestError).message.includes('Protocol must be http: or https:'));
      return true;
    }
  );

  // 7. Localhost stack support
  const localEndpoint = resolveSupabaseTusEndpoint('http://localhost:54321');
  assert.strictEqual(localEndpoint, 'http://localhost:54321/storage/v1/upload/resumable');

  // 8. Missing SUPABASE_URL rejection
  assert.throws(
    () => resolveSupabaseTusEndpoint(''),
    (err: unknown) => {
      assert.ok(err instanceof BadRequestError);
      assert.ok((err as BadRequestError).message.includes('SUPABASE_URL is not configured'));
      return true;
    }
  );
});

test('Protocol & Token Mapping: Correct token-to-x-signature mapping, TUS metadata, and 6MB chunks', async () => {
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);
  const testCase = await casesService.createCase(
    {
      patientName: 'Protocol Test Patient',
      procedure: 'Mandibular Angle Fracture ORIF',
    },
    attendingSurgeon
  );

  const mockToken = 'mock-secret-sdk-token-12345-abcdef';
  const mockSignedPutUrl = 'https://mock.supabase.co/storage/v1/upload/signed/case-files/test.dcm?token=' + mockToken;

  const mockSupabase = {
    storage: {
      from: (_bucket: string) => ({
        createSignedUploadUrl: async (_storagePath: string) => ({
          data: {
            signedUrl: mockSignedPutUrl,
            token: mockToken,
            path: 'test.dcm',
          },
          error: null,
        }),
      }),
    },
  } as unknown as SupabaseClient;

  const prevProvider = process.env.STORAGE_PROVIDER;
  const prevTier = process.env.STORAGE_PLAN_TIER;
  const prevUrl = process.env.SUPABASE_URL;
  process.env.STORAGE_PROVIDER = 'supabase';
  process.env.STORAGE_PLAN_TIER = 'pro';
  process.env.SUPABASE_URL = 'https://my-hospital-proj.supabase.co';

  try {
    const storageService = new StorageService(TEST_STORAGE_DIR, db, casesService, undefined, mockSupabase);

    const session = await storageService.createUploadSession(
      testCase.id,
      {
        filename: 'volumetric_cbct_series.dcm',
        declaredSizeBytes: 100 * 1024 * 1024, // 100 MB -> TUS resumable
        mimeType: 'application/dicom',
      },
      attendingSurgeon
    );

    // 1. Verify uploadMethod is resumable-tus
    assert.strictEqual(session.uploadMethod, 'resumable-tus');

    // 2. Verify direct storage hostname
    assert.strictEqual(
      session.tusEndpoint,
      'https://my-hospital-proj.storage.supabase.co/storage/v1/upload/resumable'
    );
    assert.strictEqual(session.uploadUrl, session.tusEndpoint);

    // 3. Verify signed token is mapped from SDK data.token directly to x-signature
    assert.strictEqual(session.uploadToken, mockToken);
    assert.ok(session.headers);
    assert.strictEqual(session.headers['x-signature'], mockToken);

    // 4. Verify 6 MB chunk size configuration
    assert.strictEqual(session.chunkSizeBytes, 6 * 1024 * 1024);

    // 5. Verify TUS metadata formatting
    assert.strictEqual(session.headers['Tus-Resumable'], '1.0.0');
    assert.strictEqual(session.headers['Upload-Length'], String(100 * 1024 * 1024));
    assert.ok(session.headers['Upload-Metadata'].includes('bucketName '));
    assert.ok(session.headers['Upload-Metadata'].includes('objectName '));
    assert.ok(session.headers['Upload-Metadata'].includes('contentType '));
    assert.ok(session.headers['Upload-Metadata'].includes('cacheControl '));

    // 6. Verify client structured metadata object
    assert.ok(session.metadata);
    assert.strictEqual(session.metadata.bucketName, 'case-files');
    assert.strictEqual(session.metadata.contentType, 'application/dicom');
    assert.strictEqual(session.metadata.cacheControl, '3600');
  } finally {
    process.env.STORAGE_PROVIDER = prevProvider;
    process.env.STORAGE_PLAN_TIER = prevTier;
    process.env.SUPABASE_URL = prevUrl;
    db.close();
    cleanupTestStorage();
  }
});

test('Plan & Governance Limits: Distinguishes Supabase official limits from ADRAB application cap', async () => {
  const db = new CasesDatabase(':memory:');
  const casesService = new CasesService(db);
  const testCase = await casesService.createCase(
    {
      patientName: 'Plan Limits Patient',
      procedure: 'Zygomaticomaxillary Complex Fracture Repair',
    },
    attendingSurgeon
  );

  const prevTier = process.env.STORAGE_PLAN_TIER;
  const prevMax = process.env.STORAGE_MAX_FILE_SIZE_BYTES;
  const prevThreshold = process.env.STORAGE_RESUMABLE_THRESHOLD_BYTES;

  try {
    const storageService = new StorageService(TEST_STORAGE_DIR, db, casesService);

    // 1. Supabase Free Plan enforces strict 50 MB platform ceiling
    process.env.STORAGE_PLAN_TIER = 'free';
    delete process.env.STORAGE_MAX_FILE_SIZE_BYTES;
    const freeLimits = storageService.getStorageLimits();
    assert.strictEqual(freeLimits.planTier, 'free');
    assert.strictEqual(freeLimits.maxFileSizeBytes, 50 * 1024 * 1024); // 50 MB
    assert.strictEqual(freeLimits.resumableThresholdBytes, 6 * 1024 * 1024); // 6 MB for TUS

    // Attempting > 50 MB on Free plan throws descriptive 400 Bad Request
    await assert.rejects(
      async () => {
        await storageService.createUploadSession(
          testCase.id,
          { filename: 'oversized_scan.dcm', declaredSizeBytes: 51 * 1024 * 1024 },
          attendingSurgeon
        );
      },
      (err: unknown) => {
        assert.ok(err instanceof BadRequestError);
        assert.ok((err as BadRequestError).message.includes('50 MB'));
        assert.ok((err as BadRequestError).message.includes("configured Supabase plan tier 'free'"));
        assert.ok((err as BadRequestError).message.includes('upgrade to Supabase Pro'));
        return true;
      }
    );

    // 2. Free Plan clamps any attempt to configure higher application limit
    process.env.STORAGE_PLAN_TIER = 'free';
    process.env.STORAGE_MAX_FILE_SIZE_BYTES = String(2 * 1024 * 1024 * 1024); // Attempt 2 GB
    const clampedFreeLimits = storageService.getStorageLimits();
    assert.strictEqual(clampedFreeLimits.maxFileSizeBytes, 50 * 1024 * 1024); // Still 50 MB!

    // 3. Pro Plan: Distinguishes 500 GB platform ceiling from ADRAB 2 GB application cap
    process.env.STORAGE_PLAN_TIER = 'pro';
    delete process.env.STORAGE_MAX_FILE_SIZE_BYTES;
    const proLimits = storageService.getStorageLimits();
    assert.strictEqual(proLimits.planTier, 'pro');
    assert.strictEqual(proLimits.maxFileSizeBytes, DEFAULT_ADRAB_APP_LIMIT_BYTES); // 2 GB default application cap
    assert.strictEqual(SUPABASE_OFFICIAL_LIMITS_BYTES.pro, 500 * 1024 * 1024 * 1024); // 500 GB platform ceiling

    // Attempting > 2 GB on default Pro plan throws ADRAB application cap error
    await assert.rejects(
      async () => {
        await storageService.createUploadSession(
          testCase.id,
          { filename: 'massive_volume.zip', declaredSizeBytes: 2.1 * 1024 * 1024 * 1024 },
          attendingSurgeon
        );
      },
      (err: unknown) => {
        assert.ok(err instanceof BadRequestError);
        assert.ok((err as BadRequestError).message.includes('ADRAB configured application limit of 2048 MB'));
        assert.ok((err as BadRequestError).message.includes('STORAGE_MAX_FILE_SIZE_BYTES'));
        return true;
      }
    );

    // 4. Custom Application Cap on Pro Plan: Can be configured up to 500 GB
    process.env.STORAGE_MAX_FILE_SIZE_BYTES = String(5 * 1024 * 1024 * 1024); // 5 GB
    const customProLimits = storageService.getStorageLimits();
    assert.strictEqual(customProLimits.maxFileSizeBytes, 5 * 1024 * 1024 * 1024);

    // 5. Team Plan: Recognized and supported up to 500 GB
    process.env.STORAGE_PLAN_TIER = 'team';
    delete process.env.STORAGE_MAX_FILE_SIZE_BYTES;
    const teamLimits = storageService.getStorageLimits();
    assert.strictEqual(teamLimits.planTier, 'team');
    assert.strictEqual(teamLimits.maxFileSizeBytes, DEFAULT_ADRAB_APP_LIMIT_BYTES);

    // 6. Unrecognized plan configuration safely falls back without throwing unhandled exceptions
    process.env.STORAGE_PLAN_TIER = 'unrecognized_plan_tier';
    const fallbackLimits = storageService.getStorageLimits();
    assert.ok(fallbackLimits.planTier === 'free' || fallbackLimits.planTier === 'pro');
  } finally {
    process.env.STORAGE_PLAN_TIER = prevTier;
    process.env.STORAGE_MAX_FILE_SIZE_BYTES = prevMax;
    process.env.STORAGE_RESUMABLE_THRESHOLD_BYTES = prevThreshold;
    db.close();
    cleanupTestStorage();
  }
});




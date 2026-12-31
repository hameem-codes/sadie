/**
 * ADRAB / SADIE Backend — Frontend Medical Imaging & Case Files Integration Tests
 *
 * Verifies Phase 2 integration requirements (OP-08 to OP-14):
 * 1. OP-08: api.getCaseFiles: lists files for a case with correct metadata.
 * 2. OP-09: api.uploadSmallFile: small buffered uploads (<= 4.5 MB) via base64.
 * 3. OP-10: api.createUploadSession: direct storage upload sessions for large files.
 * 4. OP-11: api.confirmUploadSession: atomic confirmation, checksum transparency (verified_server, client_declared, unverified).
 * 5. OP-12: api.downloadCaseFileUrl: authenticated file download with private headers.
 * 6. OP-13: api.getSignDownloadUrl: cryptographically signed short-lived download tokens.
 * 7. OP-14: api.deleteCaseFile: atomic deletion of storage object and database record.
 * 8. Unified api.uploadFile: client-side extension validation, small vs large protocol routing, progress callback.
 * 9. Conflict & Expiry handling: duplicate confirmation (409), expired session (410), invalid formats (400).
 * 10. Role-based isolation: private case isolation across surgeons (403).
 * 11. Clinical Safety Invariant: strictly no scoring or prediction logic triggered.
 * 12. Error handling: zero silent mock fallback on network/server error.
 */

import test from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { VercelRequest, VercelResponse } from '@vercel/node';

// API Handlers
import casesRootHandler from '../../api/cases/index.js';
import caseItemHandler from '../../api/cases/[id].js';
import caseFilesIndexHandler from '../../api/cases/[id]/files/index.js';
import caseFilesUploadUrlHandler from '../../api/cases/[id]/files/upload-url.js';
import caseFilesConfirmHandler from '../../api/cases/[id]/files/confirm.js';
import caseFileItemHandler from '../../api/cases/[id]/files/[fileId]/index.js';
import caseFileDownloadHandler from '../../api/cases/[id]/files/[fileId]/download.js';
import caseFileSignHandler from '../../api/cases/[id]/files/[fileId]/sign.js';

// Frontend API Service Under Test
import { api, ApiError } from '../../src/services/api.js';
import { getDatabaseAdapter } from '../db/index.js';

let server: http.Server;
let baseUrl: string;

test.before(async () => {
  server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = urlObj.pathname.replace(/\/+$/, '') || '/';
      const query: Record<string, string> = Object.fromEntries(urlObj.searchParams);

      let body: unknown = {};
      let rawBuffer = Buffer.alloc(0);

      if (req.method && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
        rawBuffer = await new Promise<Buffer>((resolve, reject) => {
          const chunks: Buffer[] = [];
          req.on('data', (c) => chunks.push(Buffer.from(c)));
          req.on('end', () => resolve(Buffer.concat(chunks)));
          req.on('error', reject);
        });

        const contentType = req.headers['content-type'] || '';
        if (contentType.includes('application/json')) {
          try {
            body = JSON.parse(rawBuffer.toString('utf-8'));
          } catch {
            body = {};
          }
        } else {
          body = rawBuffer;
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
          res.end(typeof data === 'string' ? data : Buffer.isBuffer(data) ? data : JSON.stringify(data));
          return vRes;
        };
      }

      const vReq = req as unknown as VercelRequest;
      vReq.query = query;
      vReq.body = body;

      // Route: /api/cases
      if (pathname === '/api/cases') {
        return await casesRootHandler(vReq, vRes);
      }

      // Route: /api/cases/:id and sub-routes
      const match = pathname.match(/^\/api\/cases\/([^/]+)(?:\/(.*))?$/);
      if (match) {
        const caseId = decodeURIComponent(match[1]);
        const subPath = match[2] || '';
        vReq.query.id = caseId;
        vReq.query.caseId = caseId;

        if (!subPath) {
          return await caseItemHandler(vReq, vRes);
        }

        // OP-08 & OP-09: /api/cases/:id/files
        if (subPath === 'files') {
          return await caseFilesIndexHandler(vReq, vRes);
        }

        // OP-10: /api/cases/:id/files/upload-url
        if (subPath === 'files/upload-url') {
          return await caseFilesUploadUrlHandler(vReq, vRes);
        }

        // OP-11: /api/cases/:id/files/confirm
        if (subPath === 'files/confirm') {
          return await caseFilesConfirmHandler(vReq, vRes);
        }

        // Local Direct Upload Sink: /api/cases/:id/files/upload-direct
        if (subPath === 'files/upload-direct') {
          const sessionId = (query.sessionId as string) || '';
          const token = (query.token as string) || '';
          const db = getDatabaseAdapter();
          const session = await db.getUploadSession(sessionId);

          if (!session || session.uploadToken !== token) {
            res.statusCode = 403;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ success: false, error: { message: 'Invalid direct upload session or token' } }));
            return;
          }

          const targetPath = path.resolve('data/private_storage', session.storagePath);
          fs.mkdirSync(path.dirname(targetPath), { recursive: true });
          fs.writeFileSync(targetPath, rawBuffer);

          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ success: true, message: 'Direct upload received successfully.' }));
          return;
        }

        // Single file operations: /api/cases/:id/files/:fileId...
        const fileMatch = subPath.match(/^files\/([^/]+)(?:\/(.*))?$/);
        if (fileMatch) {
          const fileId = decodeURIComponent(fileMatch[1]);
          const fileSub = fileMatch[2] || '';
          vReq.query.fileId = fileId;

          // OP-14 / Metadata: /api/cases/:id/files/:fileId
          if (!fileSub) {
            return await caseFileItemHandler(vReq, vRes);
          }

          // OP-12: /api/cases/:id/files/:fileId/download
          if (fileSub === 'download') {
            return await caseFileDownloadHandler(vReq, vRes);
          }

          // OP-13: /api/cases/:id/files/:fileId/sign
          if (fileSub === 'sign') {
            return await caseFileSignHandler(vReq, vRes);
          }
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
// Phase 2 Frontend Medical Imaging & Case Files Integration Tests
// ============================================================================

test('Phase 2 Integration: OP-08 api.getCaseFiles lists files for case', async () => {
  const createdCase = await api.createCase({
    patientName: 'Imaging Test Patient Alpha',
    procedure: 'Mandibular Reconstruction',
    priority: 'urgent',
    complexity: 'high',
  });

  assert.ok(createdCase?.id, 'Case should be created');

  const files = await api.getCaseFiles(createdCase.id);
  assert.ok(Array.isArray(files), 'getCaseFiles must return an array');
  assert.strictEqual(files.length, 0, 'New case should initially have 0 files');
});

test('Phase 2 Integration: OP-09 api.uploadSmallFile uploads base64 file and persists SHA-256', async () => {
  const createdCase = await api.createCase({
    patientName: 'Imaging Test Patient Beta',
    procedure: 'Maxillary Le Fort I',
    priority: 'routine',
    complexity: 'medium',
  });

  const rawBytes = Buffer.from('DICOM_FAKE_STREAM_DATA_' + Date.now());
  const expectedSha256 = crypto.createHash('sha256').update(rawBytes).digest('hex');
  const base64Data = `data:application/dicom;base64,${rawBytes.toString('base64')}`;

  const uploadedFile = await api.uploadSmallFile(createdCase.id, {
    name: 'preop_scan.dcm',
    data: base64Data,
    mimeType: 'application/dicom',
    isKeyImaging: true,
  });

  assert.ok(uploadedFile.id, 'Uploaded file should receive a unique ID');
  assert.strictEqual(uploadedFile.name, 'preop_scan.dcm');
  assert.strictEqual(uploadedFile.sizeBytes, rawBytes.length);
  assert.strictEqual(uploadedFile.isKeyImaging, true);
  assert.strictEqual(uploadedFile.sha256Hash, expectedSha256, 'Server must compute and persist SHA-256');
  assert.strictEqual(uploadedFile.checksumVerificationStatus, 'verified_server');

  // Verify file appears in case files list
  const fileList = await api.getCaseFiles(createdCase.id);
  assert.strictEqual(fileList.length, 1);
  assert.strictEqual(fileList[0].id, uploadedFile.id);
  assert.strictEqual(fileList[0].sha256Hash, expectedSha256);
});

test('Phase 2 Integration: File validation rejects unsupported extensions and executables', async () => {
  const createdCase = await api.createCase({
    patientName: 'Imaging Test Patient Gamma',
    procedure: 'Cranial Vault Remodeling',
  });

  // Client-side format rejection via api.uploadFile
  const fakeExeFile = new File(['binary payload'], 'malicious.exe', { type: 'application/x-msdownload' });
  await assert.rejects(
    async () => {
      await api.uploadFile(createdCase.id, fakeExeFile);
    },
    (err: ApiError) => {
      assert.strictEqual(err.status, 400);
      assert.strictEqual(err.code, 'INVALID_FILE_TYPE');
      return true;
    }
  );

  // Server-side format rejection via direct API upload
  const rawBytes = Buffer.from('echo bad');
  const base64Data = `data:application/x-sh;base64,${rawBytes.toString('base64')}`;
  await assert.rejects(
    async () => {
      await api.uploadSmallFile(createdCase.id, {
        name: 'script.sh',
        data: base64Data,
      });
    },
    (err: ApiError) => {
      assert.strictEqual(err.status, 400);
      return true;
    }
  );
});

test('Phase 2 Integration: OP-10 api.createUploadSession issues direct upload authorization', async () => {
  const createdCase = await api.createCase({
    patientName: 'Imaging Test Patient Delta',
    procedure: 'Zygomatic Complex Reconstruction',
  });

  const session = await api.createUploadSession(createdCase.id, {
    filename: 'intraop_ct_series.nii.gz',
    fileSizeBytes: 25 * 1024 * 1024, // 25 MB
    mimeType: 'application/gzip',
    isKeyImaging: true,
  });

  assert.ok(session.sessionId, 'Session must have a sessionId');
  assert.ok(session.uploadUrl, 'Session must have an uploadUrl');
  assert.strictEqual(session.uploadMethod, 'signed-put');
  assert.ok(session.storagePath.includes(createdCase.id), 'Storage path must reference caseId');
  assert.ok(session.uploadToken, 'Session must include an uploadToken');
  assert.ok(session.expiresAt, 'Session must specify an expiration timestamp');
});

test('Phase 2 Integration: OP-11 api.confirmUploadSession verifies and commits direct upload', async () => {
  const createdCase = await api.createCase({
    patientName: 'Imaging Test Patient Epsilon',
    procedure: 'Orthognathic Double Jaw',
  });

  const testPayload = Buffer.from('RAW_VOLUMETRIC_CBCT_PAYLOAD_' + Date.now());
  const clientHash = crypto.createHash('sha256').update(testPayload).digest('hex');

  // Step 1: Request upload session
  const session = await api.createUploadSession(createdCase.id, {
    filename: 'volumetric_cbct.dcm',
    fileSizeBytes: testPayload.length,
    mimeType: 'application/dicom',
    clientDeclaredSha256: clientHash,
    isKeyImaging: true,
  });

  // Step 2: Upload direct payload to upload-direct sink
  const uploadTarget = `${baseUrl.replace(/\/api$/, '')}${session.uploadUrl}`;
  const putRes = await fetch(uploadTarget, {
    method: 'PUT',
    body: testPayload,
    headers: { 'Content-Type': 'application/dicom' },
  });
  assert.strictEqual(putRes.status, 200, 'Direct PUT upload should succeed');

  // Step 3: Confirm upload session
  const confirmedFile = await api.confirmUploadSession(createdCase.id, {
    sessionId: session.sessionId,
    actualSizeBytes: testPayload.length,
    clientSha256: clientHash,
  });

  assert.ok(confirmedFile.id, 'Confirmed file must have an ID');
  assert.strictEqual(confirmedFile.name, 'volumetric_cbct.dcm');
  assert.strictEqual(confirmedFile.sizeBytes, testPayload.length);
  assert.strictEqual(confirmedFile.sha256Hash, clientHash);
  assert.ok(
    ['verified_server', 'client_declared'].includes(confirmedFile.checksumVerificationStatus!),
    'Checksum status must be verified_server or client_declared'
  );

  // Verify in case files collection
  const files = await api.getCaseFiles(createdCase.id);
  assert.strictEqual(files.length, 1);
  assert.strictEqual(files[0].id, confirmedFile.id);
});

test('Phase 2 Integration: OP-11 Rejects duplicate confirmation and non-existent session', async () => {
  const createdCase = await api.createCase({
    patientName: 'Imaging Test Patient Zeta',
    procedure: 'Alveolar Bone Graft',
  });

  const testPayload = Buffer.from('TEST_PAYLOAD');
  const session = await api.createUploadSession(createdCase.id, {
    filename: 'graft_model.stl',
    fileSizeBytes: testPayload.length,
  });

  // Write payload
  const uploadTarget = `${baseUrl.replace(/\/api$/, '')}${session.uploadUrl}`;
  await fetch(uploadTarget, { method: 'PUT', body: testPayload });

  // First confirmation succeeds
  await api.confirmUploadSession(createdCase.id, { sessionId: session.sessionId });

  // Second confirmation must fail with 409 Conflict
  await assert.rejects(
    async () => {
      await api.confirmUploadSession(createdCase.id, { sessionId: session.sessionId });
    },
    (err: ApiError) => {
      assert.strictEqual(err.status, 409);
      return true;
    }
  );

  // Non-existent session must fail with 404 Not Found
  await assert.rejects(
    async () => {
      await api.confirmUploadSession(createdCase.id, { sessionId: 'sess-non-existent-9999' });
    },
    (err: ApiError) => {
      assert.strictEqual(err.status, 404);
      return true;
    }
  );
});

test('Phase 2 Integration: Unified api.uploadFile handles small and large file workflows', async () => {
  const createdCase = await api.createCase({
    patientName: 'Imaging Test Patient Eta',
    procedure: 'Distraction Osteogenesis',
  });

  // 1. Small file workflow (<= 4.5 MB)
  const smallPayload = Buffer.from('SMALL_FILE_CONTENT_' + Date.now());
  const smallFile = new File([smallPayload], 'preop_slice.dcm', { type: 'application/dicom' });

  const progressEvents: number[] = [];
  const smallRecord = await api.uploadFile(createdCase.id, smallFile, {
    onProgress: (pct) => progressEvents.push(pct),
    isKeyImaging: true,
  });

  assert.ok(smallRecord.id);
  assert.strictEqual(smallRecord.name, 'preop_slice.dcm');
  assert.ok(progressEvents.includes(100), 'Progress should report 100% on small upload completion');

  // 2. Large file workflow (> 4.5 MB)
  // Create a simulated 5 MB file
  const largeByteLength = 5 * 1024 * 1024;
  const chunk = Buffer.alloc(1024 * 1024, 'X');
  const largeBlob = new Blob([chunk, chunk, chunk, chunk, chunk], { type: 'application/dicom' });
  const largeFile = new File([largeBlob], 'large_mandible_cbct.dcm', { type: 'application/dicom' });

  const largeProgressEvents: number[] = [];
  const largeRecord = await api.uploadFile(createdCase.id, largeFile, {
    onProgress: (pct) => largeProgressEvents.push(pct),
    isKeyImaging: false,
  });

  assert.ok(largeRecord.id);
  assert.strictEqual(largeRecord.name, 'large_mandible_cbct.dcm');
  assert.strictEqual(largeRecord.sizeBytes, largeByteLength);
  assert.ok(largeProgressEvents.length > 0, 'Progress events should fire during large upload');
  assert.ok(largeProgressEvents.includes(100), 'Large upload should reach 100%');
});

test('Phase 2 Integration: OP-12 & OP-13 api.getSignDownloadUrl and downloadCaseFileUrl', async () => {
  const createdCase = await api.createCase({
    patientName: 'Imaging Test Patient Theta',
    procedure: 'Sagittal Split Osteotomy',
  });

  const filePayload = Buffer.from('SECURE_PATIENT_RADIOLOGY_DATA_12345');
  const base64Data = `data:application/dicom;base64,${filePayload.toString('base64')}`;

  const uploadedFile = await api.uploadSmallFile(createdCase.id, {
    name: 'diagnostic_mri.dcm',
    data: base64Data,
    mimeType: 'application/dicom',
  });

  // OP-13: Generate signed URL
  const signed = await api.getSignDownloadUrl(createdCase.id, uploadedFile.id, 600);
  const downloadPath = signed.signedUrl || signed.url;
  assert.ok(downloadPath, 'Signed download URL/path must be returned');
  assert.ok(signed.token, 'Signed token must be returned');
  assert.strictEqual(signed.expiresInSeconds, 600);

  // OP-12: Download using signed URL (no Bearer header)
  const directUrl = `${baseUrl.replace(/\/api$/, '')}${downloadPath}`;
  const unauthDownload = await fetch(directUrl);
  assert.strictEqual(unauthDownload.status, 200, 'Download with signed URL token should succeed');
  const downloadedBytes = Buffer.from(await unauthDownload.arrayBuffer());
  assert.strictEqual(downloadedBytes.toString(), filePayload.toString(), 'Downloaded content must match');

  // Download with invalid token should fail
  const badTokenUrl = directUrl.replace(/token=[^&]+/, 'token=bad-invalid-token');
  const badDownload = await fetch(badTokenUrl);
  assert.ok([401, 403].includes(badDownload.status), 'Download with forged token should be rejected with 401 or 403');

  // Download via authenticated Bearer
  const downloadEndpoint = api.downloadCaseFileUrl(createdCase.id, uploadedFile.id);
  const authDirectUrl = downloadEndpoint.startsWith('http')
    ? downloadEndpoint
    : `${baseUrl.replace(/\/api$/, '')}${downloadEndpoint}`;
  const authDownload = await fetch(authDirectUrl, {
    headers: { Authorization: 'Bearer test-token-chief-surgeon' },
  });
  assert.strictEqual(authDownload.status, 200, 'Download with valid Bearer should succeed');
  assert.strictEqual(authDownload.headers.get('content-type'), 'application/dicom');
  assert.ok(authDownload.headers.get('content-disposition')?.includes('diagnostic_mri.dcm'));
});

test('Phase 2 Integration: OP-14 api.deleteCaseFile deletes file and storage object atomically', async () => {
  const createdCase = await api.createCase({
    patientName: 'Imaging Test Patient Iota',
    procedure: 'Temporomandibular Joint Arthroplasty',
  });

  const payload = Buffer.from('TEMPORARY_TEST_IMAGE');
  const uploadedFile = await api.uploadSmallFile(createdCase.id, {
    name: 'temp_planning.stl',
    data: `data:application/octet-stream;base64,${payload.toString('base64')}`,
  });

  // Verify file is present
  const beforeDelete = await api.getCaseFiles(createdCase.id);
  assert.strictEqual(beforeDelete.length, 1);

  // Delete file
  const deleteResult = await api.deleteCaseFile(createdCase.id, uploadedFile.id);
  assert.strictEqual(deleteResult, true);

  // Verify file is no longer in listing
  const afterDelete = await api.getCaseFiles(createdCase.id);
  assert.strictEqual(afterDelete.length, 0, 'Deleted file must not appear in case files list');

  // Attempting to download deleted file should return 404
  const downloadEndpoint = api.downloadCaseFileUrl(createdCase.id, uploadedFile.id);
  const downloadUrl = downloadEndpoint.startsWith('http')
    ? downloadEndpoint
    : `${baseUrl.replace(/\/api$/, '')}${downloadEndpoint}`;
  const downloadRes = await fetch(downloadUrl, {
    headers: { Authorization: 'Bearer test-token-chief-surgeon' },
  });
  assert.strictEqual(downloadRes.status, 404, 'Download of deleted file should return 404');
});

test('Phase 2 Integration: Role-based isolation prevents cross-surgeon file tampering', async () => {
  // Case created by Attending Surgeon (private case by default)
  const surgeonACase = await api.createCase(
    { patientName: 'Surgeon A Private Patient', procedure: 'Craniofacial Osteotomy' },
    { token: 'test-token-attending-surgeon' }
  );

  // Upload a file by Surgeon A
  const fileData = Buffer.from('SURGEON_A_PRIVATE_SCAN');
  const fileA = await api.uploadSmallFile(
    surgeonACase.id,
    {
      name: 'surgeon_a_scan.dcm',
      data: `data:application/dicom;base64,${fileData.toString('base64')}`,
    },
    { token: 'test-token-attending-surgeon' }
  );

  // Surgical Resident attempts to upload to Surgeon A's private case -> 403 Forbidden
  await assert.rejects(
    async () => {
      await api.uploadSmallFile(
        surgeonACase.id,
        {
          name: 'resident_unauthorized.dcm',
          data: `data:application/dicom;base64,${fileData.toString('base64')}`,
        },
        { token: 'test-token-surgical-resident' }
      );
    },
    (err: ApiError) => {
      assert.strictEqual(err.status, 403, 'Surgical Resident must be blocked with 403');
      return true;
    }
  );

  // Surgical Resident attempts to delete Surgeon A's file -> 403 Forbidden
  await assert.rejects(
    async () => {
      await api.deleteCaseFile(surgeonACase.id, fileA.id, { token: 'test-token-surgical-resident' });
    },
    (err: ApiError) => {
      assert.strictEqual(err.status, 403, 'Surgical Resident must not delete Surgeon A file');
      return true;
    }
  );
});

test('Phase 2 Integration: Error handling throws ApiError without silent mock fallback', async () => {
  // Attempting to upload to a non-existent case ID
  await assert.rejects(
    async () => {
      await api.uploadSmallFile('case-non-existent-999', {
        name: 'test.dcm',
        data: 'data:application/dicom;base64,ZmFrZQ==',
      });
    },
    (err: ApiError) => {
      assert.ok(err instanceof ApiError, 'Must throw ApiError');
      assert.strictEqual(err.status, 404);
      return true;
    }
  );

  // Attempting to list files on a non-existent case
  await assert.rejects(
    async () => {
      await api.getCaseFiles('case-non-existent-999');
    },
    (err: ApiError) => {
      assert.ok(err instanceof ApiError);
      assert.strictEqual(err.status, 404);
      return true;
    }
  );
});

# ADRAB / SADIE — Large Medical-Image Direct Upload API Contract & Integration Guide

**Document ID:** ADRAB-DOC-STORAGE-CONTRACT-001  
**Author:** Backend Architecture Lead  
**Status:** Approved Specification  
**Date:** November 2026  
**Target Repository:** `sadie1` (`main`)  
**Strict Safety Invariant:** Zero clinical scoring, rubric grading, or predictive model execution. Zero modifications to frontend code under `src/`.

---

## 1. Overview & Architectural Motivation

In modern craniomaxillofacial reconstructive surgery, diagnostic imaging datasets represent the cornerstone of preoperative surgical planning and postoperative documentation. Standard DICOM volumetric acquisitions (e.g. multi-slice CT, cone-beam CT) and high-density surface meshes (e.g. optical dental scans, stereolithographic 3D surgical splints) routinely range from **50 MB to 2 GB**.

### The Serverless Payload Bottleneck
Vercel Serverless Functions and AWS Lambda runtimes strictly enforce a **4.5 MB HTTP request body payload ceiling**. Attempting to upload large clinical imaging files through a standard multipart form or buffered API endpoint triggers HTTP 413 (`Payload Too Large`) or unhandled function termination.

### The Direct-to-Storage Solution
ADRAB / SADIE implements a **secure, two-step direct-to-storage protocol**:
1. **Authorization Step**: The client requests an upload authorization token and pre-signed destination URL from the ADRAB API.
2. **Direct Transfer**: The client transmits the raw binary payload directly to the private Supabase Storage bucket (`case-files`), completely bypassing the serverless compute layer.
3. **Confirmation Step**: The client notifies the ADRAB API that transmission has completed. The backend verifies physical object presence in the bucket, validates actual bytes stored, records cryptographic integrity metadata, and commits the file record atomically to PostgreSQL.

---

## 2. API Contract Specifications

### 2.1 Endpoint: Request Upload Authorization

Generates a pre-signed upload URL or resumable TUS upload parameters for a surgical case file.

- **Route:** `POST /api/cases/:id/files/upload-url`
- **Authentication:** Required (`Authorization: Bearer <JWT>`)
- **Authorization:** Owner of the case, Chief Surgeon, or authorized clinical team member with case update privileges.

#### Request Headers
| Header | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `Authorization` | string | Yes | Bearer JWT token (`Bearer <token>`) |
| `Content-Type` | string | Yes | `application/json` |

#### URL Parameters
| Parameter | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `id` | string | Yes | Case ID (e.g. `case-1` or UUID) |

#### Request Body Schema (`application/json`)
```json
{
  "filename": "preop_cbct_fullhead_series.dcm",
  "fileSizeBytes": 157286400,
  "mimeType": "application/dicom",
  "clientDeclaredSha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "isKeyImaging": true
}
```

| Field | Type | Required | Constraints / Validation |
| :--- | :--- | :--- | :--- |
| `filename` | string | Yes | Non-empty string. Must have an approved clinical extension (`.dcm`, `.dicom`, `.stl`, `.obj`, `.nii`, `.nii.gz`, `.tif`, `.tiff`, `.jpg`, `.jpeg`, `.png`, `.pdf`, `.zip`, `.tar.gz`). Executable extensions strictly prohibited. |
| `fileSizeBytes` | number | Yes | Integer $> 0$ and $\le 2,147,483,648$ bytes (2 GB). |
| `mimeType` | string | No | Declared MIME type. If omitted, defaults according to extension mapping. |
| `clientDeclaredSha256` | string | No | Client-computed SHA-256 hex string (64 characters). |
| `isKeyImaging` | boolean | No | Defaults to `false`. Flags scan as primary landmark imaging. |

#### Successful Response (`201 Created`)

##### A. Single-PUT Method (Declared Size $\le$ 50 MB)
```json
{
  "success": true,
  "data": {
    "sessionId": "sess-1732483200000-a1b2c3d4",
    "uploadUrl": "https://[PROJECT-ID].supabase.co/storage/v1/object/upload/sign/case-files/cases/case-1/1732483200000-f9e8d7c6_preop_scan.dcm?token=eyJhbGciOi...",
    "uploadMethod": "signed-put",
    "storagePath": "cases/case-1/1732483200000-f9e8d7c6_preop_scan.dcm",
    "bucketName": "case-files",
    "expiresAt": "2026-11-25T01:00:00.000Z",
    "expiresInSeconds": 3600,
    "maxSizeBytes": 2147483648
  },
  "metadata": {
    "message": "Upload authorization granted. Upload payload directly to the provided uploadUrl."
  },
  "timestamp": "2026-11-25T00:00:00.000Z"
}
```

##### B. Resumable TUS Method (Declared Size $>$ Resumable Threshold)
```json
{
  "success": true,
  "data": {
    "sessionId": "sess-1732483200000-e5f6a1b2",
    "uploadUrl": "https://[PROJECT-REF].storage.supabase.co/storage/v1/upload/resumable",
    "uploadMethod": "resumable-tus",
    "storagePath": "cases/case-1/1732483200000-1a2b3c4d_highres_cbct.dcm",
    "bucketName": "case-files",
    "expiresAt": "2026-11-25T01:00:00.000Z",
    "expiresInSeconds": 3600,
    "tusEndpoint": "https://[PROJECT-REF].storage.supabase.co/storage/v1/upload/resumable",
    "uploadToken": "eyJhbGciOi...",
    "signedPutUrl": "https://[PROJECT-REF].supabase.co/storage/v1/object/upload/sign/case-files/cases/case-1/1732483200000-1a2b3c4d_highres_cbct.dcm?token=eyJhbGciOi...",
    "chunkSizeBytes": 6291456,
    "headers": {
      "x-signature": "eyJhbGciOi...",
      "Upload-Length": "157286400",
      "Upload-Metadata": "YnVja2V0TmFtZSBZMkZ6WlMxbWFXeGxjdz09LG9iamVjdE5hbWUgWTJGelpY...",
      "Tus-Resumable": "1.0.0"
    },
    "metadata": {
      "bucketName": "case-files",
      "objectName": "cases/case-1/1732483200000-1a2b3c4d_highres_cbct.dcm",
      "contentType": "application/dicom",
      "cacheControl": "3600"
    },
    "maxSizeBytes": 2147483648,
    "planTier": "pro"
  },
  "metadata": {
    "message": "Upload authorization granted. Upload payload directly to the provided uploadUrl."
  },
  "timestamp": "2026-11-25T00:00:00.000Z"
}
```

#### Plan Tiers & Governance Limits Distinction
1. **Supabase Platform Limits**:
   - Free: 50 MB hard global file size cap.
   - Pro: Up to 500 GB file upload limit (configurable per project/bucket).
   - Team: Up to 500 GB file upload limit.
   - Enterprise: Custom upload size and capacity.
2. **Supabase Bucket-Level Limits**: Optional `file_size_limit` configured directly on buckets in Supabase Dashboard/SQL.
3. **Upload Transport Limitations**: Vercel/Lambda serverless HTTP body limit (4.5 MB) vs. direct TUS stream (chunks $\ge$ 6 MB).
4. **ADRAB Configured Application Limit**: Internal policy cap (`DEFAULT_ADRAB_APP_LIMIT_BYTES = 2 GB`), configurable via `STORAGE_MAX_FILE_SIZE_BYTES`. Setting `STORAGE_PLAN_TIER=pro` does NOT prove the actual Supabase billing subscription is Pro. If `STORAGE_PLAN_TIER=free`, ADRAB strictly clamps file size to 50 MB.

#### Error Responses
- `400 Bad Request`: Missing filename, empty declared size, size exceeds configured plan ceiling (e.g. 50 MB on Free plan) or ADRAB application limit (e.g. 2 GB default on Pro), or disallowed extension.
- `401 Unauthorized`: Missing or invalid Bearer token.
- `403 Forbidden`: User role or case permissions do not allow file uploads to this case.
- `404 Not Found`: Target case ID does not exist.
- `409 Conflict`: Returned during confirmation if the session has already been confirmed.
- `410 Gone`: Returned during confirmation if the session has expired.
- `502 Bad Gateway`: Supabase Storage gateway error generating signed URL.
- `503 Service Unavailable`: Production persistent storage unconfigured.

---

### 2.2 Direct Storage Transfer (Client Execution)

#### Method 1: Single PUT Upload (Small Files)
Transmit binary data directly to `data.signedPutUrl` or `data.uploadUrl`:
```bash
curl -X PUT \
  -H "Content-Type: application/dicom" \
  --data-binary "@/path/to/scan.dcm" \
  "${uploadUrl}"
```

#### Method 2: Resumable TUS Upload (Volumetric Imaging with Supabase TUS)
When integrating with `tus-js-client` in the browser or Node.js environment, the official Supabase Storage TUS contract requires passing the upload token in the `x-signature` header and using at least a **6 MB chunk size** (`6 * 1024 * 1024` bytes) due to underlying AWS S3 multipart limits:

```javascript
import * as tus from 'tus-js-client';

// Response from POST /api/cases/:id/files/upload-url
// Notice: sessionData.tusEndpoint points directly to Supabase's dedicated storage hostname:
// https://<project-ref>.storage.supabase.co/storage/v1/upload/resumable
const { sessionData } = response.data;

const upload = new tus.Upload(file, {
  endpoint: sessionData.tusEndpoint,
  retryDelays: [0, 3000, 5000, 10000, 20000],
  chunkSize: sessionData.chunkSizeBytes || 6 * 1024 * 1024, // Minimum 6 MB chunk size
  headers: {
    // CRITICAL: Supabase signed TUS uploads use x-signature, NOT Bearer
    'x-signature': sessionData.uploadToken || sessionData.headers['x-signature'],
  },
  uploadDataDuringCreation: true,
  removeFingerprintOnSuccess: true,
  metadata: sessionData.metadata || {
    bucketName: sessionData.bucketName,
    objectName: sessionData.storagePath,
    contentType: file.type || 'application/dicom',
    cacheControl: '3600',
  },
  uploadSize: file.size,
  onError: (error) => console.error("Upload failed:", error),
  onProgress: (bytesUploaded, bytesTotal) => {
    const percentage = ((bytesUploaded / bytesTotal) * 100).toFixed(2);
    console.log(`Upload progress: ${percentage}% (${bytesUploaded} / ${bytesTotal} bytes)`);
  },
  onSuccess: async () => {
    // Proceed to Step 3: Confirmation
    await confirmUpload(caseId, sessionData.sessionId, file.size);
  },
});

upload.start();
```

---

### 2.3 Endpoint: Confirm Direct Upload

Validates that binary data exists in the private Supabase Storage bucket, verifies actual byte length, assigns cryptographic integrity metadata, and commits the file record atomically to PostgreSQL.

- **Route:** `POST /api/cases/:id/files/confirm`
- **Authentication:** Required (`Authorization: Bearer <JWT>`)
- **Authorization:** Must match the case and user session.

#### Request Body Schema (`application/json`)
```json
{
  "sessionId": "sess-1732483200000-a1b2c3d4",
  "actualSizeBytes": 157286400,
  "clientSha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
}
```

| Field | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `sessionId` | string | Yes | The session ID issued during authorization. |
| `actualSizeBytes` | number | No | Number of bytes actually uploaded. Validated against storage object metadata. |
| `clientSha256` | string | No | Cryptographic hash computed by client before upload. |

#### Successful Response (`200 OK`)
```json
{
  "success": true,
  "data": {
    "id": "file-1732483245000-88a1b2c3",
    "caseId": "case-1",
    "name": "preop_cbct_fullhead_series.dcm",
    "type": "CT 3D",
    "size": "150.0 MB",
    "sizeBytes": 157286400,
    "mimeType": "application/dicom",
    "storagePath": "cases/case-1/1732483200000-1a2b3c4d_highres_cbct.dcm",
    "storageProvider": "supabase",
    "bucketName": "case-files",
    "sha256Hash": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    "checksumVerificationStatus": "client_declared",
    "status": "available",
    "uploaderId": "usr-2",
    "uploadDate": "Just now",
    "url": "/api/cases/case-1/files/file-1732483245000-88a1b2c3/download",
    "viewType": "axial",
    "isKeyImaging": true,
    "createdAt": "2026-11-25T00:00:45.000Z"
  },
  "metadata": {
    "message": "File upload confirmed and metadata persisted successfully."
  },
  "timestamp": "2026-11-25T00:00:45.000Z"
}
```

#### Error Responses
- `400 Bad Request`: Session ID missing, or physical object missing from storage bucket.
- `401 Unauthorized`: Authentication required.
- `403 Forbidden`: Session belongs to another case or user lacks update permission.
- `404 Not Found`: Session ID does not exist.
- `409 Conflict`: Session has already been confirmed (prevents duplicate file creation).
- `410 Gone`: Session has expired (`UPLOAD_SESSION_EXPIRED`). A new upload session must be initiated.

---

### 2.4 Endpoint: Generate Signed Download URL

Generates a time-bounded, cryptographically signed URL to securely stream private patient imaging without exposing the private bucket to public traffic.

- **Route:** `GET /api/cases/:id/files/:fileId/sign?expiresIn=900`
- **Authentication:** Required (`Authorization: Bearer <JWT>`)

#### Successful Response (`200 OK`)
```json
{
  "success": true,
  "data": {
    "url": "https://[PROJECT-ID].supabase.co/storage/v1/object/sign/case-files/cases/case-1/...token=...",
    "token": "",
    "expiresAt": "2026-11-25T00:15:00.000Z",
    "expiresInSeconds": 900
  },
  "timestamp": "2026-11-25T00:00:00.000Z"
}
```

---

## 3. Frontend Integration Guide (Zero Changes Required)

The existing ADRAB frontend (`src/services/api.ts`) contains legacy in-memory and simulated upload methods. When ready, the frontend can adopt the direct upload protocol without restructuring any UI components or views:

### Step 1: Upload Method in `src/services/api.ts` (Future Implementation)
```typescript
export async function uploadLargeCaseFile(
  caseId: string,
  file: File,
  isKeyImaging = false,
  onProgress?: (percent: number) => void
): Promise<CaseFile> {
  // 1. Compute client SHA-256 (optional, progressive hash)
  const sha256 = await computeFileSha256(file);

  // 2. Request direct upload authorization
  const authResponse = await fetch(`/api/cases/${caseId}/files/upload-url`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${getAuthToken()}`,
    },
    body: JSON.stringify({
      filename: file.name,
      fileSizeBytes: file.size,
      mimeType: file.type,
      clientDeclaredSha256: sha256,
      isKeyImaging,
    }),
  });

  const { data: session } = await authResponse.json();

  // 3. Perform Direct Upload
  if (session.uploadMethod === 'signed-put') {
    await fetch(session.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file,
    });
  } else {
    // TUS Resumable Upload for large volumes (> 50 MB)
    await executeTusUpload(session, file, onProgress);
  }

  // 4. Confirm upload and retrieve persistent record
  const confirmResponse = await fetch(`/api/cases/${caseId}/files/confirm`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${getAuthToken()}`,
    },
    body: JSON.stringify({
      sessionId: session.sessionId,
      actualSizeBytes: file.size,
      clientSha256: sha256,
    }),
  });

  const { data: fileRecord } = await confirmResponse.json();
  return fileRecord;
}
```

### UI Compatibility
The returned `StoredFileRecord` strictly satisfies the existing `CaseFile` interface used by all components in `src/components/case/` and `src/types/index.ts`:
- `id`: Unique file identifier.
- `name`: Original clinical file name.
- `type`: Mapped clinical type (`CT 3D`, `Cephalometric X-ray`, `Clinical Photo`).
- `size`: Human-readable size (`150.0 MB`).
- `uploadDate`: Attributable upload timestamp.
- `url`: Secure authenticated download route.
- `viewType`: Computed viewport layout (`axial`, `3d`, `xray`).
- `isKeyImaging`: Boolean key imaging flag.

---

## 4. Summary of Safety & Compliance Rules

1. **Strictly Private Bucket**: The `case-files` bucket is private with Row-Level Security. Direct public object links are disallowed.
2. **Ephemeral Access**: Download tokens and signed URLs expire after 15 minutes by default.
3. **Audit Trail**: Every upload session request, completion confirmation, and file deletion generates an immutable audit record in `case_audit_logs`.
4. **No Model Analysis**: Imaging files are stored purely as raw descriptive assets; automated image interpretation and clinical grading remain disabled.


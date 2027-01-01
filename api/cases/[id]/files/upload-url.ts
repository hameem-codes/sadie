/**
 * ADRAB / SADIE Backend — Direct Storage Large File Upload Authorization
 *
 * Route: POST /api/cases/:id/files/upload-url
 *
 * Issues a server-controlled signed upload URL or resumable TUS upload parameters
 * directly targeting the private Supabase Storage bucket (`case-files`).
 * Bypasses Vercel Serverless Function body size limits (4.5 MB) for datasets up to 2 GB.
 *
 * Invariant: Does NOT calculate rubric scores, grades, or predictions.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse } from '../../../../backend/middleware/error-handler.js';
import { requireAuth } from '../../../../backend/middleware/auth.js';
import { getStorageService } from '../../../../backend/services/storage-service.js';
import { BadRequestError } from '../../../../backend/types/api.js';

export default withApiHandler(
  requireAuth(async (req: VercelRequest, res: VercelResponse, user) => {
    const caseId = (req.query.id as string) || (req.query.caseId as string);
    if (!caseId) {
      throw new BadRequestError('Case ID parameter is required.');
    }

    const body = req.body || {};
    const filename = body.filename || body.name;
    const fileSizeBytes = typeof body.fileSizeBytes === 'number'
      ? body.fileSizeBytes
      : (typeof body.sizeBytes === 'number' ? body.sizeBytes : Number(body.declaredSizeBytes));

    if (!filename || typeof filename !== 'string') {
      throw new BadRequestError('Missing required field: "filename".');
    }

    if (isNaN(fileSizeBytes) || fileSizeBytes <= 0) {
      throw new BadRequestError('Missing or invalid required field: "fileSizeBytes" (must be a positive number).');
    }

    const storageService = getStorageService();
    const session = await storageService.createUploadSession(
      caseId,
      {
        filename: filename.trim(),
        declaredSizeBytes: fileSizeBytes,
        mimeType: body.mimeType,
        clientDeclaredSha256: body.clientDeclaredSha256 || body.sha256,
        isKeyImaging: Boolean(body.isKeyImaging),
      },
      user
    );

    return res.status(201).json(
      createSuccessResponse(session, {
        message: 'Upload authorization granted. Upload payload directly to the provided uploadUrl.',
      })
    );
  }),
  ['POST']
);


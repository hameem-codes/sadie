/**
 * ADRAB / SADIE Backend — Direct Storage Large File Confirmation Handler
 *
 * Route: POST /api/cases/:id/files/confirm
 *
 * Confirms that a direct-to-storage upload completed, verifies object existence in the
 * private Supabase Storage bucket, enforces integrity status transparency, and commits
 * file metadata, case timestamp updates, and audit logging atomically.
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
    const sessionId = body.sessionId;

    if (!sessionId || typeof sessionId !== 'string') {
      throw new BadRequestError('Missing required field: "sessionId".');
    }

    const actualSizeBytes = typeof body.actualSizeBytes === 'number'
      ? body.actualSizeBytes
      : (typeof body.sizeBytes === 'number' ? body.sizeBytes : undefined);

    const clientSha256 = typeof body.clientSha256 === 'string'
      ? body.clientSha256
      : (typeof body.sha256 === 'string' ? body.sha256 : undefined);

    const storageService = getStorageService();
    const confirmedRecord = await storageService.confirmUploadSession(
      caseId,
      {
        sessionId: sessionId.trim(),
        actualSizeBytes,
        clientSha256: clientSha256?.trim(),
      },
      user
    );

    return res.status(200).json(
      createSuccessResponse(confirmedRecord, {
        message: 'File upload confirmed and metadata persisted successfully.',
      })
    );
  }),
  ['POST']
);


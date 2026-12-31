/**
 * ADRAB / SADIE Backend — Signed Download URL Generator
 *
 * Route: POST /api/cases/:id/files/:fileId/sign
 *
 * Generates a secure, cryptographically signed, short-lived download URL.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse } from '../../../../../backend/middleware/error-handler.js';
import { requireAuth } from '../../../../../backend/middleware/auth.js';
import { getStorageService } from '../../../../../backend/services/storage-service.js';

export default withApiHandler(
  requireAuth(async (req: VercelRequest, res: VercelResponse, user) => {
    const caseId = (req.query.id as string) || (req.query.caseId as string);
    const fileId = req.query.fileId as string;
    const expiresInSeconds = req.body?.expiresInSeconds || 900; // 15 minutes default
    const storageService = getStorageService();

    const signedResult = await storageService.generateSignedDownloadUrl(
      caseId,
      fileId,
      user,
      expiresInSeconds
    );

    return res.status(200).json(createSuccessResponse(signedResult));
  }),
  ['POST']
);


/**
 * ADRAB / SADIE Backend — Private File Download Endpoint
 *
 * Route: GET /api/cases/:id/files/:fileId/download
 *
 * Supports downloading patient case files via:
 * 1. Authenticated session (Bearer token header)
 * 2. Valid short-lived signed URL token (?token=...)
 *
 * Strictly blocks unauthorized and public access.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler } from '../../../../../backend/middleware/error-handler.js';
import { authenticateRequest, extractBearerToken } from '../../../../../backend/middleware/auth.js';
import { getStorageService } from '../../../../../backend/services/storage-service.js';
import { AuthUser } from '../../../../../backend/types/api.js';

export default withApiHandler(
  async (req: VercelRequest, res: VercelResponse) => {
    const caseId = (req.query.id as string) || (req.query.caseId as string);
    const fileId = req.query.fileId as string;
    const signedToken = (req.query.token as string) || null;
    const storageService = getStorageService();

    let user: AuthUser | null = null;
    const hasBearer = extractBearerToken(req);

    if (hasBearer) {
      try {
        user = await authenticateRequest(req);
      } catch {
        // Fall back to token check if bearer is invalid or absent
      }
    }

    const { buffer, metadata } = await storageService.getFileBuffer(
      caseId,
      fileId,
      user,
      signedToken
    );

    // Private patient data headers: never cache publicly or index
    res.setHeader('Content-Type', metadata.mimeType || 'application/octet-stream');
    res.setHeader('Content-Length', buffer.length.toString());
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(metadata.name)}"`);
    res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('ETag', `"${metadata.sha256Hash}"`);

    res.status(200).send(buffer);
  },
  ['GET']
);


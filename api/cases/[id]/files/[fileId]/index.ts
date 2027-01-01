/**
 * ADRAB / SADIE Backend — Single Case File Metadata & Deletion Handler
 *
 * Route: GET /api/cases/:id/files/:fileId
 *        DELETE /api/cases/:id/files/:fileId
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse } from '../../../../../backend/middleware/error-handler.js';
import { requireAuth } from '../../../../../backend/middleware/auth.js';
import { getStorageService } from '../../../../../backend/services/storage-service.js';

export default withApiHandler(
  requireAuth(async (req: VercelRequest, res: VercelResponse, user) => {
    const caseId = (req.query.id as string) || (req.query.caseId as string);
    const fileId = req.query.fileId as string;
    const storageService = getStorageService();

    if (req.method === 'GET') {
      const metadata = await storageService.getFileMetadata(caseId, fileId, user);
      return res.status(200).json(createSuccessResponse(metadata));
    }

    if (req.method === 'DELETE') {
      const success = await storageService.deleteFile(caseId, fileId, user);
      return res.status(200).json(createSuccessResponse({ success, fileId }));
    }
  }),
  ['GET', 'DELETE']
);


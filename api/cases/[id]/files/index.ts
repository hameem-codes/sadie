/**
 * ADRAB / SADIE Backend — Case Files Management Root Handler
 *
 * Route: GET /api/cases/:id/files (list case files)
 *        POST /api/cases/:id/files (upload case file)
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse } from '../../../../backend/middleware/error-handler.js';
import { requireAuth } from '../../../../backend/middleware/auth.js';
import { getStorageService } from '../../../../backend/services/storage-service.js';
import { getCasesService } from '../../../../backend/services/cases-service.js';
import { BadRequestError } from '../../../../backend/types/api.js';

export default withApiHandler(
  requireAuth(async (req: VercelRequest, res: VercelResponse, user) => {
    const caseId = (req.query.id as string) || (req.query.caseId as string);
    const storageService = getStorageService();
    const casesService = getCasesService();

    if (req.method === 'GET') {
      const caseItem = await casesService.getCaseById(caseId, user);
      const files = caseItem.files || [];
      return res.status(200).json(createSuccessResponse(files, { count: files.length }));
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      let fileBuffer: Buffer;
      let filename = body.name || (req.headers['x-file-name'] as string);
      const mimeType = body.mimeType || (req.headers['content-type'] as string);
      const isKeyImaging = Boolean(body.isKeyImaging);

      if (body.data) {
        if (typeof body.data === 'string') {
          // Base64 encoded string (with or without data URI prefix)
          const base64Data = body.data.replace(/^data:([A-Za-z-+/]+);base64,/, '');
          fileBuffer = Buffer.from(base64Data, 'base64');
        } else if (Buffer.isBuffer(body.data)) {
          fileBuffer = body.data;
        } else {
          throw new BadRequestError('Invalid "data" field format. Expected base64 string or binary buffer.');
        }
      } else if (Buffer.isBuffer(req.body)) {
        fileBuffer = req.body;
      } else {
        throw new BadRequestError('Missing file payload. Provide "data" (base64 string) or raw binary body.');
      }

      if (!filename) {
        filename = `upload_${Date.now()}.dcm`;
      }

      const record = await storageService.uploadFile(
        caseId,
        {
          name: filename,
          buffer: fileBuffer,
          mimeType,
          isKeyImaging,
        },
        user
      );

      return res.status(201).json(createSuccessResponse(record));
    }
  }),
  ['GET', 'POST']
);


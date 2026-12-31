/**
 * ADRAB / SADIE Backend — Duplicate Case API Handler
 *
 * Route: POST /api/cases/:id/duplicate
 *
 * Preserves frontend contract from src/services/api.ts:
 * - duplicateCase(id: string)
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse } from '../../../backend/middleware/error-handler.js';
import { requireAuth } from '../../../backend/middleware/auth.js';
import { getCasesService } from '../../../backend/services/cases-service.js';

export default withApiHandler(
  requireAuth(async (req: VercelRequest, res: VercelResponse, user) => {
    const casesService = getCasesService();
    const id = (req.query.id as string) || (req.query.caseId as string);

    const duplicated = await casesService.duplicateCase(id, user);
    return res.status(201).json(createSuccessResponse(duplicated));
  }),
  ['POST']
);


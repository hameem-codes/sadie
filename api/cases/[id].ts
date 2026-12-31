/**
 * ADRAB / SADIE Backend — Single Case API Handler
 *
 * Route: GET /api/cases/:id
 *        PUT /api/cases/:id
 *        PATCH /api/cases/:id
 *        DELETE /api/cases/:id
 *
 * Preserves frontend contract from src/services/api.ts:
 * - getCaseById(id: string)
 * - updateCase(id: string, data: Partial<CaseItem>)
 * - deleteCase(id: string)
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse } from '../../backend/middleware/error-handler.js';
import { requireAuth } from '../../backend/middleware/auth.js';
import { getCasesService } from '../../backend/services/cases-service.js';

export default withApiHandler(
  requireAuth(async (req: VercelRequest, res: VercelResponse, user) => {
    const casesService = getCasesService();
    const id = (req.query.id as string) || (req.query.caseId as string);

    if (req.method === 'GET') {
      const caseItem = await casesService.getCaseById(id, user);
      return res.status(200).json(createSuccessResponse(caseItem));
    }

    if (req.method === 'PUT' || req.method === 'PATCH') {
      const body = req.body || {};
      const updated = await casesService.updateCase(id, body, user);
      return res.status(200).json(createSuccessResponse(updated));
    }

    if (req.method === 'DELETE') {
      const success = await casesService.deleteCase(id, user);
      return res.status(200).json(createSuccessResponse({ success, id }));
    }
  }),
  ['GET', 'PUT', 'PATCH', 'DELETE']
);


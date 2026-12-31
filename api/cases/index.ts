/**
 * ADRAB / SADIE Backend — Cases API Root Handler
 *
 * Route: GET /api/cases
 *        POST /api/cases
 *
 * Preserves frontend contract from src/services/api.ts:
 * - getCases(filter?: { search?, tab?, status?, procedure?, currentUserId? })
 * - createCase(data: Partial<CaseItem>)
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse } from '../../backend/middleware/error-handler.js';
import { requireAuth } from '../../backend/middleware/auth.js';
import { getCasesService } from '../../backend/services/cases-service.js';
import { CaseFilter } from '../../backend/db/cases-db.js';

export default withApiHandler(
  requireAuth(async (req: VercelRequest, res: VercelResponse, user) => {
    const casesService = getCasesService();

    if (req.method === 'GET') {
      const filter: CaseFilter = {
        search: (req.query.search as string) || undefined,
        tab: (req.query.tab as 'all' | 'mine' | 'shared') || undefined,
        status: (req.query.status as string) || undefined,
        procedure: (req.query.procedure as string) || undefined,
        currentUserId: (req.query.currentUserId as string) || user.id,
      };

      const cases = await casesService.listCases(filter, user);
      return res.status(200).json(
        createSuccessResponse(cases, {
          count: cases.length,
        })
      );
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      const created = await casesService.createCase(body, user);
      return res.status(201).json(createSuccessResponse(created));
    }
  }),
  ['GET', 'POST']
);

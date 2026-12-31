/**
 * ADRAB / SADIE Backend — Rubric Criteria Handler
 *
 * Route: GET /api/rubrics/criteria
 *
 * Preserves frontend contract from src/services/api.ts:
 * - getRubricCriteria(): Promise<RubricCriterion[]>
 *
 * Safety Invariant:
 * Criteria are returned for human clinical audit and consensus review only.
 * Automated evaluation scoring remains disabled.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse } from '../../backend/middleware/error-handler.js';
import { requireAuth } from '../../backend/middleware/auth.js';
import { getKnowledgeRubricService } from '../../backend/services/knowledge-rubric-service.js';

export default withApiHandler(
  requireAuth(async (_req: VercelRequest, res: VercelResponse, _user) => {
    const service = getKnowledgeRubricService();
    const criteria = await service.listRubricCriteria();
    return res.status(200).json(
      createSuccessResponse(criteria, {
        count: criteria.length,
      })
    );
  }),
  ['GET']
);


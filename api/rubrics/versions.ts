/**
 * ADRAB / SADIE Backend — Rubric Versions Handler
 *
 * Route: GET /api/rubrics/versions
 *
 * Preserves frontend contract from src/services/api.ts:
 * - getRubricVersions(): Promise<RubricVersion[]>
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse } from '../../backend/middleware/error-handler.js';
import { requireAuth } from '../../backend/middleware/auth.js';
import { getKnowledgeRubricService } from '../../backend/services/knowledge-rubric-service.js';

export default withApiHandler(
  requireAuth(async (_req: VercelRequest, res: VercelResponse, _user) => {
    const service = getKnowledgeRubricService();
    const versions = await service.listRubricVersions();
    return res.status(200).json(
      createSuccessResponse(versions, {
        count: versions.length,
      })
    );
  }),
  ['GET']
);


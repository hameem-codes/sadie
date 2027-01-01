/**
 * ADRAB / SADIE Backend — Knowledge Documents Handler
 *
 * Route: GET /api/knowledge/documents
 *
 * Preserves frontend contract from src/services/api.ts:
 * - getKnowledgeDocs(): Promise<KnowledgeDocument[]>
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse } from '../../backend/middleware/error-handler.js';
import { requireAuth } from '../../backend/middleware/auth.js';
import { getKnowledgeRubricService } from '../../backend/services/knowledge-rubric-service.js';

export default withApiHandler(
  requireAuth(async (req: VercelRequest, res: VercelResponse, _user) => {
    const service = getKnowledgeRubricService();

    if (req.query.id) {
      const doc = await service.getKnowledgeDocById(req.query.id as string);
      return res.status(200).json(createSuccessResponse(doc));
    }

    const docs = await service.listKnowledgeDocs();
    return res.status(200).json(
      createSuccessResponse(docs, {
        count: docs.length,
      })
    );
  }),
  ['GET']
);


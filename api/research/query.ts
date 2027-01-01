/**
 * ADRAB / SADIE Backend — Research Inquiry Assistant API
 *
 * Route: POST /api/research/query
 *
 * Executes research-grounded inquiry over approved books and papers.
 * Enforces rate limiting, input validation, citation attribution,
 * and strict clinical guardrails.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse, BadRequestError } from '../../backend/middleware/error-handler.js';
import { requireAuth } from '../../backend/middleware/auth.js';
import { getResearchAiService } from '../../backend/services/research-ai-service.js';

export default withApiHandler(
  requireAuth(async (req: VercelRequest, res: VercelResponse, user) => {
    const researchService = getResearchAiService();
    const body = req.body || {};

    if (!body.query) {
      throw new BadRequestError('Field "query" is required.');
    }

    const result = await researchService.executeInquiry(
      {
        query: body.query,
        filter: body.filter,
      },
      user
    );

    return res.status(200).json(createSuccessResponse(result));
  }),
  ['POST']
);


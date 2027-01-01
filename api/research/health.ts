/**
 * ADRAB / SADIE Backend — Research AI Pipeline Health & Telemetry
 *
 * Route: GET /api/research/health
 *
 * Exposes research corpus metrics: approved sources count, full-text vs
 * abstract-only counts, chunk indexing status, and guardrail enforcement.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse } from '../../backend/middleware/error-handler.js';
import { requireAuth } from '../../backend/middleware/auth.js';
import { getResearchAiService } from '../../backend/services/research-ai-service.js';

export default withApiHandler(
  requireAuth(async (_req: VercelRequest, res: VercelResponse, _user) => {
    const researchService = getResearchAiService();
    const stats = await researchService.getCorpusStats();

    return res.status(200).json(
      createSuccessResponse({
        status: 'healthy',
        guardrails: 'enforced',
        clinicalScoringDisabled: true,
        predictiveModelingDisabled: true,
        stats,
      })
    );
  }),
  ['GET']
);


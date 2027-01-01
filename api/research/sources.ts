/**
 * ADRAB / SADIE Backend — Research Sources Catalog API
 *
 * Route: GET /api/research/sources
 *
 * Lists approved literature, books, journals, and evidence guidelines.
 * Supports filtering by accessLevel (full_text vs abstract_only) and documentType.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse } from '../../backend/middleware/error-handler.js';
import { requireAuth } from '../../backend/middleware/auth.js';
import { getResearchAiService } from '../../backend/services/research-ai-service.js';
import { AccessLevel, DocumentType } from '../../backend/types/research-ai.js';

export default withApiHandler(
  requireAuth(async (req: VercelRequest, res: VercelResponse, _user) => {
    const researchService = getResearchAiService();

    // If specific ID requested
    if (req.query.id) {
      const doc = await researchService.getSourceById(req.query.id as string);
      const chunks = await researchService.getSourceChunks(req.query.id as string);
      return res.status(200).json(
        createSuccessResponse({
          ...doc,
          chunks,
        })
      );
    }

    const accessLevel = (req.query.accessLevel as AccessLevel) || undefined;
    const documentType = (req.query.documentType as DocumentType) || undefined;

    const sources = await researchService.listApprovedSources({
      accessLevel,
      documentType,
    });

    return res.status(200).json(
      createSuccessResponse(sources, {
        count: sources.length,
      })
    );
  }),
  ['GET']
);


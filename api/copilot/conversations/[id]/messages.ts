/**
 * ADRAB / SADIE Backend — Copilot Messages Handler
 *
 * Route: GET /api/copilot/conversations/:id/messages
 *        POST /api/copilot/conversations/:id/messages
 *
 * Preserves frontend contract from src/services/api.ts:
 * - sendMessage(convoId: string, text: string): Promise<CopilotMessage>
 *
 * Safety Invariant:
 * Strictly blocks generating fabricated rubric scores, synthetic confidence intervals,
 * and unvalidated relapse projections.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse, BadRequestError } from '../../../../backend/middleware/error-handler.js';
import { requireAuth } from '../../../../backend/middleware/auth.js';
import { getCopilotService } from '../../../../backend/services/copilot-service.js';

export default withApiHandler(
  requireAuth(async (req: VercelRequest, res: VercelResponse, user) => {
    const id = req.query.id as string;
    if (!id) {
      throw new BadRequestError('Conversation ID is required.');
    }

    const copilotService = getCopilotService();

    if (req.method === 'GET') {
      const convo = await copilotService.getConversationById(id, user);
      return res.status(200).json(
        createSuccessResponse(convo.messages, {
          count: convo.messages.length,
        })
      );
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      const text = body.text || body.content || '';
      const explicitCaseId = typeof body.caseId === 'string' && body.caseId.trim() ? body.caseId.trim() : undefined;
      if (!text) {
        throw new BadRequestError('Message text is required.');
      }

      const responseMessage = await copilotService.processMessage(id, text, user, explicitCaseId);
      return res.status(201).json(createSuccessResponse(responseMessage));
    }
  }),
  ['GET', 'POST']
);


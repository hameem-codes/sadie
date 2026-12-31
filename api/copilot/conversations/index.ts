/**
 * ADRAB / SADIE Backend — Copilot Conversations Root Handler
 *
 * Route: GET /api/copilot/conversations
 *        POST /api/copilot/conversations
 *
 * Preserves frontend contract from src/services/api.ts:
 * - getConversations(): Promise<CopilotConversation[]>
 * - createConversation(title: string, caseId?: string): Promise<CopilotConversation>
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse } from '../../../backend/middleware/error-handler.js';
import { requireAuth } from '../../../backend/middleware/auth.js';
import { getCopilotService } from '../../../backend/services/copilot-service.js';

export default withApiHandler(
  requireAuth(async (req: VercelRequest, res: VercelResponse, user) => {
    const copilotService = getCopilotService();

    if (req.method === 'GET') {
      const convos = await copilotService.listConversations(user);
      return res.status(200).json(
        createSuccessResponse(convos, {
          count: convos.length,
        })
      );
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      const title = body.title || 'New Clinical Review';
      const caseId = body.caseId || undefined;
      const created = await copilotService.createConversation(title, caseId, user);
      return res.status(201).json(createSuccessResponse(created));
    }
  }),
  ['GET', 'POST']
);


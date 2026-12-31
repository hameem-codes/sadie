/**
 * ADRAB / SADIE Backend — Copilot Conversation Instance Handler
 *
 * Route: GET /api/copilot/conversations/:id
 *        PATCH /api/copilot/conversations/:id
 *        DELETE /api/copilot/conversations/:id
 *
 * Preserves frontend contract from src/services/api.ts:
 * - renameConversation(id: string, title: string): Promise<boolean>
 * - deleteConversation(id: string): Promise<boolean>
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
      return res.status(200).json(createSuccessResponse(convo));
    }

    if (req.method === 'PATCH') {
      const body = req.body || {};
      const title = body.title;
      await copilotService.renameConversation(id, title, user);
      return res.status(200).json(createSuccessResponse(true, { message: 'Conversation renamed' }));
    }

    if (req.method === 'DELETE') {
      await copilotService.deleteConversation(id, user);
      return res.status(200).json(createSuccessResponse(true, { message: 'Conversation deleted' }));
    }
  }),
  ['GET', 'PATCH', 'DELETE']
);


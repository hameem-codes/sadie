/**
 * ADRAB / SADIE Backend — User Item Handler
 *
 * Route: GET /api/users/:id
 *        PUT /api/users/:id
 *        PATCH /api/users/:id
 *
 * Preserves frontend contract from src/services/api.ts:
 * - updateUser(id: string, data: Partial<UserItem>): Promise<UserItem>
 * - deactivateUser(id: string): Promise<UserItem>
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse, BadRequestError } from '../../backend/middleware/error-handler.js';
import { requireAuth } from '../../backend/middleware/auth.js';
import { getUsersService } from '../../backend/services/users-service.js';

export default withApiHandler(
  requireAuth(async (req: VercelRequest, res: VercelResponse, user) => {
    const id = req.query.id as string;
    if (!id) {
      throw new BadRequestError('User ID parameter is required.');
    }

    const usersService = getUsersService();

    if (req.method === 'GET') {
      const targetUser = await usersService.getUserById(id, user);
      return res.status(200).json(createSuccessResponse(targetUser));
    }

    if (req.method === 'PUT') {
      const body = req.body || {};
      const updated = await usersService.updateUser(id, body, user);
      return res.status(200).json(createSuccessResponse(updated));
    }

    if (req.method === 'PATCH') {
      const body = req.body || {};
      if (body.toggleStatus === true || body.action === 'toggle-status') {
        const toggled = await usersService.toggleUserStatus(id, user);
        return res.status(200).json(createSuccessResponse(toggled));
      }
      const updated = await usersService.updateUser(id, body, user);
      return res.status(200).json(createSuccessResponse(updated));
    }
  }),
  ['GET', 'PUT', 'PATCH']
);


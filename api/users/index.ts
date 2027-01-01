/**
 * ADRAB / SADIE Backend — Users API Root Handler
 *
 * Route: GET /api/users
 *        POST /api/users (or /api/users/invite)
 *
 * Preserves frontend contract from src/services/api.ts:
 * - getUsers(): Promise<UserItem[]>
 * - inviteUser(userData: Partial<UserItem>): Promise<UserItem>
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse } from '../../backend/middleware/error-handler.js';
import { requireAuth } from '../../backend/middleware/auth.js';
import { getUsersService } from '../../backend/services/users-service.js';

export default withApiHandler(
  requireAuth(async (req: VercelRequest, res: VercelResponse, user) => {
    const usersService = getUsersService();

    if (req.method === 'GET') {
      const users = await usersService.listUsers(user);
      return res.status(200).json(
        createSuccessResponse(users, {
          count: users.length,
        })
      );
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      const created = await usersService.inviteUser(body, user);
      return res.status(201).json(createSuccessResponse(created));
    }
  }),
  ['GET', 'POST']
);


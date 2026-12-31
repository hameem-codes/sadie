/**
 * ADRAB / SADIE Backend — Raw Radiological Observations API Root
 *
 * Route: GET /api/cases/:id/clinical/radiology
 *        POST /api/cases/:id/clinical/radiology
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse } from '../../../../../backend/middleware/error-handler.js';
import { requireAuth } from '../../../../../backend/middleware/auth.js';
import { getClinicalRecordsService } from '../../../../../backend/services/clinical-records-service.js';

export default withApiHandler(
  requireAuth(async (req: VercelRequest, res: VercelResponse, user) => {
    const caseId = (req.query.id as string) || (req.query.caseId as string);
    const service = getClinicalRecordsService();

    if (req.method === 'GET') {
      const records = await service.listRadiologicalObservations(caseId, user);
      return res.status(200).json(createSuccessResponse(records, { count: records.length }));
    }

    if (req.method === 'POST') {
      const record = await service.recordRadiologicalObservation(caseId, req.body || {}, user);
      return res.status(201).json(createSuccessResponse(record));
    }
  }),
  ['GET', 'POST']
);


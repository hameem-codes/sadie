/**
 * ADRAB / SADIE Backend — Radiological Observation Verification API
 *
 * Route: PATCH /api/cases/:id/clinical/radiology/:obsId/verify
 *
 * Allows an authorized professional (Radiologist, Chief Surgeon, Attending Surgeon)
 * to verify, refute, or amend raw radiological observations.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse } from '../../../../../../backend/middleware/error-handler.js';
import { requireAuth } from '../../../../../../backend/middleware/auth.js';
import { getClinicalRecordsService } from '../../../../../../backend/services/clinical-records-service.js';
import { BadRequestError } from '../../../../../../backend/types/api.js';

export default withApiHandler(
  requireAuth(async (req: VercelRequest, res: VercelResponse, user) => {
    const caseId = (req.query.id as string) || (req.query.caseId as string);
    const obsId = req.query.obsId as string;
    const service = getClinicalRecordsService();

    const body = req.body || {};
    if (!body.status) {
      throw new BadRequestError('Field "status" is mandatory (e.g. "verified", "refuted", "amended").');
    }

    const updated = await service.verifyRadiologicalObservation(
      caseId,
      obsId,
      body.status,
      body.amendedText,
      user
    );

    return res.status(200).json(createSuccessResponse(updated));
  }),
  ['PATCH']
);


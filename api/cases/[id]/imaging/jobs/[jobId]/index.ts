/**
 * ADRAB / SADIE Backend — Single Case Imaging Job API
 *
 * Route: GET    /api/cases/:id/imaging/jobs/:jobId
 *        DELETE /api/cases/:id/imaging/jobs/:jobId (cancel job)
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse } from '../../../../../../backend/middleware/error-handler.js';
import { requireAuth } from '../../../../../../backend/middleware/auth.js';
import { getImagingJobsService } from '../../../../../../backend/services/imaging-jobs-service.js';

export default withApiHandler(
  requireAuth(async (req: VercelRequest, res: VercelResponse, user) => {
    const caseId = (req.query.id as string) || (req.query.caseId as string);
    const jobId = req.query.jobId as string;
    const service = getImagingJobsService();

    if (req.method === 'DELETE') {
      const cancelled = await service.cancelJob(caseId, jobId, user);
      return res.status(200).json(createSuccessResponse(cancelled));
    }

    const job = await service.getJobById(caseId, jobId, user);
    return res.status(200).json(createSuccessResponse(job));
  }),
  ['GET', 'DELETE']
);

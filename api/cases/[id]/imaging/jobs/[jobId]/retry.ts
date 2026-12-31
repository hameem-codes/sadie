/**
 * ADRAB / SADIE Backend — Imaging Job Retry API
 *
 * Route: POST /api/cases/:id/imaging/jobs/:jobId/retry
 *
 * Re-queues a failed, cancelled, or lease-expired job while preventing
 * retries on already succeeded jobs.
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

    const retried = await service.retryJob(caseId, jobId, user);
    return res.status(200).json(createSuccessResponse(retried));
  }),
  ['POST']
);

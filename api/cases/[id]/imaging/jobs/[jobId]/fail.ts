/**
 * ADRAB / SADIE Backend — Worker Imaging Job Failure Callback API
 *
 * Route: POST /api/cases/:id/imaging/jobs/:jobId/fail
 *
 * Requires the single-attempt scoped callbackToken issued when claiming the job.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse } from '../../../../../../backend/middleware/error-handler.js';
import { extractBearerToken } from '../../../../../../backend/middleware/auth.js';
import { getImagingJobsService } from '../../../../../../backend/services/imaging-jobs-service.js';

export default withApiHandler(
  async (req: VercelRequest, res: VercelResponse) => {
    const caseId = (req.query.id as string) || (req.query.caseId as string);
    const jobId = req.query.jobId as string;
    const headerToken = req.headers['x-job-token'];
    const token =
      extractBearerToken(req) ||
      (typeof headerToken === 'string' ? headerToken.trim() : '');

    const body = req.body || {};
    const service = getImagingJobsService();

    const failed = await service.failJobFromWorker(caseId, jobId, token, {
      attemptCount: body.attemptCount,
      errorCode: body.errorCode,
      errorMessage: body.errorMessage || 'Worker job execution failed',
    });

    return res.status(200).json(createSuccessResponse(failed));
  },
  ['POST']
);

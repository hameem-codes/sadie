/**
 * ADRAB / SADIE Backend — Case Imaging Jobs Collection API
 *
 * Route: GET  /api/cases/:id/imaging/jobs (list jobs for case)
 *        POST /api/cases/:id/imaging/jobs (queue a new 3D Slicer job)
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse } from '../../../../../backend/middleware/error-handler.js';
import { requireAuth } from '../../../../../backend/middleware/auth.js';
import { getImagingJobsService } from '../../../../../backend/services/imaging-jobs-service.js';

export default withApiHandler(
  requireAuth(async (req: VercelRequest, res: VercelResponse, user) => {
    const caseId = (req.query.id as string) || (req.query.caseId as string);
    const service = getImagingJobsService();

    if (req.method === 'GET') {
      const jobs = await service.listJobsForCase(caseId, user);
      return res.status(200).json(createSuccessResponse(jobs, { count: jobs.length }));
    }

    const body = req.body || {};
    const { job, idempotentReplay } = await service.createJob(
      caseId,
      {
        sourceFileId: body.sourceFileId,
        secondaryFileId: body.secondaryFileId,
        scanEpoch: body.scanEpoch,
        jobType: body.jobType,
        parameters: body.parameters,
        idempotencyKey: body.idempotencyKey,
      },
      user
    );

    return res
      .status(idempotentReplay ? 200 : 201)
      .json(createSuccessResponse(job, { idempotentReplay }));
  }),
  ['GET', 'POST']
);

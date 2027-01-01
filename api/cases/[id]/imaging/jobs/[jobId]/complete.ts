/**
 * ADRAB / SADIE Backend — Worker Imaging Job Completion Callback API
 *
 * Route: POST /api/cases/:id/imaging/jobs/:jobId/complete
 *
 * Requires the single-attempt scoped callbackToken issued when claiming the job.
 * Validates schema & safety guardrails and persists evidence idempotently.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse } from '../../../../../../backend/middleware/error-handler.js';
import { extractBearerToken } from '../../../../../../backend/middleware/auth.js';
import { getImagingJobsService } from '../../../../../../backend/services/imaging-jobs-service.js';
import { BadRequestError } from '../../../../../../backend/types/api.js';

export default withApiHandler(
  async (req: VercelRequest, res: VercelResponse) => {
    const caseId = (req.query.id as string) || (req.query.caseId as string);
    const jobId = req.query.jobId as string;
    const headerToken = req.headers['x-job-token'];
    const token =
      extractBearerToken(req) ||
      (typeof headerToken === 'string' ? headerToken.trim() : '');

    const body = req.body || {};
    if (!body.resultContract) {
      throw new BadRequestError('Field "resultContract" is mandatory.');
    }

    const service = getImagingJobsService();
    const completed = await service.completeJobFromWorker(caseId, jobId, token, {
      attemptCount: body.attemptCount,
      workerPipelineVersion: body.workerPipelineVersion,
      resultContract: body.resultContract,
      derivedUploads: body.derivedUploads,
    });

    return res.status(200).json(
      createSuccessResponse(completed.job, {
        idempotentReplay: completed.idempotentReplay,
        observationsCreatedCount: completed.observationsCreated.length,
      })
    );
  },
  ['POST']
);

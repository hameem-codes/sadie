/**
 * ADRAB / SADIE Backend — Authenticated Worker Job Claim Endpoint
 *
 * Route: POST /api/imaging/worker/claim
 *
 * Authenticated exclusively via Bearer IMAGING_WORKER_SECRET.
 * Atomically claims one queued job and issues short-lived signed storage URLs
 * plus a single-attempt callback token (never exposes SUPABASE_SERVICE_ROLE_KEY).
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse } from '../../../backend/middleware/error-handler.js';
import { authenticateWorkerRequest } from '../../../backend/middleware/auth.js';
import { getImagingJobsService } from '../../../backend/services/imaging-jobs-service.js';

export default withApiHandler(
  async (req: VercelRequest, res: VercelResponse) => {
    authenticateWorkerRequest(req);

    const body = req.body || {};
    const service = getImagingJobsService();
    const claimed = await service.claimNextJobForWorker({
      workerId: body.workerId || 'slicer-worker',
      caseId: body.caseId,
      jobId: body.jobId,
      leaseSeconds: typeof body.leaseSeconds === 'number' ? body.leaseSeconds : undefined,
    });

    if (!claimed) {
      return res.status(200).json(createSuccessResponse(null, { available: false }));
    }

    return res.status(200).json(createSuccessResponse(claimed, { available: true }));
  },
  ['POST']
);

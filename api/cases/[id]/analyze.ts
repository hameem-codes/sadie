/**
 * ADRAB / SADIE Backend — Clinical Safety Guardrail Endpoint
 *
 * Route: POST /api/cases/:id/analyze
 *
 * Enforces the strict clinical governance invariant:
 * Automated rubric scoring, clinical evaluation, model training, and predictions
 * are strictly disabled and blocked from execution.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler } from '../../../backend/middleware/error-handler.js';
import { GuardrailBlockedError } from '../../../backend/types/api.js';

export default withApiHandler(
  async (req: VercelRequest, _res: VercelResponse) => {
    const caseId = req.query.id as string;

    // Explicitly reject any attempt to run automated scoring or evaluation
    throw new GuardrailBlockedError(
      'Automated clinical evaluation and rubric scoring are strictly prohibited by safety policy.',
      {
        caseId,
        governanceStatus: 'PENDING_CONSENSUS_VALIDATION',
        policy: 'ADRAB Safety Policy Clause 4: No unvalidated clinical scoring, predictions, or automated grading.',
        implemented: false,
      }
    );
  },
  ['POST']
);

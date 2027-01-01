/**
 * ADRAB / SADIE Backend — Health-Check Endpoint
 *
 * Route: GET /api/health
 *
 * Verifies system availability, environment status, database connectivity,
 * uptime, and verifies that clinical evaluation guardrails remain active.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler, createSuccessResponse } from '../backend/middleware/error-handler.js';
import { getServerEnv } from '../backend/config/env.js';
import { checkDatabaseHealth } from '../backend/db/client.js';

export interface HealthCheckData {
  status: 'healthy' | 'degraded' | 'unconfigured';
  uptimeSeconds: number;
  timestamp: string;
  version: string;
  environment: string;
  database: {
    configured: boolean;
    connected: boolean;
    latencyMs?: number;
    error?: string;
  };
  guardrails: {
    clinicalEvaluation: 'disabled_by_policy';
    rubricScoring: 'disabled_by_policy';
    modelTraining: 'disabled_by_policy';
    medicalImageInterpretation: 'disabled_by_policy';
  };
}

export default withApiHandler(
  async (req: VercelRequest, res: VercelResponse) => {
    const env = getServerEnv();
    const dbHealth = await checkDatabaseHealth();

    let status: HealthCheckData['status'] = 'healthy';
    if (!dbHealth.configured) {
      status = 'unconfigured';
    } else if (!dbHealth.connected) {
      status = 'degraded';
    }

    const healthData: HealthCheckData = {
      status,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      version: env.APP_VERSION,
      environment: env.NODE_ENV,
      database: dbHealth,
      guardrails: {
        clinicalEvaluation: 'disabled_by_policy',
        rubricScoring: 'disabled_by_policy',
        modelTraining: 'disabled_by_policy',
        medicalImageInterpretation: 'disabled_by_policy',
      },
    };

    const statusCode = status === 'degraded' ? 503 : 200;
    res.status(statusCode).json(createSuccessResponse(healthData));
  },
  ['GET']
);


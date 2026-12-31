/**
 * ADRAB / SADIE Backend — Local Development API Server
 *
 * Standalone Node.js HTTP server that executes the Vercel serverless handlers
 * in `api/` during local development without requiring external cloud CLI tools.
 *
 * Run with: npm run dev:api (or tsx backend/dev-server.ts)
 */

import 'dotenv/config';
import http from 'node:http';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleCorsPreflightOrRejection } from './middleware/error-handler.js';

// API Route Handlers
import healthHandler from '../api/health.js';
import casesIndexHandler from '../api/cases/index.js';
import caseItemHandler from '../api/cases/[id].js';
import caseDuplicateHandler from '../api/cases/[id]/duplicate.js';
import caseAnalyzeHandler from '../api/cases/[id]/analyze.js';
import caseFilesIndexHandler from '../api/cases/[id]/files/index.js';
import caseFilesUploadUrlHandler from '../api/cases/[id]/files/upload-url.js';
import caseFilesConfirmHandler from '../api/cases/[id]/files/confirm.js';
import caseFileItemHandler from '../api/cases/[id]/files/[fileId]/index.js';
import caseFileSignHandler from '../api/cases/[id]/files/[fileId]/sign.js';
import caseFileDownloadHandler from '../api/cases/[id]/files/[fileId]/download.js';
import caseClinicalExamsHandler from '../api/cases/[id]/clinical/examinations.js';
import caseClinicalQuestionnairesHandler from '../api/cases/[id]/clinical/questionnaires.js';
import caseClinicalRadiologyHandler from '../api/cases/[id]/clinical/radiology/index.js';
import caseClinicalRadiologyVerifyHandler from '../api/cases/[id]/clinical/radiology/[obsId]/verify.js';
import copilotConversationsHandler from '../api/copilot/conversations/index.js';
import copilotConversationItemHandler from '../api/copilot/conversations/[id]/index.js';
import copilotMessagesHandler from '../api/copilot/conversations/[id]/messages.js';
import knowledgeDocsHandler from '../api/knowledge/documents.js';
import rubricsCriteriaHandler from '../api/rubrics/criteria.js';
import rubricsVersionsHandler from '../api/rubrics/versions.js';
import usersIndexHandler from '../api/users/index.js';
import userItemHandler from '../api/users/[id].js';
import researchQueryHandler from '../api/research/query.js';
import researchSourcesHandler from '../api/research/sources.js';
import researchHealthHandler from '../api/research/health.js';
import caseImagingJobsHandler from '../api/cases/[id]/imaging/jobs/index.js';
import caseImagingJobItemHandler from '../api/cases/[id]/imaging/jobs/[jobId]/index.js';
import caseImagingJobRetryHandler from '../api/cases/[id]/imaging/jobs/[jobId]/retry.js';
import caseImagingJobCompleteHandler from '../api/cases/[id]/imaging/jobs/[jobId]/complete.js';
import caseImagingJobFailHandler from '../api/cases/[id]/imaging/jobs/[jobId]/fail.js';
import imagingWorkerClaimHandler from '../api/imaging/worker/claim.js';

const PORT = parseInt(process.env.PORT || '3000', 10);

export function createDevApiServer(): http.Server {
  return http.createServer(async (req, res) => {
    const vRes = res as unknown as VercelResponse;
    if (!vRes.status) {
      vRes.status = (code: number) => {
        res.statusCode = code;
        return vRes;
      };
    }
    if (!vRes.json) {
      vRes.json = (data: unknown) => {
        if (!res.headersSent) {
          res.setHeader('Content-Type', 'application/json');
        }
        res.end(JSON.stringify(data));
        return vRes;
      };
    }
    if (!vRes.send) {
      vRes.send = (data: unknown) => {
        res.end(typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data));
        return vRes;
      };
    }

    const vReq = req as unknown as VercelRequest;

    // Enforce strict CORS allowlist & handle OPTIONS preflight without wildcard "*"
    if (handleCorsPreflightOrRejection(vReq, vRes)) {
      return;
    }

    try {
      const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = urlObj.pathname.replace(/\/+$/, '') || '/';
      const query: Record<string, string> = Object.fromEntries(urlObj.searchParams);

      let body: any = {};
      let rawBuffer: Buffer = Buffer.alloc(0);
      if (req.method && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
        rawBuffer = await new Promise<Buffer>((resolve, reject) => {
          const chunks: Buffer[] = [];
          req.on('data', (c) => chunks.push(Buffer.from(c)));
          req.on('end', () => resolve(Buffer.concat(chunks)));
          req.on('error', reject);
        });

        const contentType = req.headers['content-type'] || '';
        if (contentType.includes('application/json')) {
          try {
            body = JSON.parse(rawBuffer.toString('utf-8'));
          } catch {
            body = {};
          }
        } else {
          body = rawBuffer;
        }
      }

      vReq.query = query;
      vReq.body = body;

      // 1. Health
      if (pathname === '/api/health') {
        return await healthHandler(vReq, vRes);
      }

      // 2. Cases Collection
      if (pathname === '/api/cases') {
        return await casesIndexHandler(vReq, vRes);
      }

      // 3. Specific Case Sub-routes
      const caseMatch = pathname.match(/^\/api\/cases\/([^/]+)(?:\/(.*))?$/);
      if (caseMatch) {
        const caseId = decodeURIComponent(caseMatch[1]);
        const subPath = caseMatch[2] || '';
        vReq.query.id = caseId;
        vReq.query.caseId = caseId;

        if (!subPath) {
          return await caseItemHandler(vReq, vRes);
        }
        if (subPath === 'duplicate') {
          return await caseDuplicateHandler(vReq, vRes);
        }
        if (subPath === 'analyze') {
          return await caseAnalyzeHandler(vReq, vRes);
        }
        if (subPath === 'files') {
          return await caseFilesIndexHandler(vReq, vRes);
        }
        if (subPath === 'files/upload-url') {
          return await caseFilesUploadUrlHandler(vReq, vRes);
        }
        if (subPath === 'files/confirm') {
          return await caseFilesConfirmHandler(vReq, vRes);
        }
        if (subPath === 'files/upload-direct') {
          const sessionId = (query.sessionId as string) || '';
          const token = (query.token as string) || '';
          const { getDatabaseAdapter } = await import('./db/index.js');
          const fs = await import('node:fs');
          const path = await import('node:path');

          const db = getDatabaseAdapter();
          const session = await db.getUploadSession(sessionId);
          if (!session || session.uploadToken !== token) {
            res.statusCode = 403;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ success: false, error: { message: 'Invalid direct upload session or token' } }));
            return;
          }

          const targetPath = path.resolve('data/private_storage', session.storagePath);
          fs.mkdirSync(path.dirname(targetPath), { recursive: true });
          fs.writeFileSync(targetPath, rawBuffer);

          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ success: true, message: 'Direct upload received successfully.' }));
          return;
        }

        const fileMatch = subPath.match(/^files\/([^/]+)(?:\/(.*))?$/);
        if (fileMatch) {
          const fileId = decodeURIComponent(fileMatch[1]);
          const fileAction = fileMatch[2] || '';
          vReq.query.fileId = fileId;
          if (!fileAction) return await caseFileItemHandler(vReq, vRes);
          if (fileAction === 'sign') return await caseFileSignHandler(vReq, vRes);
          if (fileAction === 'download') return await caseFileDownloadHandler(vReq, vRes);
        }

        if (subPath === 'clinical/examinations') {
          return await caseClinicalExamsHandler(vReq, vRes);
        }
        if (subPath === 'clinical/questionnaires') {
          return await caseClinicalQuestionnairesHandler(vReq, vRes);
        }
        if (subPath === 'clinical/radiology') {
          return await caseClinicalRadiologyHandler(vReq, vRes);
        }
        const radVerifyMatch = subPath.match(/^clinical\/radiology\/([^/]+)\/verify$/);
        if (radVerifyMatch) {
          vReq.query.obsId = decodeURIComponent(radVerifyMatch[1]);
          return await caseClinicalRadiologyVerifyHandler(vReq, vRes);
        }

        if (subPath === 'imaging/jobs') {
          return await caseImagingJobsHandler(vReq, vRes);
        }
        const imagingJobMatch = subPath.match(/^imaging\/jobs\/([^/]+)(?:\/(.*))?$/);
        if (imagingJobMatch) {
          const jobId = decodeURIComponent(imagingJobMatch[1]);
          const jobAction = imagingJobMatch[2] || '';
          vReq.query.jobId = jobId;
          if (!jobAction) return await caseImagingJobItemHandler(vReq, vRes);
          if (jobAction === 'retry') return await caseImagingJobRetryHandler(vReq, vRes);
          if (jobAction === 'complete') return await caseImagingJobCompleteHandler(vReq, vRes);
          if (jobAction === 'fail') return await caseImagingJobFailHandler(vReq, vRes);
        }
      }

      // 3b. Authenticated Imaging Worker Endpoints
      if (pathname === '/api/imaging/worker/claim') {
        return await imagingWorkerClaimHandler(vReq, vRes);
      }

      // 4. Copilot Conversations
      if (pathname === '/api/copilot/conversations') {
        return await copilotConversationsHandler(vReq, vRes);
      }
      const copilotMatch = pathname.match(/^\/api\/copilot\/conversations\/([^/]+)(?:\/(.*))?$/);
      if (copilotMatch) {
        const convId = decodeURIComponent(copilotMatch[1]);
        const convAction = copilotMatch[2] || '';
        vReq.query.id = convId;
        vReq.query.conversationId = convId;
        if (!convAction) return await copilotConversationItemHandler(vReq, vRes);
        if (convAction === 'messages') return await copilotMessagesHandler(vReq, vRes);
      }

      // 5. Knowledge & Rubrics
      if (pathname === '/api/knowledge/documents') {
        return await knowledgeDocsHandler(vReq, vRes);
      }
      if (pathname === '/api/rubrics/criteria') {
        return await rubricsCriteriaHandler(vReq, vRes);
      }
      if (pathname === '/api/rubrics/versions') {
        return await rubricsVersionsHandler(vReq, vRes);
      }

      // 6. Users
      if (pathname === '/api/users') {
        return await usersIndexHandler(vReq, vRes);
      }
      const userMatch = pathname.match(/^\/api\/users\/([^/]+)$/);
      if (userMatch) {
        vReq.query.id = decodeURIComponent(userMatch[1]);
        return await userItemHandler(vReq, vRes);
      }

      // 7. Research AI
      if (pathname === '/api/research/query') {
        return await researchQueryHandler(vReq, vRes);
      }
      if (pathname === '/api/research/sources') {
        return await researchSourcesHandler(vReq, vRes);
      }
      if (pathname === '/api/research/health') {
        return await researchHealthHandler(vReq, vRes);
      }

      // 404 Route Not Found
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: `Route not found: ${pathname}` } }));
    } catch (err: any) {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ success: false, error: { message: err?.message || 'Internal server error' } }));
      }
    }
  });
}

// Start standalone server when executed directly
if (process.argv[1]?.endsWith('dev-server.ts') || process.argv[1]?.endsWith('dev-server.js')) {
  const server = createDevApiServer();
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[ADRAB Dev Server] Listening on http://localhost:${PORT}`);
    console.log(`[ADRAB Dev Server] Persistence Driver: ${process.env.DB_DRIVER || 'sqlite'}`);
    console.log(`[ADRAB Dev Server] Proxying from Vite at http://localhost:5173/api -> http://localhost:${PORT}/api`);
  });
}


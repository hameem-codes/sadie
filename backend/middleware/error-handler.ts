/**
 * ADRAB / SADIE Backend — Error Handler & Response Envelope Middleware
 *
 * Provides standardized response formatting and centralized error handling
 * for Vercel serverless API handlers and Node.js HTTP endpoints.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  AppError,
  ApiResponse,
  ApiErrorPayload,
  ApiMeta,
  MethodNotAllowedError,
  BadRequestError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
} from '../types/api.js';
import {
  getServerEnv,
  normalizeCorsOrigin,
  resolveCorsAllowedOrigins,
} from '../config/env.js';

export {
  AppError,
  BadRequestError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
  MethodNotAllowedError,
};

export interface CorsEvaluation {
  hasOrigin: boolean;
  origin: string | null;
  allowed: boolean;
}

/**
 * Evaluates a request's Origin header against the configured CORS_ALLOWED_ORIGINS allowlist.
 * Requests without an Origin header (e.g., same-origin or server-to-server) are permitted without CORS headers.
 * Cross-origin requests with unapproved or malformed origins are rejected.
 */
export function evaluateCorsOrigin(
  originHeader: string | string[] | undefined,
  rawEnv: Record<string, string | undefined> = process.env
): CorsEvaluation {
  const rawOrigin = Array.isArray(originHeader) ? originHeader[0] : originHeader;
  if (!rawOrigin || rawOrigin.trim().length === 0) {
    return { hasOrigin: false, origin: null, allowed: true };
  }

  const normalized = normalizeCorsOrigin(rawOrigin);
  if (!normalized) {
    return { hasOrigin: true, origin: rawOrigin, allowed: false };
  }

  const { origins } = resolveCorsAllowedOrigins(rawEnv);
  const allowed = origins.includes(normalized);
  return {
    hasOrigin: true,
    origin: normalized,
    allowed,
  };
}

/**
 * Creates a standardized success response envelope
 */
export function createSuccessResponse<T>(data: T, meta?: Partial<ApiMeta>): ApiResponse<T> {
  const env = getServerEnv();
  return {
    success: true,
    data,
    meta: {
      timestamp: new Date().toISOString(),
      version: env.APP_VERSION,
      ...meta,
    },
  };
}

/**
 * Creates a standardized error response envelope
 */
export function createErrorResponse(
  error: unknown,
  requestId = `req-${Date.now()}`
): { statusCode: number; payload: ApiResponse<never> } {
  const env = getServerEnv();
  const timestamp = new Date().toISOString();

  let statusCode = 500;
  let errorPayload: ApiErrorPayload;

  if (error instanceof AppError) {
    statusCode = error.statusCode;
    errorPayload = {
      code: error.code,
      message: error.message,
      details: error.details,
      requestId,
      timestamp,
    };
  } else if (error instanceof Error) {
    // Standard unhandled JavaScript Error
    const isProd = env.NODE_ENV === 'production';
    errorPayload = {
      code: 'INTERNAL_SERVER_ERROR',
      message: isProd ? 'An unexpected internal error occurred' : error.message,
      details: isProd ? undefined : { stack: error.stack },
      requestId,
      timestamp,
    };
  } else {
    // Non-error throw
    errorPayload = {
      code: 'UNKNOWN_ERROR',
      message: 'An unknown error occurred',
      details: String(error),
      requestId,
      timestamp,
    };
  }

  return {
    statusCode,
    payload: {
      success: false,
      error: errorPayload,
      meta: {
        timestamp,
        requestId,
        version: env.APP_VERSION,
      },
    },
  };
}

/**
 * Applies standard security and strict allowlist-based CORS headers to the response.
 * Never emits wildcard Access-Control-Allow-Origin: *.
 */
export function setCorsAndSecurityHeaders(
  res: VercelResponse,
  req?: VercelRequest | { headers?: Record<string, string | string[] | undefined> },
  rawEnv: Record<string, string | undefined> = process.env
): CorsEvaluation {
  const evaluation = evaluateCorsOrigin(req?.headers?.origin, rawEnv);

  res.setHeader('Vary', 'Origin');

  if (evaluation.hasOrigin && evaluation.allowed && evaluation.origin) {
    res.setHeader('Access-Control-Allow-Origin', evaluation.origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }

  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization'
  );
  res.setHeader('Access-Control-Max-Age', '600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', 'no-store');

  return evaluation;
}

/**
 * Handles CORS origin validation and OPTIONS preflight responses consistently across
 * Vercel handlers and the local dev HTTP server.
 * Returns true when the response has already been terminated (OPTIONS or rejected origin).
 */
export function handleCorsPreflightOrRejection(
  req: VercelRequest | { method?: string; headers?: Record<string, string | string[] | undefined> },
  res: VercelResponse,
  rawEnv: Record<string, string | undefined> = process.env
): boolean {
  const cors = setCorsAndSecurityHeaders(res, req, rawEnv);

  if (cors.hasOrigin && !cors.allowed) {
    const requestId = (req.headers?.['x-request-id'] as string) || `req-${Date.now()}`;
    const { payload } = createErrorResponse(
      new ForbiddenError('Origin is not allowed by CORS policy.'),
      requestId
    );
    if (!res.writableEnded) {
      res.status(403).json(payload);
    }
    return true;
  }

  if (req.method?.toUpperCase() === 'OPTIONS') {
    if (!res.writableEnded) {
      res.status(204).end();
    }
    return true;
  }

  return false;
}

export type ApiHandler = (req: VercelRequest, res: VercelResponse) => Promise<unknown> | unknown;

/**
 * Higher-order function that wraps a Vercel serverless handler with:
 * - Strict CORS allowlist enforcement and OPTIONS preflight handling
 * - Uniform error catching and status mapping
 * - Standardized JSON response formatting
 */
export function withApiHandler(
  handler: ApiHandler,
  allowedMethods: string[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']
): ApiHandler {
  return async (req: VercelRequest, res: VercelResponse) => {
    if (handleCorsPreflightOrRejection(req, res)) {
      return;
    }

    const requestId = (req.headers['x-request-id'] as string) || `req-${Date.now()}`;

    try {
      if (req.method && !allowedMethods.includes(req.method.toUpperCase())) {
        throw new MethodNotAllowedError(`Method ${req.method} not allowed on this endpoint. Allowed: ${allowedMethods.join(', ')}`);
      }

      await handler(req, res);
    } catch (error) {
      const { statusCode, payload } = createErrorResponse(error, requestId);
      if (!res.writableEnded) {
        res.status(statusCode).json(payload);
      }
    }
  };
}


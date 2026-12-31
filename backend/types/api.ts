/**
 * ADRAB / SADIE Backend — API Response & Error Types
 *
 * Provides standardized response envelopes, clinical role definitions,
 * auth context, and typed exception hierarchies.
 */

export type UserRole =
  | 'Chief Surgeon'
  | 'Attending Surgeon'
  | 'Fellow'
  | 'Senior Resident'
  | 'Junior Resident'
  | 'Radiologist'
  | 'Clinical Research Coordinator'
  | 'Data Administrator';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  department?: string;
  isActive: boolean;
}

export interface RequestContext {
  requestId: string;
  user?: AuthUser;
  timestamp: string;
}

export interface ApiErrorPayload {
  code: string;
  message: string;
  details?: unknown;
  requestId?: string;
  timestamp: string;
}

export interface ApiMeta {
  timestamp: string;
  requestId?: string;
  version?: string;
  pagination?: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  [key: string]: unknown;
}

export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: ApiErrorPayload;
  meta?: ApiMeta;
}

/**
 * Custom application error hierarchy
 */
export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;
  public readonly isOperational: boolean;

  constructor(message: string, statusCode = 500, code = 'INTERNAL_SERVER_ERROR', details?: unknown) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

export class BadRequestError extends AppError {
  constructor(message = 'Invalid request parameters', details?: unknown) {
    super(message, 400, 'BAD_REQUEST', details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required', details?: unknown) {
    super(message, 401, 'UNAUTHORIZED', details);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Insufficient permissions for this resource', details?: unknown) {
    super(message, 403, 'FORBIDDEN', details);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found', details?: unknown) {
    super(message, 404, 'NOT_FOUND', details);
  }
}

export class MethodNotAllowedError extends AppError {
  constructor(message = 'HTTP method not allowed', details?: unknown) {
    super(message, 405, 'METHOD_NOT_ALLOWED', details);
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Resource state conflict', details?: unknown) {
    super(message, 409, 'CONFLICT', details);
  }
}

export class GuardrailBlockedError extends AppError {
  constructor(message = 'Automated clinical scoring and model prediction are strictly disabled by safety policy', details?: unknown) {
    super(message, 501, 'CLINICAL_GUARDRAIL_BLOCKED', details);
  }
}

export class InternalServerError extends AppError {
  constructor(message = 'An unexpected internal error occurred', details?: unknown) {
    super(message, 500, 'INTERNAL_SERVER_ERROR', details);
  }
}


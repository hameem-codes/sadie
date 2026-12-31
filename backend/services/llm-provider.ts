/**
 * ADRAB / SADIE Backend — Server-Side LLM Provider Abstraction & Gemini Adapter
 *
 * Provides a clean provider interface so alternative LLM backends can be introduced
 * without rewriting CopilotService. Enforces:
 * - Server-side only credential access (never exposed to Vite/browser/logs)
 * - Explicit provider-unavailable state when GEMINI_API_KEY is absent
 * - Request timeouts, controlled transient retries, and structured error mapping
 * - Input/output validation and non-sensitive operational logging
 */

import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { assertServerSide, getServerEnv } from '../config/env.js';
import { AppError } from '../types/api.js';

export type LlmMessageRole = 'user' | 'assistant';

export interface LlmHistoryTurn {
  role: LlmMessageRole;
  content: string;
}

export interface LlmGenerateRequest {
  requestId?: string;
  intent?: string;
  systemInstruction: string;
  prompt: string;
  history?: LlmHistoryTurn[];
  maxOutputTokens?: number;
  temperature?: number;
  timeoutMs?: number;
}

export interface LlmGenerateResponse {
  text: string;
  provider: string;
  model: string;
  requestId: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
  };
}

export interface LlmProvider {
  readonly name: string;
  readonly model: string;
  isConfigured(): boolean;
  generate(request: LlmGenerateRequest): Promise<LlmGenerateResponse>;
}

// ============================================================================
// Structured LLM Error Hierarchy
// ============================================================================

export class LlmProviderUnavailableError extends AppError {
  constructor(message = 'LLM provider is unavailable: GEMINI_API_KEY is not configured.', details?: unknown) {
    super(message, 503, 'LLM_PROVIDER_UNAVAILABLE', details);
    this.name = 'LlmProviderUnavailableError';
  }
}

export class LlmAuthenticationError extends AppError {
  constructor(message = 'LLM provider authentication failed.', details?: unknown) {
    super(message, 502, 'LLM_AUTH_ERROR', details);
    this.name = 'LlmAuthenticationError';
  }
}

export class LlmQuotaExceededError extends AppError {
  constructor(message = 'LLM provider quota or rate limit exceeded.', details?: unknown) {
    super(message, 429, 'LLM_QUOTA_EXCEEDED', details);
    this.name = 'LlmQuotaExceededError';
  }
}

export class LlmTimeoutError extends AppError {
  constructor(message = 'LLM provider request timed out.', details?: unknown) {
    super(message, 504, 'LLM_TIMEOUT', details);
    this.name = 'LlmTimeoutError';
  }
}

export class LlmUpstreamError extends AppError {
  constructor(message = 'LLM provider returned an upstream error.', details?: unknown) {
    super(message, 502, 'LLM_UPSTREAM_ERROR', details);
    this.name = 'LlmUpstreamError';
  }
}

export class LlmOutputValidationError extends AppError {
  constructor(message = 'LLM output failed safety or citation validation.', details?: unknown) {
    super(message, 502, 'LLM_CITATION_VALIDATION_FAILED', details);
    this.name = 'LlmOutputValidationError';
  }
}

// ============================================================================
// Input / Output Validation & Citation Verification
// ============================================================================

const MAX_PROMPT_CHARS = 16000;
const MAX_HISTORY_TURNS = 10;
const MAX_HISTORY_TURN_CHARS = 2000;

export function sanitizeLlmHistory(history: LlmHistoryTurn[] | undefined): LlmHistoryTurn[] {
  if (!Array.isArray(history) || history.length === 0) {
    return [];
  }
  return history
    .filter((t) => t && (t.role === 'user' || t.role === 'assistant') && typeof t.content === 'string' && t.content.trim().length > 0)
    .slice(-MAX_HISTORY_TURNS)
    .map((t) => ({
      role: t.role,
      content: t.content.trim().slice(0, MAX_HISTORY_TURN_CHARS),
    }));
}

export function sanitizeModelOutput(rawText: string | undefined | null): string {
  if (typeof rawText !== 'string') {
    throw new LlmUpstreamError('LLM returned a non-text or empty response.');
  }
  // Strip any accidental hidden reasoning / chain-of-thought blocks if emitted
  const cleaned = rawText
    .replace(/<(thought|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '')
    .trim();

  if (!cleaned) {
    throw new LlmUpstreamError('LLM returned an empty response after sanitization.');
  }
  return cleaned;
}

export interface CitationValidationResult {
  valid: boolean;
  foundCitations: string[];
  invalidCitations: string[];
}

/**
 * Validates every source/document citation token in model output against the
 * actual retrieved set of approved document IDs.
 *
 * Recognizes bracketed source IDs such as `[BOOK-PERRY-2014]`, `[PAP-001]`,
 * `[doc-phase4-cbct-123]`, `[REF-UNAPPROVED-01]`, etc.
 * Access-level badges (`[Full-Text]`, `[Abstract-Only]`) and epistemic tags
 * (`[Observed]`, `[Inferred]`) are explicitly ignored.
 */
export function validateGeneratedCitations(
  outputText: string,
  validSourceIds: Iterable<string>
): CitationValidationResult {
  const allowed = new Set(Array.from(validSourceIds));
  const ignoredBadges = new Set([
    'full-text',
    'abstract-only',
    'observed',
    'inferred',
    'unverified',
    'missing',
    'conflicting',
    'uncertain',
    'evidence',
    'interpretation',
  ]);

  const foundCitations: string[] = [];
  const invalidCitations: string[] = [];

  // Match bracketed citation IDs like [BOOK-PERRY-2014], [PAP-001], [doc-abc-123], [REF-...]
  const bracketRegex = /\[([A-Za-z0-9][A-Za-z0-9._-]{1,80})\]/g;
  let match: RegExpExecArray | null;

  while ((match = bracketRegex.exec(outputText)) !== null) {
    const token = match[1].trim();
    const lower = token.toLowerCase();
    if (ignoredBadges.has(lower)) {
      continue;
    }
    // Treat tokens that look like source IDs (contain a hyphen/underscore or digits, or match known prefixes) as citations
    const looksLikeSourceId =
      allowed.has(token) ||
      /^(BOOK|PAP|DOC|REF|CH|STUDY|SRC|PMID|DOI)[-_A-Za-z0-9]+/i.test(token) ||
      (/[A-Za-z]/.test(token) && /\d/.test(token) && /[-_]/.test(token));

    if (!looksLikeSourceId) {
      continue;
    }

    foundCitations.push(token);
    if (!allowed.has(token)) {
      invalidCitations.push(token);
    }
  }

  return {
    valid: invalidCitations.length === 0,
    foundCitations: Array.from(new Set(foundCitations)),
    invalidCitations: Array.from(new Set(invalidCitations)),
  };
}

// ============================================================================
// Gemini SDK Adapter
// ============================================================================

export interface GeminiClientLike {
  models: {
    generateContent(params: {
      model: string;
      contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>;
      config?: {
        systemInstruction?: string;
        maxOutputTokens?: number;
        temperature?: number;
        abortSignal?: AbortSignal;
      };
    }): Promise<{
      text?: string;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
      };
    }>;
  };
}

export interface GeminiProviderOptions {
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  maxOutputTokens?: number;
  maxRetries?: number;
  clientFactory?: (apiKey: string) => GeminiClientLike;
  sleepFn?: (ms: number) => Promise<void>;
}

export class GeminiLlmProvider implements LlmProvider {
  public readonly name = 'gemini';
  private readonly explicitApiKey?: string;
  private readonly explicitModel?: string;
  private readonly explicitTimeoutMs?: number;
  private readonly explicitMaxOutputTokens?: number;
  private readonly explicitMaxRetries?: number;
  private readonly clientFactory: (apiKey: string) => GeminiClientLike;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private cachedClient: { apiKey: string; client: GeminiClientLike } | null = null;

  constructor(options: GeminiProviderOptions = {}) {
    assertServerSide();
    this.explicitApiKey = options.apiKey;
    this.explicitModel = options.model;
    this.explicitTimeoutMs = options.timeoutMs;
    this.explicitMaxOutputTokens = options.maxOutputTokens;
    this.explicitMaxRetries = options.maxRetries;
    this.clientFactory =
      options.clientFactory ||
      ((apiKey: string) => new GoogleGenAI({ apiKey }) as unknown as GeminiClientLike);
    this.sleepFn =
      options.sleepFn ||
      ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  private getConfig() {
    const env = getServerEnv();
    const apiKey =
      this.explicitApiKey !== undefined
        ? this.explicitApiKey.trim() || undefined
        : env.GEMINI_API_KEY;
    const model = this.explicitModel || env.GEMINI_MODEL || 'gemini-3.8-flash';
    const timeoutMs = this.explicitTimeoutMs ?? env.GEMINI_TIMEOUT_MS ?? 90000;
    const maxOutputTokens = this.explicitMaxOutputTokens ?? env.GEMINI_MAX_OUTPUT_TOKENS ?? 1024;
    const maxRetries = this.explicitMaxRetries ?? env.GEMINI_MAX_RETRIES ?? 2;
    return { apiKey, model, timeoutMs, maxOutputTokens, maxRetries };
  }

  public get model(): string {
    return this.getConfig().model;
  }

  public isConfigured(): boolean {
    return Boolean(this.getConfig().apiKey);
  }

  private getClient(apiKey: string): GeminiClientLike {
    if (this.cachedClient && this.cachedClient.apiKey === apiKey) {
      return this.cachedClient.client;
    }
    const client = this.clientFactory(apiKey);
    this.cachedClient = { apiKey, client };
    return client;
  }

  private mapError(err: unknown, requestId: string): AppError {
    if (err instanceof AppError) {
      return err;
    }

    const anyErr = err as {
      status?: number;
      code?: number | string;
      name?: string;
      message?: string;
    };
    const status = typeof anyErr?.status === 'number' ? anyErr.status : undefined;
    const msg = String(anyErr?.message || err || '');
    const lower = msg.toLowerCase();

    if (anyErr?.name === 'AbortError' || lower.includes('timed out') || lower.includes('timeout') || lower.includes('aborted')) {
      return new LlmTimeoutError('Gemini request timed out.', { requestId });
    }

    if (
      status === 401 ||
      status === 403 ||
      lower.includes('api_key_invalid') ||
      lower.includes('api key not valid') ||
      lower.includes('permission_denied') ||
      lower.includes('unauthorized') ||
      lower.includes('invalid api key')
    ) {
      return new LlmAuthenticationError('Gemini API credentials were rejected.', { requestId });
    }

    if (
      status === 429 ||
      lower.includes('resource_exhausted') ||
      lower.includes('quota') ||
      lower.includes('rate limit')
    ) {
      return new LlmQuotaExceededError('Gemini API quota or rate limit exceeded.', { requestId });
    }

    return new LlmUpstreamError('Gemini API request failed.', {
      requestId,
      status: status ?? 502,
    });
  }

  private isRetryable(mapped: AppError): boolean {
    if (mapped instanceof LlmAuthenticationError) return false;
    if (mapped instanceof LlmQuotaExceededError) return false;
    if (mapped instanceof LlmProviderUnavailableError) return false;
    if (mapped instanceof LlmTimeoutError) return true;
    if (mapped instanceof LlmUpstreamError) {
      const status = (mapped.details as { status?: number } | undefined)?.status;
      return status === undefined || status >= 500 || status === 408;
    }
    return false;
  }

  private logOperation(meta: {
    requestId: string;
    model: string;
    intent?: string;
    status: string;
    durationMs: number;
    attempt: number;
  }): void {
    // Non-sensitive operational log only: never log prompts, patient data, clinical records, or credentials.
    if (process.env.NODE_ENV !== 'test') {
      console.info(
        `[LLM] requestId=${meta.requestId} provider=${this.name} model=${meta.model} intent=${meta.intent || 'unspecified'} status=${meta.status} attempt=${meta.attempt} durationMs=${meta.durationMs}`
      );
    }
  }

  public async generate(request: LlmGenerateRequest): Promise<LlmGenerateResponse> {
    assertServerSide();

    const requestId = request.requestId || `llm-${crypto.randomUUID()}`;
    const { apiKey, model, timeoutMs: defaultTimeout, maxOutputTokens: defaultMaxTokens, maxRetries } = this.getConfig();

    if (!apiKey) {
      throw new LlmProviderUnavailableError(
        'Gemini LLM provider is unavailable: GEMINI_API_KEY is not configured.',
        { requestId }
      );
    }

    if (typeof request.prompt !== 'string' || request.prompt.trim().length === 0) {
      throw new LlmUpstreamError('LLM prompt must be a non-empty string.', { requestId });
    }

    const prompt = request.prompt.trim().slice(0, MAX_PROMPT_CHARS);
    const history = sanitizeLlmHistory(request.history);
    const timeoutMs = request.timeoutMs ?? defaultTimeout;
    const maxOutputTokens = request.maxOutputTokens ?? defaultMaxTokens;
    const temperature = request.temperature ?? 0.2;

    const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [
      ...history.map((h) => ({
        role: (h.role === 'assistant' ? 'model' : 'user') as 'user' | 'model',
        parts: [{ text: h.content }],
      })),
      {
        role: 'user',
        parts: [{ text: prompt }],
      },
    ];

    const client = this.getClient(apiKey);
    let lastError: AppError | null = null;

    for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
      const startedAt = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const result = await client.models.generateContent({
          model,
          contents,
          config: {
            systemInstruction: request.systemInstruction,
            maxOutputTokens,
            temperature,
            abortSignal: controller.signal,
          },
        });

        clearTimeout(timer);
        const text = sanitizeModelOutput(result.text);
        const durationMs = Date.now() - startedAt;

        this.logOperation({
          requestId,
          model,
          intent: request.intent,
          status: 'ok',
          durationMs,
          attempt,
        });

        return {
          text,
          provider: this.name,
          model,
          requestId,
          usage: result.usageMetadata
            ? {
                inputTokens: result.usageMetadata.promptTokenCount,
                outputTokens: result.usageMetadata.candidatesTokenCount,
              }
            : undefined,
        };
      } catch (err) {
        clearTimeout(timer);
        const mapped = this.mapError(err, requestId);
        lastError = mapped;
        const durationMs = Date.now() - startedAt;

        this.logOperation({
          requestId,
          model,
          intent: request.intent,
          status: mapped.code,
          durationMs,
          attempt,
        });

        if (attempt <= maxRetries && this.isRetryable(mapped)) {
          const backoffMs = Math.min(250 * 2 ** (attempt - 1), 1500);
          await this.sleepFn(backoffMs);
          continue;
        }
        throw mapped;
      }
    }

    throw lastError || new LlmUpstreamError('Gemini request failed after retries.', { requestId });
  }
}

let defaultLlmProvider: LlmProvider | null = null;

export function getDefaultLlmProvider(): LlmProvider {
  if (!defaultLlmProvider) {
    defaultLlmProvider = new GeminiLlmProvider();
  }
  return defaultLlmProvider;
}

export function setDefaultLlmProvider(provider: LlmProvider | null): void {
  defaultLlmProvider = provider;
}


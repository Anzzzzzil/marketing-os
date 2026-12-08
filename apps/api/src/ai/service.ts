/**
 * Runs every AI request the same way:
 *   rate limit -> reserve budget (atomic) -> provider call with timeout ->
 *   schema validation -> settle with actual usage.
 * The result is always a draft generation. Nothing here creates content,
 * tasks or notifications; that only happens later, on a person's confirmation.
 */
import { z, type ZodType } from 'zod';
import {
  budgetMonth,
  can,
  estimateCost,
  remainingBudget,
  reservationFor,
  type AiFeature,
  type AiGeneration,
  type AiLanguage,
  type AiModelRole,
  type AiStatus,
  type DraftRequest,
  type VariationReview,
} from '@mos/shared';
import type { DataStore } from '../lib/types.ts';
import { AiBudgetError, AiUnavailableError } from '../lib/types.ts';
import type { WorkspaceContext } from '../auth/guard.ts';
import type { AiConfig } from './config.ts';
import { AiProviderError, type AiProvider } from './provider.ts';
import type { RateLimiter } from './rate-limiter.ts';
import { BASE_SYSTEM, LANGUAGE_INSTRUCTIONS } from './prompt.ts';

/** An error the routes turn into a safe HTTP response. */
export class AiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public retryAfterMs?: number,
    public generationId?: string,
  ) {
    super(message);
  }
}

export interface AiRunRequest<T> {
  feature: AiFeature;
  modelRole: AiModelRole;
  language: AiLanguage | null;
  /** Short, non-sensitive description stored with the generation. */
  inputSummary: string;
  /** Feature-specific instructions (server-written, not user text). */
  instructions: string;
  /** The user/workspace data, already wrapped with dataBlock(). */
  prompt: string;
  schema: ZodType<T>;
  maxTokens: number;
  /** Optional review flags computed from the validated output (M2+). */
  flags?: (output: T) => unknown[];
  /** M2: per-variation review records built from the validated output. */
  review?: (output: T) => VariationReview[];
  /** M2: the cleaned request, stored for regeneration. */
  request?: DraftRequest;
  /** M2: the generation this regenerates. */
  parentId?: string | null;
}

/**
 * JSON Schema keywords the structured-output API doesn't accept. They are
 * moved into the field's description for the model; the server's zod schema
 * still enforces them on every answer.
 */
const UNSUPPORTED_KEYWORDS: Record<string, (v: unknown) => string> = {
  minLength: (v) => `at least ${v} characters`,
  maxLength: (v) => `at most ${v} characters`,
  minimum: (v) => `minimum ${v}`,
  maximum: (v) => `maximum ${v}`,
  exclusiveMinimum: (v) => `greater than ${v}`,
  exclusiveMaximum: (v) => `less than ${v}`,
  multipleOf: (v) => `a multiple of ${v}`,
  minItems: (v) => `at least ${v} items`,
  maxItems: (v) => `at most ${v} items`,
  pattern: (v) => `matching ${v}`,
  format: (v) => `format ${v}`,
};

/** JSON schema for structured output: objects closed, no $schema key. */
export function toOutputSchema(schema: ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { target: 'draft-7', io: 'output' }) as Record<string, unknown>;
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== 'object') return node;
    const out: Record<string, unknown> = {};
    const notes: string[] = [];
    const isSchema = 'type' in node || 'enum' in node || 'anyOf' in node || 'const' in node;
    for (const [k, v] of Object.entries(node)) {
      if (k === '$schema') continue;
      if (isSchema && UNSUPPORTED_KEYWORDS[k] && typeof v !== 'object') {
        notes.push(UNSUPPORTED_KEYWORDS[k](v));
        continue;
      }
      out[k] = k === 'properties' && v && typeof v === 'object'
        ? Object.fromEntries(Object.entries(v).map(([name, child]) => [name, walk(child)]))
        : walk(v);
    }
    if (notes.length) out.description = [out.description, `(${notes.join(', ')})`].filter(Boolean).join(' ');
    if (out.type === 'object') out.additionalProperties = false;
    return out;
  };
  return walk(json) as Record<string, unknown>;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new AiProviderError('timeout', 'Claude took too long to answer.', true)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

const PROVIDER_HTTP: Record<string, [number, string]> = {
  timeout: [504, 'Claude took too long to answer. Nothing was saved; please try again.'],
  network: [503, "Couldn't reach Claude. Please try again shortly."],
  rate_limited: [503, 'Claude is busy right now. Please try again in a minute.'],
  overloaded: [503, 'Claude is temporarily unavailable. Please try again shortly.'],
  not_configured: [503, 'The AI service is not configured correctly. Ask an admin to check the API key.'],
  bad_request: [502, 'Claude could not handle this request.'],
  refused: [422, 'Claude declined to write this. Try rephrasing the request.'],
  invalid_output: [502, "Claude's answer didn't match the expected format, so it wasn't saved. Please try again."],
};

export class AiService {
  constructor(
    private store: DataStore,
    private config: AiConfig,
    private provider: AiProvider,
    private limiter: RateLimiter,
  ) {}

  get mode() {
    return this.provider.mode;
  }

  async status(ctx: WorkspaceContext): Promise<AiStatus> {
    const b = await this.store.aiBudget(ctx.workspaceId, this.config.defaultMonthlyBudget, ctx);
    const models = this.config.models;
    return {
      mode: this.provider.mode,
      models,
      month: budgetMonth(Date.now(), ctx.timezone),
      budget: { ...b, remainingTokens: remainingBudget(b) },
      rateLimitPerMinute: this.config.rateLimitPerMinute,
      pricing: Object.fromEntries(Object.values(models).map((m) => [m, this.config.pricing[m] ?? null])),
      canManage: can(ctx.role, 'ai:manage'),
    };
  }

  async run<T>(ctx: WorkspaceContext, req: AiRunRequest<T>): Promise<AiGeneration> {
    // 1. Rate limit per person per workspace (in memory; see RateLimiter).
    const limit = await this.limiter.consume(`${ctx.workspaceId}:${ctx.userId}`);
    if (!limit.allowed) {
      throw new AiError(429, 'rate_limited', 'Too many AI requests. Please wait a moment and try again.', limit.retryAfterMs);
    }

    const model = this.config.models[req.modelRole];
    const language = req.language ? `${LANGUAGE_INSTRUCTIONS[req.language]}\n` : '';
    const system = `${BASE_SYSTEM}\n\n${language}${req.instructions}`;
    const reserve = reservationFor(system + req.prompt, req.maxTokens);

    // 2. Reserve budget atomically. The actor is the verified session user.
    let generationId: string;
    try {
      generationId = await this.store.aiReserve({
        workspaceId: ctx.workspaceId,
        actorId: ctx.userId,
        feature: req.feature,
        model: this.provider.mode === 'demo' ? `demo:${model}` : model,
        language: req.language,
        inputSummary: req.inputSummary,
        tokens: reserve,
        defaultBudget: this.config.defaultMonthlyBudget,
        request: req.request ?? null,
        parentId: req.parentId ?? null,
      });
    } catch (err) {
      if (err instanceof AiBudgetError) throw new AiError(429, 'budget_exhausted', err.message);
      if (err instanceof AiUnavailableError) throw new AiError(503, 'ai_unavailable', err.message);
      const code = (err as { statusCode?: number }).statusCode;
      if (code === 403) throw new AiError(403, 'forbidden', 'Only the person who generated this, or a manager, can regenerate it.');
      if (code === 404) throw new AiError(404, 'not_found', 'AI draft not found.');
      throw err;
    }

    const price = this.config.pricing[model] ?? null;
    const settleFailed = async (error: string, usage: { inputTokens: number; outputTokens: number } | undefined, uncertain: boolean) => {
      await this.store.aiSettle({
        generationId, workspaceId: ctx.workspaceId, status: 'failed',
        inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0, usageUncertain: uncertain,
        output: null, flags: [], cost: usage && this.provider.mode === 'live' ? estimateCost(usage, price) : null,
        currency: price?.currency ?? null, pricing: price, error,
      });
    };

    // 3. Call the provider with a hard timeout.
    let result;
    try {
      result = await withTimeout(
        this.provider.generate({
          model, system, prompt: req.prompt, jsonSchema: toOutputSchema(req.schema),
          maxTokens: req.maxTokens, timeoutMs: this.config.timeoutMs, feature: req.feature,
        }),
        this.config.timeoutMs + 2000,
      );
    } catch (err) {
      const e = err instanceof AiProviderError ? err : new AiProviderError('network', 'Unexpected AI error.', true);
      // Unsent failures release the reservation; sent ones without known usage keep it.
      const uncertain = e.sent && !e.usage;
      await settleFailed(e.message, e.usage, uncertain);
      const [status, message] = PROVIDER_HTTP[e.kind] ?? [502, 'The AI request failed.'];
      throw new AiError(status, `ai_${e.kind}`, message, undefined, generationId);
    }

    // 4. Validate the answer against the feature's schema.
    const parsed = req.schema.safeParse(result.data);
    if (!parsed.success) {
      await settleFailed('The answer did not match the expected format.', result.usage, false);
      const [status, message] = PROVIDER_HTTP.invalid_output!;
      throw new AiError(status, 'ai_invalid_output', message, undefined, generationId);
    }

    // 5. Settle with actual usage and save the draft.
    const flags = req.flags ? req.flags(parsed.data) : [];
    const review = req.review ? req.review(parsed.data) : [];
    await this.store.aiSettle({
      generationId, workspaceId: ctx.workspaceId, status: 'draft',
      inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens, usageUncertain: false,
      output: parsed.data, flags, review,
      cost: this.provider.mode === 'live' ? estimateCost(result.usage, price) : null,
      currency: this.provider.mode === 'live' ? (price?.currency ?? null) : null,
      pricing: this.provider.mode === 'live' ? price : null, error: null,
    });
    const saved = await this.store.getGeneration(ctx.workspaceId, generationId, ctx);
    if (!saved) throw new AiError(500, 'internal_error', 'The draft was saved but could not be loaded.');
    return saved;
  }
}

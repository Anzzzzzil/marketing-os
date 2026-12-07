import { z } from 'zod';
import type { AiModelRole, ModelPrice } from '@mos/shared';
import type { Env } from '../env.ts';

/**
 * Official model prices are server configuration. Managers can see them but
 * cannot change them. Checked against Anthropic's published pricing on the
 * date below; override with AI_PRICING_JSON when prices change.
 */
export const DEFAULT_PRICING: Record<string, ModelPrice> = {
  'claude-sonnet-5-5': { inputPerMTok: 2, outputPerMTok: 10, currency: 'USD', checkedAt: '2026-12-07' },
  'claude-opus-5-5': { inputPerMTok: 4, outputPerMTok: 20, currency: 'USD', checkedAt: '2026-12-07' },
};

const PriceSchema = z.object({
  inputPerMTok: z.number().min(0).max(10_000),
  outputPerMTok: z.number().min(0).max(10_000),
  currency: z.string().trim().min(3).max(3),
  checkedAt: z.string().trim().min(4).max(30),
});

export interface AiConfig {
  provider: 'anthropic' | 'demo';
  apiKey: string | undefined;
  models: Record<AiModelRole, string>;
  pricing: Record<string, ModelPrice>;
  defaultMonthlyBudget: number;
  rateLimitPerMinute: number;
  timeoutMs: number;
}

export function aiConfigFrom(env: Env): AiConfig {
  let pricing = { ...DEFAULT_PRICING };
  if (env.AI_PRICING_JSON) {
    let raw: unknown;
    try {
      raw = JSON.parse(env.AI_PRICING_JSON);
    } catch {
      throw new Error('AI_PRICING_JSON is not valid JSON.');
    }
    const parsed = z.record(z.string().min(1).max(100), PriceSchema).safeParse(raw);
    if (!parsed.success) throw new Error(`AI_PRICING_JSON is invalid: ${parsed.error.issues[0]?.message}`);
    pricing = { ...pricing, ...parsed.data };
  }
  const provider = env.AI_PROVIDER === 'demo' ? 'demo' : env.AI_PROVIDER === 'anthropic' || env.ANTHROPIC_API_KEY ? 'anthropic' : 'demo';
  return {
    provider,
    apiKey: env.ANTHROPIC_API_KEY,
    models: { draft: env.ANTHROPIC_MODEL_DRAFT, strategy: env.ANTHROPIC_MODEL_STRATEGY },
    pricing,
    defaultMonthlyBudget: env.AI_DEFAULT_MONTHLY_TOKEN_BUDGET,
    rateLimitPerMinute: env.AI_RATE_LIMIT_PER_MINUTE,
    timeoutMs: env.AI_TIMEOUT_MS,
  };
}

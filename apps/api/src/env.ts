import { z } from 'zod';

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    API_PORT: z.coerce.number().int().positive().default(8787),
    WEB_ORIGIN: z.string().url().default('http://localhost:5173'),
    DEMO_MODE: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    SUPABASE_URL: z.string().url().optional(),
    SUPABASE_ANON_KEY: z.string().min(1).optional(),
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).optional(),
    TOKEN_ENCRYPTION_KEY: z.string().min(32).optional(),
    // --- Claude assistant (server-side only; never VITE_) -------------------
    ANTHROPIC_API_KEY: z.string().min(20).optional(),
    /** auto = Anthropic when a key is set, otherwise demo. */
    AI_PROVIDER: z.enum(['auto', 'anthropic', 'demo']).default('auto'),
    ANTHROPIC_MODEL_DRAFT: z.string().min(3).max(100).default('claude-sonnet-5-5'),
    ANTHROPIC_MODEL_STRATEGY: z.string().min(3).max(100).default('claude-opus-5-5'),
    AI_DEFAULT_MONTHLY_TOKEN_BUDGET: z.coerce.number().int().min(0).max(1_000_000_000).default(2_000_000),
    AI_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(600).default(10),
    AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(600_000).default(60_000),
    /** Optional JSON overriding model prices: {"model-id": {"inputPerMTok":2,"outputPerMTok":10,"currency":"USD","checkedAt":"2026-12-07"}} */
    AI_PRICING_JSON: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && env.DEMO_MODE) {
      ctx.addIssue({ code: 'custom', path: ['DEMO_MODE'], message: 'Demo mode must be off in production.' });
    }
    if (env.AI_PROVIDER === 'anthropic' && !env.ANTHROPIC_API_KEY) {
      ctx.addIssue({ code: 'custom', path: ['ANTHROPIC_API_KEY'], message: 'AI_PROVIDER=anthropic needs ANTHROPIC_API_KEY.' });
    }
    if (!env.DEMO_MODE && (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY)) {
      ctx.addIssue({
        code: 'custom',
        path: ['SUPABASE_URL'],
        message: 'SUPABASE_URL and SUPABASE_ANON_KEY are required when DEMO_MODE=false.',
      });
    }
  });

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  // Treat empty strings from .env placeholders as "not set".
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v !== ''));
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}

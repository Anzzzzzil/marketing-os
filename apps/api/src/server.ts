import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { MAX_MEDIA_BYTES } from '@mos/shared';
import type { Env } from './env.ts';
import type { DataStore } from './lib/types.ts';
import { createDemoStore } from './lib/demo-store.ts';
import { createSupabaseStore } from './lib/supabase-store.ts';
import { registerRoutes } from './routes/index.ts';
import { aiConfigFrom } from './ai/config.ts';
import { AiService } from './ai/service.ts';
import { AnthropicProvider } from './ai/anthropic-provider.ts';
import { DemoProvider } from './ai/demo-provider.ts';
import { InMemoryRateLimiter, type RateLimiter } from './ai/rate-limiter.ts';
import type { AiProvider } from './ai/provider.ts';

/** Test hooks: swap the AI provider or rate limiter. */
export interface ServerOptions {
  aiProvider?: AiProvider;
  rateLimiter?: RateLimiter;
}

/** Database error codes raised by our triggers and policies, mapped to HTTP. */
const DB_ERRORS: Record<string, { status: number; error: string }> = {
  '42501': { status: 403, error: 'forbidden' }, // insufficient privilege / RLS
  '22023': { status: 400, error: 'invalid_request' }, // invalid workflow move
  '23514': { status: 400, error: 'invalid_request' }, // check constraint
  PGRST116: { status: 404, error: 'not_found' }, // no row (hidden by RLS)
  P0002: { status: 404, error: 'not_found' }, // raised "not found"
  '23503': { status: 409, error: 'conflict' }, // still referenced elsewhere
};

export async function buildServer(env: Env, store?: DataStore, options: ServerOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      env.NODE_ENV === 'test'
        ? false
        : {
            level: env.NODE_ENV === 'production' ? 'info' : 'debug',
            // Never log credentials.
            redact: ['req.headers.authorization', 'req.headers["x-api-key"]', 'req.headers.cookie'],
          },
    bodyLimit: 1_000_000,
  });

  await app.register(cors, {
    origin: env.WEB_ORIGIN,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
  });
  // Global ceiling; each upload route sets its own lower limit where needed.
  await app.register(multipart, { limits: { fileSize: MAX_MEDIA_BYTES, files: 1, fields: 5 } });

  const dataStore =
    store ??
    (env.DEMO_MODE
      ? createDemoStore()
      : createSupabaseStore(env.SUPABASE_URL as string, env.SUPABASE_ANON_KEY as string, env.SUPABASE_SERVICE_ROLE_KEY));

  const aiConfig = aiConfigFrom(env);
  const provider =
    options.aiProvider ?? (aiConfig.provider === 'anthropic' && aiConfig.apiKey ? new AnthropicProvider(aiConfig.apiKey) : new DemoProvider());
  const ai = new AiService(dataStore, aiConfig, provider, options.rateLimiter ?? new InMemoryRateLimiter(aiConfig.rateLimitPerMinute));

  await registerRoutes(app, dataStore, { demoMode: env.DEMO_MODE, ai });

  app.setErrorHandler((error: FastifyError & { dbCode?: string }, req, reply) => {
    const mapped = error.dbCode ? DB_ERRORS[error.dbCode] : undefined;
    if (mapped) {
      return reply.code(mapped.status).send({ error: mapped.error, message: error.message });
    }
    if (error.statusCode && error.statusCode < 500) {
      // Framework errors such as malformed JSON or an oversized upload.
      return reply.code(error.statusCode).send({ error: 'invalid_request', message: error.message });
    }
    req.log.error({ err: error }, 'request failed');
    // Never leak internals to the client.
    return reply.code(500).send({ error: 'internal_error', message: 'Something went wrong. It has been logged.' });
  });

  return app;
}

import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import type { Env } from './env.ts';
import type { DataStore } from './lib/types.ts';
import { createDemoStore } from './lib/demo-store.ts';
import { createSupabaseStore } from './lib/supabase-store.ts';
import { registerRoutes } from './routes/index.ts';

export async function buildServer(env: Env, store?: DataStore): Promise<FastifyInstance> {
  const app = Fastify({
    logger: env.NODE_ENV === 'test' ? false : { level: env.NODE_ENV === 'production' ? 'info' : 'debug' },
    bodyLimit: 1_000_000,
  });

  await app.register(cors, { origin: env.WEB_ORIGIN, credentials: true });

  const dataStore =
    store ??
    (env.DEMO_MODE
      ? createDemoStore()
      : createSupabaseStore(env.SUPABASE_URL as string, env.SUPABASE_ANON_KEY as string));

  await registerRoutes(app, dataStore, { demoMode: env.DEMO_MODE });

  app.setErrorHandler((error, req, reply) => {
    req.log.error({ err: error }, 'request failed');
    // Never leak internals to the client.
    reply.code(500).send({ error: 'internal_error', message: 'Something went wrong. It has been logged.' });
  });

  return app;
}

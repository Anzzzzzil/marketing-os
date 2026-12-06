import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../../api/src/server.ts';
import { loadEnv } from '../../api/src/env.ts';
import { createDemoStore } from '../../api/src/lib/demo-store.ts';

/**
 * The UI tests talk to the real API code (demo store, fresh per test) through
 * an in-process fetch adapter - no network, no mocks of business rules.
 */
let api: FastifyInstance;

beforeEach(async () => {
  api = await buildServer(loadEnv({ NODE_ENV: 'test', DEMO_MODE: 'true' }), createDemoStore());
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost');
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const res = await api.inject({
      method: (init?.method ?? 'GET') as 'GET',
      url: url.pathname + url.search,
      headers,
      payload: typeof init?.body === 'string' ? init.body : undefined,
    });
    const body = res.statusCode === 204 ? null : new Uint8Array(res.rawPayload);
    const outHeaders = Object.entries(res.headers).map(([k, v]) => [k, String(v)] as [string, string]);
    return new Response(body, { status: res.statusCode, headers: outHeaders });
  }) as typeof fetch;
});

afterEach(async () => {
  cleanup();
  window.sessionStorage.clear();
  await api.close();
});

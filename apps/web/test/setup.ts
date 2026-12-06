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
    let payload: string | Buffer | undefined = typeof init?.body === 'string' ? init.body : undefined;
    if (init?.body instanceof FormData) {
      // Encode uploads as multipart by hand (works with jsdom's FormData and File).
      const boundary = '----mostest';
      const chunks: Buffer[] = [];
      for (const [name, value] of init.body.entries()) {
        if (typeof value === 'string') {
          chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
        } else {
          const data = Buffer.from(
            typeof value.arrayBuffer === 'function'
              ? await value.arrayBuffer()
              : await new Promise<ArrayBuffer>((resolve) => {
                  const reader = new FileReader();
                  reader.onload = () => resolve(reader.result as ArrayBuffer);
                  reader.readAsArrayBuffer(value);
                }),
          );
          chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${value.name}"\r\nContent-Type: ${value.type}\r\n\r\n`), data, Buffer.from('\r\n'));
        }
      }
      chunks.push(Buffer.from(`--${boundary}--\r\n`));
      payload = Buffer.concat(chunks);
      headers['content-type'] = `multipart/form-data; boundary=${boundary}`;
    }
    const res = await api.inject({
      method: (init?.method ?? 'GET') as 'GET',
      url: url.pathname + url.search,
      headers,
      payload,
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

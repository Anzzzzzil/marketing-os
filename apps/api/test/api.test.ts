import { beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server.ts';
import { loadEnv } from '../src/env.ts';
import { createDemoStore } from '../src/lib/demo-store.ts';

let app: FastifyInstance;
let store: ReturnType<typeof createDemoStore>;

beforeEach(async () => {
  store = createDemoStore();
  app = await buildServer(loadEnv({ NODE_ENV: 'test', DEMO_MODE: 'true' }), store);
});

const as = (user: string) => ({ 'x-demo-user': user });

describe('environment', () => {
  it('refuses demo mode in production', () => {
    expect(() => loadEnv({ NODE_ENV: 'production', DEMO_MODE: 'true' })).toThrow(/Demo mode must be off/);
  });

  it('requires Supabase settings when demo mode is off', () => {
    expect(() => loadEnv({ DEMO_MODE: 'false' })).toThrow(/SUPABASE_URL/);
  });
});

describe('API', () => {
  it('reports health', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.json()).toEqual({ ok: true, mode: 'demo' });
  });

  it('rejects requests without a session', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/me' });
    expect(res.statusCode).toBe(401);
  });

  it('hides workspaces the user does not belong to', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/workspaces/ws-fable/tasks', headers: as('u-designer') });
    expect(res.statusCode).toBe(404);
  });

  it('returns only their own tasks to a team member', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/workspaces/ws-simplex/tasks', headers: as('u-editor') });
    const ids = res.json().tasks.map((t: { id: string }) => t.id);
    expect(ids.sort()).toEqual(['t1', 't4']);
  });

  it('returns every task to a manager', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/workspaces/ws-simplex/tasks', headers: as('u-manager') });
    expect(res.json().tasks).toHaveLength(4);
  });

  it('forbids a viewer from listing tasks', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/workspaces/ws-simplex/tasks', headers: as('u-viewer') });
    expect(res.statusCode).toBe(403);
  });

  it('lets the assignee submit work and records it in the audit log', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/workspaces/ws-simplex/tasks/t1/status',
      headers: as('u-editor'),
      payload: { status: 'submitted' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().task.status).toBe('submitted');
    expect(store.auditLog).toHaveLength(1);
    expect(store.auditLog[0]).toMatchObject({ action: 'task.status_changed', actorId: 'u-editor' });
  });

  it('stops an assignee approving their own work', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/workspaces/ws-simplex/tasks/t2/status',
      headers: as('u-designer'),
      payload: { status: 'approved' },
    });
    expect(res.statusCode).toBe(403);
    expect(store.auditLog).toHaveLength(0);
  });

  it("treats another member's task as not found", async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/workspaces/ws-simplex/tasks/t1/status',
      headers: as('u-designer'),
      payload: { status: 'submitted' },
    });
    expect(res.statusCode).toBe(404);
  });

  it('lets the manager approve submitted work', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/workspaces/ws-simplex/tasks/t2/status',
      headers: as('u-manager'),
      payload: { status: 'approved' },
    });
    expect(res.statusCode).toBe(200);
  });

  it('rejects an invalid status value', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/workspaces/ws-simplex/tasks/t1/status',
      headers: as('u-editor'),
      payload: { status: 'published' },
    });
    expect(res.statusCode).toBe(400);
  });
});

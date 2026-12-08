import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { INLINE_PREVIEW_TYPES } from '@mos/shared';
import type { DataStore } from '../lib/types.ts';
import type { DemoStore } from '../lib/demo-store.ts';
import { makeGuards } from '../auth/guard.ts';
import { registerTaskRoutes } from './tasks.ts';
import { registerContentRoutes } from './content.ts';
import { registerMediaRoutes } from './media.ts';
import { registerTargetRoutes } from './targets.ts';
import { registerAiRoutes } from './ai.ts';
import { registerAiDraftRoutes } from './ai-drafts.ts';
import type { AiService } from '../ai/service.ts';
import { parse } from './http.ts';

export async function registerRoutes(app: FastifyInstance, store: DataStore, opts: { demoMode: boolean; ai: AiService }) {
  const guards = makeGuards(store, opts);
  const { requireUser, requireWorkspace } = guards;

  app.get('/api/health', async () => ({ ok: true, mode: opts.demoMode ? 'demo' : 'supabase' }));

  app.get('/api/me', { preHandler: requireUser }, async (req) => {
    const auth = req.auth!;
    return { userId: auth.userId, memberships: await store.memberships(auth.userId, auth.token) };
  });

  await registerTaskRoutes(app, store, guards);
  await registerContentRoutes(app, store, guards);
  await registerMediaRoutes(app, store, guards);
  await registerTargetRoutes(app, store, guards, opts);
  await registerAiRoutes(app, store, guards, opts.ai);
  await registerAiDraftRoutes(app, store, guards, opts.ai);

  // --- Notifications (always your own) ----------------------------------------
  const base = '/api/workspaces/:workspaceId';
  app.get(`${base}/notifications`, { preHandler: [requireUser, requireWorkspace()] }, async (req) => {
    const ctx = req.workspace!;
    const notifications = await store.notifications(ctx.workspaceId, ctx);
    return { notifications, unread: notifications.filter((n) => !n.readAt).length };
  });

  const ReadBody = z.object({ ids: z.array(z.string().min(1).max(64)).max(200).optional() });
  app.post(`${base}/notifications/read`, { preHandler: [requireUser, requireWorkspace()] }, async (req, reply) => {
    const body = parse(ReadBody, req.body ?? {}, reply);
    if (!body) return;
    const ctx = req.workspace!;
    await store.markNotificationsRead(ctx.workspaceId, body.ids ?? 'all', ctx);
    return reply.code(204).send();
  });

  // --- Demo-only file downloads (single-use, 60-second tokens) -----------------
  if (opts.demoMode && 'readFileByToken' in store) {
    const demo = store as DemoStore;
    app.get('/api/files/:token', async (req, reply) => {
      const { token } = req.params as { token: string };
      const file = demo.readFileByToken(token);
      if (!file) return reply.code(404).send({ error: 'not_found', message: 'This download link has expired.' });
      const inline = INLINE_PREVIEW_TYPES.has(file.mimeType);
      const safeName = encodeURIComponent(file.name);
      return reply
        .header('Content-Type', file.mimeType)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'")
        .header('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${safeName}`)
        .send(file.data);
    });
  }
}

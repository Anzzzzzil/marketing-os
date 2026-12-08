/**
 * Brand profile and Claude assistant routes (Phase 5 M1).
 * Every route checks sign-in, workspace membership and permission first; in
 * Supabase mode the database enforces the same rules again.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AI_LANGUAGES,
  AiSettingsSchema,
  BrandProfileSchema,
  GenerationListQuerySchema,
  RejectGenerationSchema,
  can,
  type BrandProfile,
} from '@mos/shared';
import type { DataStore } from '../lib/types.ts';
import type { Guards, WorkspaceContext } from '../auth/guard.ts';
import { AiError, type AiService } from '../ai/service.ts';
import { forbidden, notFound, parse } from './http.ts';

type G = { Params: Record<string, string>; Querystring: Record<string, string> };

export function sendAiError(reply: FastifyReply, err: unknown) {
  if (!(err instanceof AiError)) throw err;
  if (err.retryAfterMs) reply.header('Retry-After', Math.ceil(err.retryAfterMs / 1000));
  return reply.code(err.status).send({ error: err.code, message: err.message, generationId: err.generationId });
}

const TestSchema = z.object({ language: z.enum(AI_LANGUAGES).default('en') });
const TestOutput = z.object({ ok: z.boolean(), message: z.string().max(300) });

export async function registerAiRoutes(app: FastifyInstance, store: DataStore, guards: Guards, ai: AiService) {
  const { requireUser, requireWorkspace } = guards;
  const base = '/api/workspaces/:workspaceId';
  const member = [requireUser, requireWorkspace()];
  const aiUsers = [requireUser, requireWorkspace('ai:use', 'ai:manage')];
  const aiManagers = [requireUser, requireWorkspace('ai:manage')];
  const audit = (ctx: WorkspaceContext, action: string, entity: string, entityId: string, detail?: Record<string, unknown>) =>
    store.audit({ workspaceId: ctx.workspaceId, actorId: ctx.userId, action, entity, entityId, detail, at: new Date().toISOString() });

  // --- Brand profile ---------------------------------------------------------
  app.get<G>(`${base}/brand-profile`, { preHandler: member }, async (req) => {
    const ctx = req.workspace!;
    const saved = await store.getBrandProfile(ctx.workspaceId, ctx);
    const profile: BrandProfile = saved ?? {
      id: null, workspaceId: ctx.workspaceId, name: ctx.workspaceName, voice: '', languages: ['en'], targetAudience: '',
      products: [], approvedFacts: [], prohibitedClaims: [], approvedCtas: [], hashtags: [], updatedBy: null, updatedAt: null,
    };
    return { profile, canEdit: can(ctx.role, 'brand:edit') };
  });

  app.put<G>(`${base}/brand-profile`, { preHandler: [requireUser, requireWorkspace('brand:edit')] }, async (req, reply) => {
    const input = parse(BrandProfileSchema, req.body, reply);
    if (!input) return;
    const ctx = req.workspace!;
    const profile = await store.saveBrandProfile(ctx.workspaceId, input, ctx);
    await audit(ctx, 'brand_profile.updated', 'brand_profile', profile.id ?? ctx.workspaceId);
    return { profile, canEdit: true };
  });

  // --- AI status, settings and usage -----------------------------------------
  app.get<G>(`${base}/ai/status`, { preHandler: aiUsers }, async (req) => ai.status(req.workspace!));

  app.put<G>(`${base}/ai/settings`, { preHandler: aiManagers }, async (req, reply) => {
    const input = parse(AiSettingsSchema, req.body, reply);
    if (!input) return;
    const ctx = req.workspace!;
    await store.updateAiSettings(ctx.workspaceId, input, ctx);
    await audit(ctx, 'ai_settings.updated', 'ai_settings', ctx.workspaceId, { monthlyTokenBudget: input.monthlyTokenBudget });
    return ai.status(ctx);
  });

  app.get<G>(`${base}/ai/usage`, { preHandler: aiManagers }, async (req) => {
    const ctx = req.workspace!;
    const [rows, members] = await Promise.all([store.aiUsage(ctx.workspaceId, ctx), store.members(ctx.workspaceId, ctx)]);
    return {
      usage: rows.map((r) => ({ ...r, userName: members.find((m) => m.userId === r.userId)?.name ?? 'Former member' })),
      status: await ai.status(ctx),
    };
  });

  /** Managers can check the AI connection. It uses a few tokens of the budget. */
  app.post<G>(`${base}/ai/test`, { preHandler: aiManagers }, async (req, reply) => {
    const body = parse(TestSchema, req.body ?? {}, reply);
    if (!body) return;
    try {
      const generation = await ai.run(req.workspace!, {
        feature: 'connection_test', modelRole: 'draft', language: body.language, inputSummary: 'Connection test',
        instructions: 'Reply with ok=true and one short sentence confirming you can help with marketing drafts.',
        prompt: 'Connection test.', schema: TestOutput, maxTokens: 200,
      });
      return reply.code(201).send({ generation });
    } catch (err) {
      return sendAiError(reply, err);
    }
  });

  // --- Generations -------------------------------------------------------------
  app.get<G>(`${base}/ai/generations`, { preHandler: aiUsers }, async (req, reply) => {
    const q = parse(GenerationListQuerySchema, req.query ?? {}, reply);
    if (!q) return;
    const ctx = req.workspace!;
    const seesAll = can(ctx.role, 'ai:manage');
    const list = (await store.listGenerations(ctx.workspaceId, ctx)).filter(
      (g) =>
        (seesAll || g.createdBy === ctx.userId) &&
        (!q.feature || g.feature === q.feature) &&
        (!q.status || g.status === q.status) &&
        (!q.contentId || g.request?.contentId === q.contentId || g.appliedRefs?.contentId === q.contentId),
    );
    return { generations: list };
  });

  const loadGeneration = async (req: FastifyRequest<G>, reply: FastifyReply) => {
    const ctx = req.workspace!;
    const id = req.params.generationId ?? '';
    const g = id && id.length <= 64 ? await store.getGeneration(ctx.workspaceId, id, ctx) : null;
    if (!g || (g.createdBy !== ctx.userId && !can(ctx.role, 'ai:manage'))) {
      notFound(reply, 'AI draft');
      return undefined;
    }
    return { ctx, g };
  };

  app.get<G>(`${base}/ai/generations/:generationId`, { preHandler: aiUsers }, async (req, reply) => {
    const loaded = await loadGeneration(req, reply);
    return loaded ? { generation: loaded.g } : undefined;
  });

  app.post<G>(`${base}/ai/generations/:generationId/reject`, { preHandler: aiUsers }, async (req, reply) => {
    const body = parse(RejectGenerationSchema, req.body ?? {}, reply);
    if (!body) return;
    const loaded = await loadGeneration(req, reply);
    if (!loaded) return;
    const { ctx, g } = loaded;
    const own = g.createdBy === ctx.userId && can(ctx.role, 'ai:use');
    if (!own && !can(ctx.role, 'ai:manage')) return forbidden(reply, 'Only the person who generated this, or a manager, can reject it.');
    if (g.status !== 'draft') return reply.code(409).send({ error: 'conflict', message: 'Only drafts can be rejected.' });
    await store.rejectGeneration(g, body.note, ctx);
    await audit(ctx, 'ai_generation.rejected', 'ai_generation', g.id);
    return { generation: await store.getGeneration(ctx.workspaceId, g.id, ctx) };
  });
}

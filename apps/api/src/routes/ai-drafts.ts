/**
 * AI content drafting routes (Phase 5 M2).
 *
 *   POST  /ai/drafts                          generate (ai:use)
 *   POST  /ai/generations/:id/regenerate      new linked draft (creator or manager)
 *   PATCH /ai/generations/:id                 save edits (creator only, drafts only)
 *   POST  /ai/generations/:id/acknowledge     confirm the current flags of one variation
 *   POST  /ai/generations/:id/apply           copy the stored, reviewed text into a Draft
 *
 * The client never sends draft text to Apply: the server uses the stored
 * review record, checks the reviewed hash and the caller's acknowledgement,
 * and writes a Draft in one transaction. Nothing is published, scheduled,
 * assigned or notified. Every check is repeated in the database.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  AcknowledgeFlagsSchema,
  ApplyDraftSchema,
  DraftRequestSchema,
  EditDraftSchema,
  RegenerateSchema,
  can,
  canEditContent,
  currentOutput,
  draftOutputSchema,
  variationCount,
  type AiGeneration,
  type DraftRequest,
} from '@mos/shared';
import type { DataStore } from '../lib/types.ts';
import { AiDraftError } from '../lib/types.ts';
import type { Guards, WorkspaceContext } from '../auth/guard.ts';
import type { AiService } from '../ai/service.ts';
import { ContextNotFoundError, emptyBrand, loadDraftContext } from '../ai/context.ts';
import { draftRun } from '../ai/drafts.ts';
import { allFlags, buildReview } from '../ai/review.ts';
import { forbidden, notFound, parse } from './http.ts';
import { sendAiError } from './ai.ts';

type G = { Params: Record<string, string>; Querystring: Record<string, string> };

/** Map store and database refusals to safe HTTP responses. */
function sendDraftError(reply: FastifyReply, err: unknown) {
  if (err instanceof AiDraftError) return reply.code(err.status).send({ error: err.code, message: err.message });
  if (err instanceof ContextNotFoundError) return notFound(reply, err.what);
  const code = (err as { statusCode?: number }).statusCode;
  if (code === 403) return forbidden(reply, (err as Error).message);
  if (code === 404) return notFound(reply, 'AI draft');
  return sendAiError(reply, err);
}

export async function registerAiDraftRoutes(app: FastifyInstance, store: DataStore, guards: Guards, ai: AiService) {
  const { requireUser, requireWorkspace } = guards;
  const base = '/api/workspaces/:workspaceId';
  const aiUsers = [requireUser, requireWorkspace('ai:use')];

  const isManager = (ctx: WorkspaceContext) => can(ctx.role, 'ai:manage');
  const isCreator = (ctx: WorkspaceContext, g: AiGeneration) => g.createdBy === ctx.userId && can(ctx.role, 'ai:use');

  /** Load a drafting generation the caller may see (own, or any for managers). */
  const load = async (req: FastifyRequest<G>, reply: FastifyReply) => {
    const ctx = req.workspace!;
    const id = req.params.generationId ?? '';
    const g = id && id.length <= 64 ? await store.getGeneration(ctx.workspaceId, id, ctx) : null;
    if (!g || !g.request || (g.createdBy !== ctx.userId && !isManager(ctx))) {
      notFound(reply, 'AI draft');
      return undefined;
    }
    return { ctx, g, request: g.request };
  };

  const fresh = (ctx: WorkspaceContext, id: string) => store.getGeneration(ctx.workspaceId, id, ctx);

  // --- Generate ---------------------------------------------------------------
  app.post<G>(`${base}/ai/drafts`, { preHandler: aiUsers }, async (req, reply) => {
    const request = parse(DraftRequestSchema, req.body, reply);
    if (!request) return;
    const ctx = req.workspace!;
    try {
      const context = await loadDraftContext(store, ctx, request);
      const generation = await ai.run(ctx, draftRun(request, context));
      return reply.code(201).send({ generation });
    } catch (err) {
      return sendDraftError(reply, err);
    }
  });

  // --- Regenerate: a new, linked draft. The parent is left unchanged. ---------
  app.post<G>(`${base}/ai/generations/:generationId/regenerate`, { preHandler: aiUsers }, async (req, reply) => {
    const body = parse(RegenerateSchema, req.body ?? {}, reply);
    if (!body) return;
    const loaded = await load(req, reply);
    if (!loaded) return;
    const { ctx, g, request } = loaded;
    if (!isCreator(ctx, g) && !isManager(ctx)) return forbidden(reply, 'Only the person who generated this, or a manager, can regenerate it.');
    if (g.status === 'pending' || g.status === 'failed') {
      return reply.code(409).send({ error: 'not_draft', message: 'Only finished drafts can be regenerated. Start a new request instead.' });
    }
    const next: DraftRequest = { ...request, language: body.language ?? request.language, feedback: body.feedback };
    try {
      const context = await loadDraftContext(store, ctx, next);
      const generation = await ai.run(ctx, draftRun(next, context, { previous: currentOutput(g), parentId: g.id }));
      return reply.code(201).send({ generation });
    } catch (err) {
      return sendDraftError(reply, err);
    }
  });

  // --- Save edits: re-validated, re-reviewed; acknowledgements reset ----------
  app.patch<G>(`${base}/ai/generations/:generationId`, { preHandler: aiUsers }, async (req, reply) => {
    const body = parse(EditDraftSchema, req.body, reply);
    if (!body) return;
    const loaded = await load(req, reply);
    if (!loaded) return;
    const { ctx, g, request } = loaded;
    if (!isCreator(ctx, g)) return forbidden(reply, 'Only the person who generated this draft can edit it.');
    if (g.status !== 'draft') return reply.code(409).send({ error: 'not_draft', message: 'Only drafts can be edited.' });
    const expected = variationCount(currentOutput(g));
    const output = parse(draftOutputSchema(request.feature, Math.max(expected, 1)), body.output, reply);
    if (!output) return;
    if (variationCount(output) !== expected) {
      return reply.code(400).send({ error: 'invalid_request', message: 'Keep the same number of variations when editing.' });
    }
    const brand = (await store.getBrandProfile(ctx.workspaceId, ctx)) ?? emptyBrand(ctx);
    const review = buildReview(request, output, brand);
    try {
      await store.aiSaveEdit({ generationId: g.id, workspaceId: ctx.workspaceId, actorId: ctx.userId, output, review, flags: allFlags(review) });
    } catch (err) {
      return sendDraftError(reply, err);
    }
    return { generation: await fresh(ctx, g.id) };
  });

  // --- Acknowledge the current flags of one variation ------------------------
  app.post<G>(`${base}/ai/generations/:generationId/acknowledge`, { preHandler: aiUsers }, async (req, reply) => {
    const body = parse(AcknowledgeFlagsSchema, req.body, reply);
    if (!body) return;
    const loaded = await load(req, reply);
    if (!loaded) return;
    const { ctx, g } = loaded;
    if (!isCreator(ctx, g) && !isManager(ctx)) return forbidden(reply, 'Only the person who generated this, or a manager, can review it.');
    try {
      await store.aiAcknowledge(g, body, ctx);
    } catch (err) {
      return sendDraftError(reply, err);
    }
    return { generation: await fresh(ctx, g.id) };
  });

  // --- Use in Content Studio: a Draft only ------------------------------------
  app.post<G>(`${base}/ai/generations/:generationId/apply`, { preHandler: aiUsers }, async (req, reply) => {
    const body = parse(ApplyDraftSchema, req.body, reply);
    if (!body) return;
    const loaded = await load(req, reply);
    if (!loaded) return;
    const { ctx, g } = loaded;
    if (!isCreator(ctx, g) && !isManager(ctx)) return forbidden(reply, 'Only the person who generated this, or a manager, can use it.');

    // Early, readable refusals. The store and the database check all of this again.
    if (body.target === 'new_content') {
      if (!can(ctx.role, 'content:create')) {
        return forbidden(reply, 'Your role can copy AI drafts but not create content. Ask a content creator or manager to use it.');
      }
      if (body.campaignId && !(await store.getCampaign(ctx.workspaceId, body.campaignId, ctx))) return notFound(reply, 'Campaign');
    } else {
      const item = await store.getContent(ctx.workspaceId, body.contentId!, ctx);
      if (!item) return notFound(reply, 'Content');
      if (item.status !== 'draft') return sendDraftError(reply, new AiDraftError('content_not_draft'));
      const actor = { role: ctx.role, isOwner: item.ownerId === ctx.userId, isReviewer: item.reviewerId === ctx.userId };
      if (!canEditContent(item.status, actor)) return forbidden(reply, 'You cannot edit this content.');
    }
    try {
      const refs = await store.aiApply(g, body, ctx);
      return reply.code(201).send({ ...refs, generation: await fresh(ctx, g.id) });
    } catch (err) {
      return sendDraftError(reply, err);
    }
  });
}

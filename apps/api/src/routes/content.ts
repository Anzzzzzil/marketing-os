import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  CampaignCreateSchema,
  CampaignUpdateSchema,
  ContentCreateSchema,
  ContentListQuerySchema,
  ContentStatusSchema,
  ContentUpdateSchema,
  RescheduleSchema,
  VariantSchema,
  can,
  canEditContent,
  canReschedule,
  canSeeTask,
  checkContentTransition,
  readyToSchedule,
  readyToSubmit,
  type ContentActor,
  type ContentDetailResponse,
  type ContentItem,
  type MediaAsset,
  type MediaWithPreview,
  type Member,
} from '@mos/shared';
import type { DataStore } from '../lib/types.ts';
import type { Guards, WorkspaceContext } from '../auth/guard.ts';
import { forbidden, notFound, parse } from './http.ts';

type G = { Params: Record<string, string>; Querystring: Record<string, string> };
type Req = FastifyRequest<G>;

const CONTENT_ROLES = new Set(['super_admin', 'marketing_manager', 'content_creator']);

function actorFor(ctx: WorkspaceContext, item: Pick<ContentItem, 'ownerId' | 'reviewerId'>): ContentActor {
  return { role: ctx.role, isOwner: item.ownerId === ctx.userId, isReviewer: item.reviewerId === ctx.userId };
}

function checkContentPeople(members: Member[], people: { ownerId?: string | null; reviewerId?: string | null }): string | null {
  const byId = new Map(members.map((m) => [m.userId, m]));
  if (people.ownerId) {
    const m = byId.get(people.ownerId);
    if (!m) return 'The owner must be a member of this workspace.';
    if (!CONTENT_ROLES.has(m.role)) return `${m.name} can't own content. Pick a creator or a manager.`;
  }
  if (people.reviewerId) {
    const m = byId.get(people.reviewerId);
    if (!m) return 'The reviewer must be a member of this workspace.';
    if (m.role === 'viewer') return `${m.name} has view-only access and can't review content.`;
  }
  if (people.ownerId && people.ownerId === people.reviewerId) return 'The reviewer must be someone other than the owner.';
  return null;
}

export async function withPreviews(store: DataStore, assets: MediaAsset[], ctx: WorkspaceContext): Promise<MediaWithPreview[]> {
  const images = assets.filter((a) => a.kind === 'image');
  const urls = images.length ? await store.mediaUrls(images, ctx, { download: false }) : {};
  return assets.map((a) => ({ ...a, previewUrl: urls[a.id] ?? null }));
}

export async function registerContentRoutes(app: FastifyInstance, store: DataStore, guards: Guards) {
  const { requireUser, requireWorkspace } = guards;
  const base = '/api/workspaces/:workspaceId';
  const viewContent = [requireUser, requireWorkspace('content:view')];
  const invalid = (reply: FastifyReply, message: string) => reply.code(400).send({ error: 'invalid_request', message });

  async function loadContent(req: Req, reply: FastifyReply) {
    const ctx = req.workspace!;
    const id = req.params.contentId ?? '';
    const item = id && id.length <= 64 ? await store.getContent(ctx.workspaceId, id, ctx) : null;
    if (!item) {
      notFound(reply, 'Content');
      return undefined;
    }
    return { ctx, item };
  }

  async function checkCampaign(ctx: WorkspaceContext, campaignId: string | null | undefined) {
    if (!campaignId) return null;
    return (await store.getCampaign(ctx.workspaceId, campaignId, ctx)) ? null : 'That campaign was not found in this workspace.';
  }

  // --- Campaigns -------------------------------------------------------------
  app.get<G>(`${base}/campaigns`, { preHandler: viewContent }, async (req) => {
    const ctx = req.workspace!;
    return { campaigns: await store.campaigns(ctx.workspaceId, ctx) };
  });

  app.post<G>(`${base}/campaigns`, { preHandler: [requireUser, requireWorkspace('campaigns:manage')] }, async (req, reply) => {
    const input = parse(CampaignCreateSchema, req.body, reply);
    if (!input) return;
    const ctx = req.workspace!;
    const campaign = await store.createCampaign(ctx.workspaceId, input, ctx);
    await store.audit({ workspaceId: ctx.workspaceId, actorId: ctx.userId, action: 'campaign.created', entity: 'campaign', entityId: campaign.id, at: new Date().toISOString() });
    return reply.code(201).send({ campaign });
  });

  app.patch<G>(`${base}/campaigns/:campaignId`, { preHandler: [requireUser, requireWorkspace('campaigns:manage')] }, async (req, reply) => {
    const patch = parse(CampaignUpdateSchema, req.body, reply);
    if (!patch) return;
    const ctx = req.workspace!;
    const campaign = await store.getCampaign(ctx.workspaceId, req.params.campaignId ?? '', ctx);
    if (!campaign) return notFound(reply, 'Campaign');
    const merged = { ...campaign, ...patch };
    if (merged.startDate && merged.endDate && merged.startDate > merged.endDate) {
      return invalid(reply, 'The end date must be on or after the start date.');
    }
    return { campaign: await store.updateCampaign(campaign, patch, ctx) };
  });

  app.delete<G>(`${base}/campaigns/:campaignId`, { preHandler: [requireUser, requireWorkspace('campaigns:manage')] }, async (req, reply) => {
    const ctx = req.workspace!;
    const campaign = await store.getCampaign(ctx.workspaceId, req.params.campaignId ?? '', ctx);
    if (!campaign) return notFound(reply, 'Campaign');
    await store.deleteCampaign(campaign, ctx);
    await store.audit({ workspaceId: ctx.workspaceId, actorId: ctx.userId, action: 'campaign.deleted', entity: 'campaign', entityId: campaign.id, at: new Date().toISOString() });
    return reply.code(204).send();
  });

  // --- Content ---------------------------------------------------------------
  app.get<G>(`${base}/content`, { preHandler: viewContent }, async (req, reply) => {
    const query = parse(ContentListQuerySchema, req.query, reply);
    if (!query) return;
    const ctx = req.workspace!;
    const q = query.q?.toLowerCase();
    const from = query.from ? new Date(query.from).getTime() : null;
    const to = query.to ? new Date(query.to).getTime() : null;
    const content = (await store.listContent(ctx.workspaceId, ctx))
      .filter((c) => (query.status ? c.status === query.status : true))
      .filter((c) => (query.platform ? c.variants.some((v) => v.platform === query.platform) : true))
      .filter((c) => (query.campaignId ? c.campaignId === query.campaignId : true))
      .filter((c) => (query.ownerId ? c.ownerId === query.ownerId : true))
      .filter((c) => (q ? `${c.title} ${c.brief}`.toLowerCase().includes(q) : true))
      .filter((c) => (query.unscheduled === 'true' ? !c.publishAt : true))
      .filter((c) => {
        if (from === null && to === null) return true;
        if (!c.publishAt) return false;
        const t = new Date(c.publishAt).getTime();
        return (from === null || t >= from) && (to === null || t < to);
      })
      .sort((a, b) => (a.publishAt ?? '9999').localeCompare(b.publishAt ?? '9999') || a.title.localeCompare(b.title));
    return { content };
  });

  app.post<G>(`${base}/content`, { preHandler: [requireUser, requireWorkspace('content:create')] }, async (req, reply) => {
    const input = parse(ContentCreateSchema, req.body, reply);
    if (!input) return;
    const ctx = req.workspace!;
    const withOwner = { ...input, ownerId: input.ownerId ?? ctx.userId };
    if (withOwner.ownerId !== ctx.userId && !can(ctx.role, 'content:approve')) {
      return forbidden(reply, 'Only a manager can create content for someone else.');
    }
    const problem =
      checkContentPeople(await store.members(ctx.workspaceId, ctx), withOwner) ?? (await checkCampaign(ctx, input.campaignId));
    if (problem) return invalid(reply, problem);
    const content = await store.createContent(ctx.workspaceId, withOwner, ctx);
    return reply.code(201).send({ content });
  });

  app.get<G>(`${base}/content/:contentId`, { preHandler: viewContent }, async (req, reply) => {
    const loaded = await loadContent(req, reply);
    if (!loaded) return;
    const { ctx, item } = loaded;
    const [variants, activity, tasks] = await Promise.all([
      store.variants(item, ctx),
      store.contentActivity(item, ctx),
      can(ctx.role, 'tasks:view_own') || can(ctx.role, 'tasks:view_all') ? store.listTasks(ctx.workspaceId, ctx) : Promise.resolve([]),
    ]);
    const mediaHidden = !can(ctx.role, 'media:view');
    let media: MediaWithPreview[] = [];
    if (!mediaHidden) {
      const ids = new Set(variants.flatMap((v) => v.mediaIds));
      const assets = (await store.listMedia(ctx.workspaceId, ctx)).filter((m) => ids.has(m.id));
      media = await withPreviews(store, assets, ctx);
    }
    const seesAll = can(ctx.role, 'tasks:view_all');
    const detail: ContentDetailResponse = {
      content: item,
      variants,
      media,
      mediaHidden,
      activity,
      tasks: tasks.filter((t) => t.contentId === item.id && canSeeTask(t, ctx.userId, seesAll)),
    };
    return detail;
  });

  app.patch<G>(`${base}/content/:contentId`, { preHandler: viewContent }, async (req, reply) => {
    const patch = parse(ContentUpdateSchema, req.body, reply);
    if (!patch) return;
    const loaded = await loadContent(req, reply);
    if (!loaded) return;
    const { ctx, item } = loaded;
    const actor = actorFor(ctx, item);
    const { publishAt, ...fields } = patch;
    if (Object.keys(fields).length > 0 && !canEditContent(item.status, actor)) {
      return forbidden(reply, item.status === 'published' ? 'Published content can no longer be changed.' : 'Only the owner (before submission) or a manager can edit this content.');
    }
    if (publishAt !== undefined && publishAt !== item.publishAt && !canReschedule(item.status, actor)) {
      return forbidden(reply, 'You can’t change the publish date at this stage.');
    }
    if (fields.ownerId !== undefined && fields.ownerId !== item.ownerId && !can(ctx.role, 'content:approve')) {
      return forbidden(reply, 'Only a manager can change the owner.');
    }
    if (item.status === 'scheduled' && publishAt !== undefined && (!publishAt || new Date(publishAt).getTime() <= Date.now())) {
      return invalid(reply, 'Scheduled content needs a future publish time.');
    }
    const merged = { ...item, ...patch };
    const problem =
      ('ownerId' in fields || 'reviewerId' in fields ? checkContentPeople(await store.members(ctx.workspaceId, ctx), merged) : null) ??
      ('campaignId' in fields ? await checkCampaign(ctx, fields.campaignId) : null);
    if (problem) return invalid(reply, problem);
    return { content: await store.updateContent(item, patch, ctx) };
  });

  // Calendar drag-and-drop and the Reschedule dialog
  app.patch<G>(`${base}/content/:contentId/schedule`, { preHandler: viewContent }, async (req, reply) => {
    const body = parse(RescheduleSchema, req.body, reply);
    if (!body) return;
    const loaded = await loadContent(req, reply);
    if (!loaded) return;
    const { ctx, item } = loaded;
    if (!canReschedule(item.status, actorFor(ctx, item))) return forbidden(reply, 'You can’t reschedule this content at its current stage.');
    if (item.status === 'scheduled' && new Date(body.publishAt).getTime() <= Date.now()) {
      return invalid(reply, 'Scheduled content needs a future publish time.');
    }
    const content = await store.updateContent(item, { publishAt: body.publishAt }, ctx);
    await store.audit({
      workspaceId: ctx.workspaceId, actorId: ctx.userId, action: 'content.rescheduled', entity: 'content', entityId: item.id,
      detail: { from: item.publishAt, to: body.publishAt }, at: new Date().toISOString(),
    });
    return { content };
  });

  app.patch<G>(`${base}/content/:contentId/status`, { preHandler: viewContent }, async (req, reply) => {
    const body = parse(ContentStatusSchema, req.body, reply);
    if (!body) return;
    const loaded = await loadContent(req, reply);
    if (!loaded) return;
    const { ctx, item } = loaded;
    const check = checkContentTransition(item.status, body.status, actorFor(ctx, item));
    if (!check.ok) return forbidden(reply, check.reason);

    if (body.status === 'submitted' || body.status === 'scheduled') {
      const variants = await store.variants(item, ctx);
      const ready =
        body.status === 'submitted'
          ? readyToSubmit(variants)
          : readyToSchedule(item, variants, (await store.listMedia(ctx.workspaceId, ctx)).filter((m) => variants.some((v) => v.mediaIds.includes(m.id))));
      if (!ready.ok) return invalid(reply, ready.reason);
    }
    const content = await store.changeContentStatus(item, body.status, { note: body.note || undefined, publishedUrl: body.publishedUrl }, ctx);
    await store.audit({
      workspaceId: ctx.workspaceId, actorId: ctx.userId, action: 'content.status_changed', entity: 'content', entityId: item.id,
      detail: { from: item.status, to: body.status }, at: new Date().toISOString(),
    });
    return { content };
  });

  app.post<G>(`${base}/content/:contentId/duplicate`, { preHandler: [requireUser, requireWorkspace('content:create')] }, async (req, reply) => {
    const loaded = await loadContent(req, reply);
    if (!loaded) return;
    const content = await store.duplicateContent(loaded.item, loaded.ctx);
    return reply.code(201).send({ content });
  });

  app.delete<G>(`${base}/content/:contentId`, { preHandler: viewContent }, async (req, reply) => {
    const loaded = await loadContent(req, reply);
    if (!loaded) return;
    const { ctx, item } = loaded;
    const manager = can(ctx.role, 'content:approve');
    if (!manager && !(item.ownerId === ctx.userId && item.status === 'draft')) {
      return forbidden(reply, 'Only a manager, or the owner of a draft, can delete content.');
    }
    await store.deleteContent(item, ctx);
    await store.audit({ workspaceId: ctx.workspaceId, actorId: ctx.userId, action: 'content.deleted', entity: 'content', entityId: item.id, detail: { title: item.title }, at: new Date().toISOString() });
    return reply.code(204).send();
  });

  // --- Platform versions -------------------------------------------------------
  async function prepareVariant(req: Req, reply: FastifyReply) {
    const input = parse(VariantSchema, req.body, reply);
    if (!input) return undefined;
    const loaded = await loadContent(req, reply);
    if (!loaded) return undefined;
    const { ctx, item } = loaded;
    if (!canEditContent(item.status, actorFor(ctx, item))) {
      forbidden(reply, 'Only the owner (before submission) or a manager can change platform versions.');
      return undefined;
    }
    const library = new Set((await store.listMedia(ctx.workspaceId, ctx)).map((m) => m.id));
    if (input.mediaIds.some((id) => !library.has(id))) {
      invalid(reply, 'Some selected media was not found in this workspace’s library.');
      return undefined;
    }
    const existing = await store.variants(item, ctx);
    return { ctx, item, input, existing };
  }

  app.post<G>(`${base}/content/:contentId/variants`, { preHandler: viewContent }, async (req, reply) => {
    const prepared = await prepareVariant(req, reply);
    if (!prepared) return;
    const { ctx, item, input, existing } = prepared;
    if (existing.some((v) => v.platform === input.platform && v.format === input.format)) {
      return reply.code(409).send({ error: 'conflict', message: 'This content already has that platform and format.' });
    }
    return reply.code(201).send({ variant: await store.createVariant(item, input, ctx) });
  });

  app.put<G>(`${base}/content/:contentId/variants/:variantId`, { preHandler: viewContent }, async (req, reply) => {
    const prepared = await prepareVariant(req, reply);
    if (!prepared) return;
    const { ctx, item, input, existing } = prepared;
    const variant = existing.find((v) => v.id === req.params.variantId);
    if (!variant) return notFound(reply, 'Platform version');
    if (existing.some((v) => v.id !== variant.id && v.platform === input.platform && v.format === input.format)) {
      return reply.code(409).send({ error: 'conflict', message: 'This content already has that platform and format.' });
    }
    return { variant: await store.updateVariant(item, variant, input, ctx) };
  });

  app.delete<G>(`${base}/content/:contentId/variants/:variantId`, { preHandler: viewContent }, async (req, reply) => {
    const loaded = await loadContent(req, reply);
    if (!loaded) return;
    const { ctx, item } = loaded;
    if (!canEditContent(item.status, actorFor(ctx, item))) return forbidden(reply, 'Only the owner (before submission) or a manager can change platform versions.');
    const variant = (await store.variants(item, ctx)).find((v) => v.id === req.params.variantId);
    if (!variant) return notFound(reply, 'Platform version');
    await store.deleteVariant(item, variant, ctx);
    return reply.code(204).send();
  });
}

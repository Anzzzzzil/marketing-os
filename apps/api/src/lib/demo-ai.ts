/**
 * Demo-mode Claude assistant store (Phase 5). In memory, mirroring
 * supabase/migrations/20261207000005_ai_assistant.sql: the reservation check
 * and the insert run in one synchronous step, so concurrent requests can't
 * overrun the budget (JavaScript doesn't interleave synchronous code).
 */
import { randomUUID } from 'node:crypto';
import {
  DEMO_MEMBERSHIPS,
  DEMO_WORKSPACES,
  budgetMonth,
  can,
  canEditContent,
  demoUser,
  type AiAcknowledgement,
  type AiGeneration,
  type BrandProfile,
  type VariationReview,
} from '@mos/shared';
import type { Actor, AuditEntry, DataStore } from './types.ts';
import { AiBudgetError, AiDraftError } from './types.ts';
import type { DemoContentInternals } from './demo-content.ts';

type AiStore = Pick<
  DataStore,
  | 'getBrandProfile' | 'saveBrandProfile' | 'aiBudget' | 'updateAiSettings' | 'listGenerations' | 'getGeneration'
  | 'rejectGeneration' | 'aiUsage' | 'aiReserve' | 'aiSettle' | 'aiSaveEdit' | 'aiAcknowledge' | 'aiApply'
>;

const fail = (statusCode: 403 | 404, message: string) => Object.assign(new Error(message), { statusCode });
const flagIdsOf = (r: VariationReview) => r.flags.map((f) => f.id).sort();
const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

const AI_ROLES = new Set(['super_admin', 'marketing_manager', 'content_creator', 'social_media_executive']);
const STALE_MS = 10 * 60_000;

const roleIn = (ws: string, user: string) => DEMO_MEMBERSHIPS.find((m) => m.workspaceId === ws && m.userId === user)?.role;
const tzOf = (ws: string) => DEMO_WORKSPACES.find((w) => w.id === ws)?.timezone ?? 'Asia/Kolkata';

/** Tokens a settled generation counts against the budget. */
export function chargedTokens(g: Pick<AiGeneration, 'status' | 'usageUncertain' | 'reservedTokens' | 'inputTokens' | 'outputTokens'>): number {
  if (g.status === 'pending') return 0;
  return g.usageUncertain ? Math.max(g.reservedTokens, g.inputTokens + g.outputTokens) : g.inputTokens + g.outputTokens;
}

export function createDemoAi(ctx: {
  audit: (e: AuditEntry) => void;
  content: DemoContentInternals;
  now?: () => number;
}): AiStore & { generations: AiGeneration[] } {
  const now = ctx.now ?? Date.now;
  const generations: AiGeneration[] = [];
  const acks: Array<AiAcknowledgement & { generationId: string; workspaceId: string }> = [];
  const isManager = (ws: string, user: string) => {
    const r = roleIn(ws, user);
    return r === 'super_admin' || r === 'marketing_manager';
  };
  const canUse = (ws: string, user: string) => AI_ROLES.has(roleIn(ws, user) ?? '');
  const iso = () => new Date(now()).toISOString();
  const ackView = (g: AiGeneration, actor: Actor): AiAcknowledgement[] =>
    acks
      .filter((a) => a.generationId === g.id && (a.acknowledgedBy === actor.userId || can(actor.role, 'ai:manage')))
      .map(({ generationId: _g, workspaceId: _w, ...a }) => structuredClone(a));
  const budgets = new Map<string, number>();
  const brands = new Map<string, BrandProfile>([
    [
      'ws-simplex',
      {
        id: 'brand-simplex', workspaceId: 'ws-simplex', name: 'Simplex Windows & Doors (sample)',
        voice: 'Confident, warm and practical. Speaks to Kerala homeowners about strength, trust and premium architecture.',
        languages: ['en', 'ml'],
        targetAudience: 'Homeowners and architects in Kerala building or renovating; values durability through the monsoon.',
        products: [
          { name: 'Steel windows', description: 'Slim-profile steel windows (sample entry).' },
          { name: 'Steel doors', description: 'Steel entrance and garden doors (sample entry).' },
        ],
        approvedFacts: ['Every home has a story (brand line)'],
        prohibitedClaims: ['Unbreakable', 'Lifetime warranty', 'Cheapest in Kerala'],
        approvedCtas: ['DM us for a free site visit'],
        hashtags: ['steelwindows', 'keralahomes'],
        updatedBy: 'u-manager', updatedAt: new Date(now() - 3 * 86_400_000).toISOString(),
      },
    ],
  ]);

  const visible = (g: AiGeneration, actor: Actor) => g.createdBy === actor.userId || can(actor.role, 'ai:manage');

  function monthTotals(ws: string) {
    const month = budgetMonth(now(), tzOf(ws));
    let used = 0;
    let reserved = 0;
    for (const g of generations) {
      if (g.workspaceId !== ws) continue;
      if (g.status === 'pending') reserved += g.reservedTokens;
      else if (budgetMonth(Date.parse(g.createdAt), tzOf(ws)) === month) used += chargedTokens(g);
    }
    return { used, reserved };
  }

  return {
    generations,

    async getBrandProfile(ws) {
      const b = brands.get(ws);
      return b ? structuredClone(b) : null;
    },

    async saveBrandProfile(ws, input, actor) {
      const prev = brands.get(ws);
      const row: BrandProfile = {
        id: prev?.id ?? `brand-${randomUUID().slice(0, 8)}`, workspaceId: ws, ...input,
        updatedBy: actor.userId, updatedAt: new Date(now()).toISOString(),
      };
      brands.set(ws, row);
      return structuredClone(row);
    },

    async aiBudget(ws, defaultBudget) {
      const { used, reserved } = monthTotals(ws);
      return { monthlyTokenBudget: budgets.get(ws) ?? defaultBudget, usedTokens: used, reservedTokens: reserved };
    },

    async updateAiSettings(ws, input) {
      budgets.set(ws, input.monthlyTokenBudget);
    },

    async listGenerations(ws, actor) {
      return generations
        .filter((g) => g.workspaceId === ws && visible(g, actor))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((g) => structuredClone(g));
    },

    async getGeneration(ws, id, actor) {
      const g = generations.find((x) => x.id === id && x.workspaceId === ws);
      return g && visible(g, actor) ? { ...structuredClone(g), acknowledgements: ackView(g, actor) } : null;
    },

    async rejectGeneration(gen, note, actor) {
      const g = generations.find((x) => x.id === gen.id)!;
      g.status = 'rejected';
      g.reviewedBy = actor.userId;
      g.reviewedAt = new Date(now()).toISOString();
      g.reviewNote = note;
    },

    async aiUsage(ws) {
      const month = budgetMonth(now(), tzOf(ws));
      const rows = new Map<string, ReturnType<AiStore['aiUsage']> extends Promise<infer R> ? R extends Array<infer X> ? X : never : never>();
      for (const g of generations) {
        if (g.workspaceId !== ws || g.status === 'pending' || budgetMonth(Date.parse(g.createdAt), tzOf(ws)) !== month) continue;
        const key = `${g.createdBy}|${g.feature}|${g.model}`;
        const r = rows.get(key) ?? {
          userId: g.createdBy, feature: g.feature, model: g.model, requests: 0, failed: 0,
          inputTokens: 0, outputTokens: 0, costEstimate: null, currency: null,
        };
        r.requests += 1;
        if (g.status === 'failed') r.failed += 1;
        r.inputTokens += g.usageUncertain ? Math.max(g.reservedTokens, g.inputTokens + g.outputTokens) : g.inputTokens;
        r.outputTokens += g.outputTokens;
        if (g.costEstimate !== null) r.costEstimate = Math.round(((r.costEstimate ?? 0) + g.costEstimate) * 1e6) / 1e6;
        r.currency = g.costCurrency ?? r.currency;
        rows.set(key, r);
      }
      return [...rows.values()];
    },

    async aiReserve(req) {
      // Re-validate the actor, as the database function does.
      const role = roleIn(req.workspaceId, req.actorId);
      if (!role || !AI_ROLES.has(role) || !demoUser(req.actorId)) throw Object.assign(new Error('This person cannot use AI in this workspace'), { statusCode: 403 });
      if (!(req.tokens > 0)) throw new Error('Invalid reservation');
      if (req.parentId) {
        const parent = generations.find((x) => x.id === req.parentId);
        if (!parent || parent.workspaceId !== req.workspaceId) throw fail(404, 'Generation not found');
        if (parent.createdBy !== req.actorId && !isManager(req.workspaceId, req.actorId)) {
          throw fail(403, 'Only the person who generated this, or a manager, can regenerate it');
        }
        if (parent.feature !== req.feature || parent.status === 'pending') throw new Error('This generation cannot be regenerated');
        // The parent and its acknowledgements are left exactly as they are.
      }
      // Everything below is synchronous: no other request can run in between.
      const t = now();
      for (const g of generations) {
        if (g.workspaceId === req.workspaceId && g.status === 'pending' && Date.parse(g.createdAt) < t - STALE_MS) {
          g.status = 'failed';
          g.usageUncertain = true;
          g.settledAt = new Date(t).toISOString();
          g.error = 'The request did not finish; its reserved tokens were kept as used.';
          ctx.audit({ workspaceId: g.workspaceId, actorId: g.createdBy ?? '', action: 'ai_generation.expired', entity: 'ai_generation', entityId: g.id, at: g.settledAt });
        }
      }
      const budget = budgets.get(req.workspaceId) ?? req.defaultBudget;
      const { used, reserved } = monthTotals(req.workspaceId);
      if (used + reserved + req.tokens > budget) throw new AiBudgetError();
      const g: AiGeneration = {
        id: randomUUID(), workspaceId: req.workspaceId, feature: req.feature, status: 'pending', model: req.model,
        language: req.language, inputSummary: req.inputSummary.slice(0, 500), output: null, flags: [],
        reservedTokens: req.tokens, inputTokens: 0, outputTokens: 0, usageUncertain: false, costEstimate: null,
        costCurrency: null, error: null, createdBy: req.actorId, createdAt: new Date(t).toISOString(), settledAt: null,
        reviewedBy: null, reviewedAt: null, reviewNote: null, request: req.request ?? null, parentId: req.parentId ?? null,
        editedOutput: null, editedBy: null, editedAt: null, review: [], appliedBy: null, appliedAt: null,
        appliedVariation: null, appliedHash: null, appliedRefs: null, acknowledgements: [],
      };
      generations.push(g);
      return g.id;
    },

    async aiSettle(req) {
      const g = generations.find((x) => x.id === req.generationId);
      if (!g || g.workspaceId !== req.workspaceId) throw Object.assign(new Error('Generation not found'), { statusCode: 404 });
      if (g.status !== 'pending') throw new Error('This generation has already been settled');
      Object.assign(g, {
        status: req.status, inputTokens: Math.max(0, req.inputTokens), outputTokens: Math.max(0, req.outputTokens),
        usageUncertain: req.usageUncertain, output: req.status === 'draft' ? req.output : null, flags: req.flags,
        review: req.status === 'draft' ? structuredClone(req.review ?? []) : [],
        costEstimate: req.cost, costCurrency: req.currency, error: req.error?.slice(0, 500) ?? null,
        settledAt: new Date(now()).toISOString(),
      });
      ctx.audit({
        workspaceId: g.workspaceId, actorId: g.createdBy ?? '', action: `ai_generation.${req.status}`, entity: 'ai_generation', entityId: g.id,
        detail: { feature: g.feature, model: g.model, tokens: g.inputTokens + g.outputTokens, uncertain: g.usageUncertain }, at: g.settledAt!,
      });
    },

    async aiSaveEdit(req) {
      const g = generations.find((x) => x.id === req.generationId);
      if (!g || g.workspaceId !== req.workspaceId) throw fail(404, 'Generation not found');
      if (g.createdBy !== req.actorId || !canUse(req.workspaceId, req.actorId)) throw fail(403, 'Only the person who generated this can edit it');
      if (g.status !== 'draft') throw new AiDraftError('not_draft', 'Only drafts can be edited.');
      Object.assign(g, { editedOutput: structuredClone(req.output), editedBy: req.actorId, editedAt: iso(), review: structuredClone(req.review), flags: req.flags });
      // Editing resets this generation's acknowledgements, and no other's.
      for (let i = acks.length - 1; i >= 0; i--) if (acks[i]!.generationId === g.id) acks.splice(i, 1);
      ctx.audit({ workspaceId: g.workspaceId, actorId: req.actorId, action: 'ai_generation.edited', entity: 'ai_generation', entityId: g.id, at: g.editedAt! });
    },

    async aiAcknowledge(gen, input, actor) {
      const g = generations.find((x) => x.id === gen.id);
      if (!g || !roleIn(g.workspaceId, actor.userId)) throw fail(404, 'Generation not found');
      if (!isManager(g.workspaceId, actor.userId) && !(g.createdBy === actor.userId && canUse(g.workspaceId, actor.userId))) {
        throw fail(403, 'Only the person who generated this, or a manager, can review it');
      }
      if (g.status !== 'draft') throw new AiDraftError('not_draft', 'Only drafts can be reviewed.');
      const r = g.review[input.variationIndex];
      if (!r) throw new AiDraftError('variation_not_found', undefined, 404);
      if (r.hash !== input.contentHash) throw new AiDraftError('stale_content');
      const given = [...new Set(input.flagIds)].sort();
      if (!sameIds(given, flagIdsOf(r))) throw new AiDraftError('flags_mismatch');
      const at = iso();
      const existing = acks.find((a) => a.generationId === g.id && a.variationIndex === input.variationIndex && a.acknowledgedBy === actor.userId);
      if (existing) Object.assign(existing, { contentHash: input.contentHash, flagIds: given, acknowledgedAt: at });
      else acks.push({ generationId: g.id, workspaceId: g.workspaceId, variationIndex: input.variationIndex, contentHash: input.contentHash, flagIds: given, acknowledgedBy: actor.userId, acknowledgedAt: at });
      ctx.audit({ workspaceId: g.workspaceId, actorId: actor.userId, action: 'ai_generation.flags_acknowledged', entity: 'ai_generation', entityId: g.id, detail: { variation: input.variationIndex, flags: given.length }, at });
    },

    /**
     * Mirrors ai_apply_generation. Fully synchronous from here on, so two
     * concurrent requests can't both pass the "not applied yet" check.
     */
    async aiApply(gen, input, actor) {
      const g = generations.find((x) => x.id === gen.id);
      const me = actor.userId;
      if (!g || !roleIn(g.workspaceId, me)) throw fail(404, 'Generation not found');
      if (!canUse(g.workspaceId, me)) throw fail(403, 'This person cannot use AI in this workspace');
      if (g.createdBy !== me && !isManager(g.workspaceId, me)) throw fail(404, 'Generation not found');
      if (g.status === 'applied') throw new AiDraftError('already_applied');
      if (g.status !== 'draft') throw new AiDraftError('not_draft');
      const r = g.review[input.variationIndex];
      if (!r) throw new AiDraftError('variation_not_found', undefined, 404);
      if (r.hash !== input.contentHash) throw new AiDraftError('stale_content');
      if (r.blocked) throw new AiDraftError('apply_blocked');
      const ids = flagIdsOf(r);
      if (ids.length > 0 && !acks.some((a) => a.generationId === g.id && a.variationIndex === input.variationIndex
        && a.acknowledgedBy === me && a.contentHash === input.contentHash && sameIds(a.flagIds, ids))) {
        throw new AiDraftError('acknowledgement_required');
      }
      const p = r.payload;
      const role = roleIn(g.workspaceId, me)!;
      let contentId: string;
      let variantId: string | null = null;
      if (input.target === 'new_content') {
        if (!can(role, 'content:create')) throw fail(403, 'You cannot create content in this workspace');
        if (input.campaignId && !ctx.content.campaignIn(g.workspaceId, input.campaignId)) throw fail(404, 'Campaign not found');
        contentId = ctx.content.insertDraft({
          workspaceId: g.workspaceId, campaignId: input.campaignId ?? null,
          title: (input.title?.trim() || p.title.trim() || 'AI draft').slice(0, 200), brief: p.brief.slice(0, 5000), aiGenerationId: g.id,
        }, me);
        if (p.kind === 'variant') {
          variantId = ctx.content.insertVariant(contentId, {
            platform: p.platform, format: p.format, title: p.title, caption: p.caption, hashtags: [...p.hashtags], tags: [...p.tags], aiGenerationId: g.id,
          }, me);
        }
      } else {
        if (p.kind !== 'variant') throw new AiDraftError('invalid_target');
        const c = ctx.content.item(g.workspaceId, input.contentId ?? '');
        if (!c) throw fail(404, 'Content not found');
        if (c.status !== 'draft') throw new AiDraftError('content_not_draft');
        if (!canEditContent(c.status, { role, isOwner: c.ownerId === me, isReviewer: c.reviewerId === me })) throw fail(403, 'You cannot edit this content');
        const existing = ctx.content.variantOf(c.id, p.platform, p.format);
        const fields = { title: p.title, caption: p.caption, hashtags: [...p.hashtags], tags: [...p.tags], aiGenerationId: g.id };
        if (existing) {
          if (!input.replaceExisting) throw new AiDraftError('variant_exists');
          ctx.content.replaceVariant(existing.id, fields, me);
          variantId = existing.id;
        } else {
          variantId = ctx.content.insertVariant(c.id, { platform: p.platform, format: p.format, ...fields }, me);
        }
        contentId = c.id;
      }
      const refs = { contentId, variantId };
      Object.assign(g, { status: 'applied', appliedBy: me, appliedAt: iso(), appliedVariation: input.variationIndex, appliedHash: input.contentHash, appliedRefs: refs });
      ctx.audit({ workspaceId: g.workspaceId, actorId: me, action: 'ai_generation.applied', entity: 'ai_generation', entityId: g.id, detail: { variation: input.variationIndex, target: input.target, ...refs }, at: g.appliedAt! });
      return refs;
    },
  };
}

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
  demoUser,
  type AiGeneration,
  type BrandProfile,
} from '@mos/shared';
import type { Actor, AuditEntry, DataStore } from './types.ts';
import { AiBudgetError } from './types.ts';

type AiStore = Pick<
  DataStore,
  | 'getBrandProfile' | 'saveBrandProfile' | 'aiBudget' | 'updateAiSettings' | 'listGenerations' | 'getGeneration'
  | 'rejectGeneration' | 'aiUsage' | 'aiReserve' | 'aiSettle'
>;

const AI_ROLES = new Set(['super_admin', 'marketing_manager', 'content_creator', 'social_media_executive']);
const STALE_MS = 10 * 60_000;

const roleIn = (ws: string, user: string) => DEMO_MEMBERSHIPS.find((m) => m.workspaceId === ws && m.userId === user)?.role;
const tzOf = (ws: string) => DEMO_WORKSPACES.find((w) => w.id === ws)?.timezone ?? 'Asia/Kolkata';

/** Tokens a settled generation counts against the budget. */
export function chargedTokens(g: Pick<AiGeneration, 'status' | 'usageUncertain' | 'reservedTokens' | 'inputTokens' | 'outputTokens'>): number {
  if (g.status === 'pending') return 0;
  return g.usageUncertain ? Math.max(g.reservedTokens, g.inputTokens + g.outputTokens) : g.inputTokens + g.outputTokens;
}

export function createDemoAi(ctx: { audit: (e: AuditEntry) => void; now?: () => number }): AiStore & { generations: AiGeneration[] } {
  const now = ctx.now ?? Date.now;
  const generations: AiGeneration[] = [];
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
      return g && visible(g, actor) ? structuredClone(g) : null;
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
        reviewedBy: null, reviewedAt: null, reviewNote: null,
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
        costEstimate: req.cost, costCurrency: req.currency, error: req.error?.slice(0, 500) ?? null,
        settledAt: new Date(now()).toISOString(),
      });
      ctx.audit({
        workspaceId: g.workspaceId, actorId: g.createdBy ?? '', action: `ai_generation.${req.status}`, entity: 'ai_generation', entityId: g.id,
        detail: { feature: g.feature, model: g.model, tokens: g.inputTokens + g.outputTokens, uncertain: g.usageUncertain }, at: g.settledAt!,
      });
    },
  };
}

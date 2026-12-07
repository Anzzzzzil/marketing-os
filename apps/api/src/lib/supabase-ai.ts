/**
 * Supabase implementation of the Claude assistant store (Phase 5).
 *
 * Two clients, deliberately separated:
 *  - `db(actor)`: the signed-in user's JWT. Everything users read or change
 *    (brand profile, settings, generations, rejecting) goes through it, so
 *    row-level security applies.
 *  - `ledger`: the service-role key, used ONLY for ai_reserve / ai_settle.
 *    Those functions are executable by the service role alone and re-check
 *    the actor's membership and role in SQL. The actor id passed here always
 *    comes from the API's verified session (see routes/ai.ts and ai/service.ts).
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AiGeneration, AiUsageRow, BrandProfile } from '@mos/shared';
import type { Actor, DataStore } from './types.ts';
import { AiBudgetError, AiUnavailableError } from './types.ts';

type Row = Record<string, unknown>;
type AiStore = Pick<
  DataStore,
  | 'getBrandProfile' | 'saveBrandProfile' | 'aiBudget' | 'updateAiSettings' | 'listGenerations' | 'getGeneration'
  | 'rejectGeneration' | 'aiUsage' | 'aiReserve' | 'aiSettle'
>;

const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

const BRAND_COLUMNS =
  'id, workspace_id, name, voice, languages, target_audience, products, approved_facts, prohibited_claims, approved_ctas, hashtags, updated_by, updated_at';
const GEN_COLUMNS =
  'id, workspace_id, feature, status, model, language, input_summary, output, flags, reserved_tokens, input_tokens, output_tokens, usage_uncertain, cost_estimate, cost_currency, error, created_by, created_at, settled_at, reviewed_by, reviewed_at, review_note';

function toBrand(r: Row): BrandProfile {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    name: String(r.name),
    voice: String(r.voice ?? ''),
    languages: arr(r.languages).filter((l): l is 'en' | 'ml' => l === 'en' || l === 'ml'),
    targetAudience: String(r.target_audience ?? ''),
    products: Array.isArray(r.products) ? (r.products as Row[]).map((p) => ({ name: String(p.name ?? ''), description: String(p.description ?? '') })) : [],
    approvedFacts: arr(r.approved_facts),
    prohibitedClaims: arr(r.prohibited_claims),
    approvedCtas: arr(r.approved_ctas),
    hashtags: arr(r.hashtags),
    updatedBy: str(r.updated_by),
    updatedAt: str(r.updated_at),
  };
}

function toGeneration(r: Row): AiGeneration {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    feature: r.feature as AiGeneration['feature'],
    status: r.status as AiGeneration['status'],
    model: String(r.model),
    language: (str(r.language) as AiGeneration['language']) ?? null,
    inputSummary: String(r.input_summary ?? ''),
    output: r.output ?? null,
    flags: Array.isArray(r.flags) ? r.flags : [],
    reservedTokens: Number(r.reserved_tokens ?? 0),
    inputTokens: Number(r.input_tokens ?? 0),
    outputTokens: Number(r.output_tokens ?? 0),
    usageUncertain: Boolean(r.usage_uncertain),
    costEstimate: r.cost_estimate === null || r.cost_estimate === undefined ? null : Number(r.cost_estimate),
    costCurrency: str(r.cost_currency),
    error: str(r.error),
    createdBy: str(r.created_by),
    createdAt: String(r.created_at),
    settledAt: str(r.settled_at),
    reviewedBy: str(r.reviewed_by),
    reviewedAt: str(r.reviewed_at),
    reviewNote: str(r.review_note),
  };
}

export function createSupabaseAi(
  db: (actor: Actor) => SupabaseClient,
  ledgerConfig: { url: string; serviceRoleKey: string | undefined },
): AiStore {
  const must = <T>(res: { data: T | null; error: { message: string; code?: string } | null }): T => {
    if (res.error) throw Object.assign(new Error(res.error.message), { dbCode: res.error.code });
    return res.data as T;
  };
  let ledger: SupabaseClient | null = null;
  const ledgerClient = (): SupabaseClient => {
    if (!ledgerConfig.serviceRoleKey) {
      throw new AiUnavailableError('AI needs SUPABASE_SERVICE_ROLE_KEY on the API server to record usage safely.');
    }
    ledger ??= createClient(ledgerConfig.url, ledgerConfig.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    return ledger;
  };

  return {
    async getBrandProfile(ws, actor) {
      const row = must(await db(actor).from('brand_profiles').select(BRAND_COLUMNS).eq('workspace_id', ws).eq('is_default', true).maybeSingle());
      return row ? toBrand(row as unknown as Row) : null;
    },

    async saveBrandProfile(ws, input, actor) {
      const cols = {
        name: input.name, voice: input.voice, languages: input.languages, target_audience: input.targetAudience,
        products: input.products, approved_facts: input.approvedFacts, prohibited_claims: input.prohibitedClaims,
        approved_ctas: input.approvedCtas, hashtags: input.hashtags,
      };
      const client = db(actor);
      const existing = must(await client.from('brand_profiles').select('id').eq('workspace_id', ws).eq('is_default', true).maybeSingle());
      const row = existing
        ? must(await client.from('brand_profiles').update(cols).eq('id', (existing as Row).id as string).select(BRAND_COLUMNS).single())
        : must(await client.from('brand_profiles').insert({ ...cols, workspace_id: ws, is_default: true }).select(BRAND_COLUMNS).single());
      return toBrand(row as unknown as Row);
    },

    async aiBudget(ws, defaultBudget, actor) {
      const rows = must(await db(actor).rpc('ai_budget', { p_workspace: ws, p_default_budget: defaultBudget })) as Row[] | null;
      const r = rows?.[0] ?? {};
      return {
        monthlyTokenBudget: Number(r.monthly_token_budget ?? defaultBudget),
        usedTokens: Number(r.used_tokens ?? 0),
        reservedTokens: Number(r.reserved_tokens ?? 0),
      };
    },

    async updateAiSettings(ws, input, actor) {
      must(
        await db(actor)
          .from('ai_settings')
          .upsert({ workspace_id: ws, monthly_token_budget: input.monthlyTokenBudget }, { onConflict: 'workspace_id' }),
      );
    },

    async listGenerations(ws, actor) {
      const rows = must(
        await db(actor).from('ai_generations').select(GEN_COLUMNS).eq('workspace_id', ws).order('created_at', { ascending: false }).limit(200),
      );
      return (rows as unknown as Row[]).map(toGeneration);
    },

    async getGeneration(ws, id, actor) {
      const row = must(await db(actor).from('ai_generations').select(GEN_COLUMNS).eq('workspace_id', ws).eq('id', id).maybeSingle());
      return row ? toGeneration(row as unknown as Row) : null;
    },

    async rejectGeneration(gen, note, actor) {
      must(await db(actor).rpc('ai_reject', { p_generation: gen.id, p_note: note }));
    },

    async aiUsage(ws, actor) {
      const rows = (must(await db(actor).rpc('ai_usage_summary', { p_workspace: ws })) as Row[] | null) ?? [];
      return rows.map(
        (r): AiUsageRow => ({
          userId: str(r.user_id),
          feature: r.feature as AiUsageRow['feature'],
          model: String(r.model),
          requests: Number(r.requests ?? 0),
          failed: Number(r.failed ?? 0),
          inputTokens: Number(r.input_tokens ?? 0),
          outputTokens: Number(r.output_tokens ?? 0),
          costEstimate: r.cost_estimate === null || r.cost_estimate === undefined ? null : Number(r.cost_estimate),
          currency: str(r.currency),
        }),
      );
    },

    async aiReserve(req) {
      const res = await ledgerClient().rpc('ai_reserve', {
        p_workspace: req.workspaceId,
        p_actor: req.actorId,
        p_feature: req.feature,
        p_model: req.model,
        p_language: req.language ?? '',
        p_input_summary: req.inputSummary,
        p_reserve: req.tokens,
        p_default_budget: req.defaultBudget,
      });
      if (res.error?.code === '53400') throw new AiBudgetError();
      return String(must(res));
    },

    async aiSettle(req) {
      must(
        await ledgerClient().rpc('ai_settle', {
          p_generation: req.generationId,
          p_workspace: req.workspaceId,
          p_status: req.status,
          p_input_tokens: req.inputTokens,
          p_output_tokens: req.outputTokens,
          p_usage_uncertain: req.usageUncertain,
          p_output: req.output ?? null,
          p_flags: req.flags,
          p_cost: req.cost,
          p_currency: req.currency,
          p_pricing: req.pricing ?? null,
          p_error: req.error,
        }),
      );
    },
  };
}

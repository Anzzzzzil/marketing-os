/**
 * Claude assistant (Phase 5): brand profile, AI generations, budgets and
 * usage. Shared by API and web. AI output is always a draft until a person
 * approves it with the right permission.
 */
import { z } from 'zod';
import type { AiAcknowledgement, AppliedRefs, DraftRequest, VariationReview } from './ai-drafts.ts';

// ---------------------------------------------------------------------------
// Languages and features
// ---------------------------------------------------------------------------
export const AI_LANGUAGES = ['en', 'ml'] as const;
export type AiLanguage = (typeof AI_LANGUAGES)[number];
export const AI_LANGUAGE_LABELS: Record<AiLanguage, string> = { en: 'English', ml: 'Malayalam (മലയാളം)' };

/** Every AI feature, including ones built in later milestones, so logs stay comparable. */
export const AI_FEATURES = [
  'connection_test',
  'ideas',
  'caption',
  'reel_script',
  'youtube_description',
  'adapt',
  'calendar',
  'task_proposals',
  'report_summary',
] as const;
export type AiFeature = (typeof AI_FEATURES)[number];
export const AI_FEATURE_LABELS: Record<AiFeature, string> = {
  connection_test: 'Connection test',
  ideas: 'Content ideas',
  caption: 'Caption',
  reel_script: 'Reel script',
  youtube_description: 'YouTube description',
  adapt: 'Adapt content',
  calendar: 'Calendar suggestions',
  task_proposals: 'Task proposals',
  report_summary: 'Report summary',
};

/** Which configured model a feature uses. */
export type AiModelRole = 'draft' | 'strategy';

export const AI_GENERATION_STATUSES = ['pending', 'draft', 'applied', 'rejected', 'failed'] as const;
export type AiGenerationStatus = (typeof AI_GENERATION_STATUSES)[number];
export const AI_GENERATION_STATUS_LABELS: Record<AiGenerationStatus, string> = {
  pending: 'Generating',
  draft: 'Draft',
  applied: 'Used',
  rejected: 'Rejected',
  failed: 'Failed',
};

// ---------------------------------------------------------------------------
// Brand profile (context for Claude and the team)
// ---------------------------------------------------------------------------
export interface BrandProduct {
  name: string;
  description: string;
}

export interface BrandProfile {
  id: string | null;
  workspaceId: string;
  name: string;
  voice: string;
  languages: AiLanguage[];
  targetAudience: string;
  products: BrandProduct[];
  approvedFacts: string[];
  prohibitedClaims: string[];
  approvedCtas: string[];
  hashtags: string[];
  updatedBy: string | null;
  updatedAt: string | null;
}

const line = (max: number) => z.string().trim().min(1).max(max);
const list = (max: number, each: number) =>
  z
    .array(line(each))
    .max(max)
    .transform((a) => [...new Set(a)]);

export const BrandProfileSchema = z.object({
  name: z.string().trim().min(1, 'Give the brand a name.').max(120),
  voice: z.string().trim().max(2000).default(''),
  languages: z
    .array(z.enum(AI_LANGUAGES))
    .min(1, 'Pick at least one language.')
    .max(10)
    .transform((a) => [...new Set(a)]),
  targetAudience: z.string().trim().max(2000).default(''),
  products: z
    .array(z.object({ name: line(120), description: z.string().trim().max(500).default('') }))
    .max(50)
    .default([]),
  approvedFacts: list(100, 300).default([]),
  prohibitedClaims: list(100, 300).default([]),
  approvedCtas: list(30, 200).default([]),
  hashtags: z
    .array(z.string().trim().max(60))
    .max(60)
    .default([])
    .transform((a) => [...new Set(a.map((h) => h.replace(/^#+/, '').trim()).filter(Boolean))]),
});
export type BrandProfileInput = z.infer<typeof BrandProfileSchema>;

// ---------------------------------------------------------------------------
// Generations
// ---------------------------------------------------------------------------
export interface AiUsageNumbers {
  inputTokens: number;
  outputTokens: number;
}

export interface AiGeneration {
  id: string;
  workspaceId: string;
  feature: AiFeature;
  status: AiGenerationStatus;
  model: string;
  language: AiLanguage | null;
  /** Short, non-sensitive description of what was asked. */
  inputSummary: string;
  output: unknown;
  /** Claims flagged for human review (Phase 5 M2+). */
  flags: unknown[];
  reservedTokens: number;
  inputTokens: number;
  outputTokens: number;
  /** True when a request timed out and the reservation was kept as spent. */
  usageUncertain: boolean;
  costEstimate: number | null;
  costCurrency: string | null;
  error: string | null;
  createdBy: string | null;
  createdAt: string;
  settledAt: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  // --- M2: drafting -----------------------------------------------------------
  /** The cleaned request options (drafting features only), so it can be regenerated. */
  request: DraftRequest | null;
  /** The generation this one regenerated. */
  parentId: string | null;
  /** The creator's saved edits; when set, this is the current text. */
  editedOutput: unknown;
  editedBy: string | null;
  editedAt: string | null;
  /** Server-built review of each variation of the current text. */
  review: VariationReview[];
  appliedBy: string | null;
  appliedAt: string | null;
  appliedVariation: number | null;
  appliedHash: string | null;
  appliedRefs: AppliedRefs | null;
  /** Acknowledgements the caller may see (own; all for managers). Detail view only. */
  acknowledgements: AiAcknowledgement[];
}

/** The text a person currently sees: their saved edit, or the model's answer. */
export function currentOutput(g: Pick<AiGeneration, 'output' | 'editedOutput'>): unknown {
  return g.editedOutput ?? g.output;
}

export const RejectGenerationSchema = z.object({ note: z.string().trim().max(500).default('') });

// ---------------------------------------------------------------------------
// Settings, budget and usage
// ---------------------------------------------------------------------------
export const AiSettingsSchema = z.object({
  monthlyTokenBudget: z
    .number()
    .int('Use a whole number of tokens.')
    .min(0, 'Use zero or more.')
    .max(1_000_000_000, 'That budget is too large.'),
});
export type AiSettingsInput = z.infer<typeof AiSettingsSchema>;

export interface ModelPrice {
  /** Price per million input tokens. */
  inputPerMTok: number;
  /** Price per million output tokens. */
  outputPerMTok: number;
  currency: string;
  /** Date the rates were checked against the provider's published pricing. */
  checkedAt: string;
}

export interface AiStatus {
  /** "live" = Anthropic API; "demo" = labelled sample output, no network. */
  mode: 'live' | 'demo';
  models: Record<AiModelRole, string>;
  month: string;
  budget: AiBudget;
  rateLimitPerMinute: number;
  /** Prices for the configured models, from server configuration (read-only). */
  pricing: Record<string, ModelPrice | null>;
  canManage: boolean;
}

export interface AiBudget {
  monthlyTokenBudget: number;
  /** Tokens spent by finished requests this month (workspace time zone). */
  usedTokens: number;
  /** Tokens held by requests still in progress. */
  reservedTokens: number;
  remainingTokens: number;
}

export interface AiUsageRow {
  userId: string | null;
  feature: AiFeature;
  model: string;
  requests: number;
  failed: number;
  inputTokens: number;
  outputTokens: number;
  costEstimate: number | null;
  currency: string | null;
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------
/**
 * A deliberately generous estimate of input tokens: one token per two UTF-8
 * bytes. Malayalam takes three bytes per character, so it is never
 * underestimated. Used only to reserve budget; actual usage replaces it.
 */
export function estimateInputTokens(text: string): number {
  return Math.ceil(utf8Bytes(text) / 2) + 50;
}

/** UTF-8 byte length without relying on platform globals. */
export function utf8Bytes(text: string): number {
  let bytes = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** Tokens to reserve before a request: worst case input + the output cap. */
export function reservationFor(promptText: string, maxOutputTokens: number): number {
  return estimateInputTokens(promptText) + maxOutputTokens;
}

export function remainingBudget(b: Pick<AiBudget, 'monthlyTokenBudget' | 'usedTokens' | 'reservedTokens'>): number {
  return Math.max(0, b.monthlyTokenBudget - b.usedTokens - b.reservedTokens);
}

/** Estimated cost; null when no price is configured for the model. */
export function estimateCost(usage: AiUsageNumbers, price: ModelPrice | null | undefined): number | null {
  if (!price) return null;
  const cost = (usage.inputTokens * price.inputPerMTok + usage.outputTokens * price.outputPerMTok) / 1_000_000;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

/** "2026-12" for an instant in a time zone: budgets reset on the workspace's month. */
export function budgetMonth(instant: number | Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }).formatToParts(new Date(instant));
  const y = parts.find((p) => p.type === 'year')!.value;
  const m = parts.find((p) => p.type === 'month')!.value;
  return `${y}-${m}`;
}

/** Characters as platforms count them: Unicode code points (Malayalam-safe). */
export function codePointLength(text: string): number {
  return [...text].length;
}

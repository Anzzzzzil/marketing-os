/**
 * AI content drafting (Phase 5 M2): request options, the JSON the model must
 * return, and how a draft turns into the exact text "Use in Content Studio"
 * writes. Shared by API and web.
 *
 * Safety model: the server builds a review record for every variation (the
 * payload that would be written, its hash, claim flags and platform checks)
 * and stores it. Apply copies that stored payload only; the client never
 * sends the text. Acknowledgements are tied to the payload's hash.
 */
import { z } from 'zod';
import { AI_LANGUAGES, type AiLanguage } from './ai-model.ts';
import type { ClaimFlag } from './claims.ts';
import {
  CONTENT_FORMAT_LABELS,
  CONTENT_FORMATS,
  CONTENT_PLATFORM_LABELS,
  CONTENT_PLATFORMS,
  HASHTAG_WORD,
  isFormatFor,
  validateVariant,
  type ContentFormat,
  type ContentPlatform,
  type ValidationIssue,
} from './platform-rules.ts';

// ---------------------------------------------------------------------------
// Features and options
// ---------------------------------------------------------------------------
export const AI_DRAFT_FEATURES = ['ideas', 'caption', 'reel_script', 'youtube_description', 'adapt'] as const;
export type AiDraftFeature = (typeof AI_DRAFT_FEATURES)[number];

export const AI_DRAFT_FEATURE_LABELS: Record<AiDraftFeature, string> = {
  ideas: 'Ideas',
  caption: 'Captions',
  reel_script: 'Reel scripts',
  youtube_description: 'YouTube',
  adapt: 'Adapt',
};

export const AI_TONES = ['professional', 'warm', 'premium', 'informative', 'friendly'] as const;
export type AiTone = (typeof AI_TONES)[number];
export const AI_TONE_LABELS: Record<AiTone, string> = {
  professional: 'Professional',
  warm: 'Warm',
  premium: 'Premium',
  informative: 'Informative',
  friendly: 'Friendly',
};

export const AI_STYLES = ['storytelling', 'educational', 'behind_the_scenes', 'list', 'question'] as const;
export type AiStyle = (typeof AI_STYLES)[number];
export const AI_STYLE_LABELS: Record<AiStyle, string> = {
  storytelling: 'Storytelling',
  educational: 'Educational',
  behind_the_scenes: 'Behind the scenes',
  list: 'List',
  question: 'Question',
};

/** How many variations (ideas for "ideas") each feature returns. */
export const DRAFT_VARIATIONS: Record<AiDraftFeature, { min: number; max: number; default: number }> = {
  ideas: { min: 3, max: 10, default: 5 },
  caption: { min: 1, max: 5, default: 3 },
  reel_script: { min: 1, max: 3, default: 2 },
  youtube_description: { min: 1, max: 3, default: 2 },
  adapt: { min: 1, max: 3, default: 2 },
};

const ALL_TARGETS = CONTENT_FORMATS as Record<ContentPlatform, readonly ContentFormat[]>;
/** Platforms and formats each feature can write for. */
export const DRAFT_TARGETS: Record<AiDraftFeature, Partial<Record<ContentPlatform, readonly ContentFormat[]>>> = {
  ideas: ALL_TARGETS,
  caption: { instagram: ['post', 'carousel', 'reel', 'story'], facebook: ['post', 'reel', 'story'] },
  reel_script: { instagram: ['reel'], facebook: ['reel'], youtube: ['short'] },
  youtube_description: { youtube: ['short', 'video'] },
  adapt: ALL_TARGETS,
};

/** Output token caps (worst case reserved from the budget before each call). */
export function draftMaxTokens(feature: AiDraftFeature, variations: number): number {
  const per = { ideas: 0, caption: 500, reel_script: 1200, youtube_description: 1200, adapt: 600 }[feature];
  return Math.min(6000, feature === 'ideas' ? 1500 : per * variations);
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------
const id = z.string().min(1).max(64);

export interface DraftRequest {
  feature: AiDraftFeature;
  language: AiLanguage;
  variations: number;
  platform: ContentPlatform | null;
  format: ContentFormat | null;
  tone: AiTone;
  style: AiStyle;
  topic: string;
  contentId: string | null;
  campaignId: string | null;
  sourceText: string;
  /** Only on regenerations: what the person wants changed. */
  feedback: string;
}

export const DraftRequestSchema = z
  .object({
    feature: z.enum(AI_DRAFT_FEATURES),
    language: z.enum(AI_LANGUAGES),
    variations: z.number().int().min(1).max(10).optional(),
    platform: z.enum(CONTENT_PLATFORMS).nullable().optional(),
    format: z.string().max(20).nullable().optional(),
    tone: z.enum(AI_TONES).default('warm'),
    style: z.enum(AI_STYLES).default('storytelling'),
    topic: z.string().trim().max(2000, 'Keep the topic under 2,000 characters.').default(''),
    contentId: id.nullable().default(null),
    campaignId: id.nullable().default(null),
    sourceText: z.string().trim().max(5000, 'Keep the text to adapt under 5,000 characters.').default(''),
  })
  .strict()
  .superRefine((v, ctx) => {
    const lim = DRAFT_VARIATIONS[v.feature];
    if (v.variations !== undefined && (v.variations < lim.min || v.variations > lim.max)) {
      ctx.addIssue({ code: 'custom', path: ['variations'], message: `Choose between ${lim.min} and ${lim.max}.` });
    }
    const targets = DRAFT_TARGETS[v.feature];
    if (v.platform && !targets[v.platform]) {
      ctx.addIssue({ code: 'custom', path: ['platform'], message: `${AI_DRAFT_FEATURE_LABELS[v.feature]} can't be written for ${CONTENT_PLATFORM_LABELS[v.platform]}.` });
    } else if (v.platform && v.format && !(targets[v.platform] as readonly string[]).includes(v.format)) {
      ctx.addIssue({ code: 'custom', path: ['format'], message: 'That format is not available for this platform.' });
    }
    if (v.format && !v.platform && v.feature !== 'ideas') {
      ctx.addIssue({ code: 'custom', path: ['platform'], message: 'Choose a platform.' });
    }
    if (v.feature === 'adapt') {
      if (!v.platform) ctx.addIssue({ code: 'custom', path: ['platform'], message: 'Choose the platform to adapt for.' });
      if (!v.sourceText) ctx.addIssue({ code: 'custom', path: ['sourceText'], message: 'Paste the text to adapt.' });
    } else {
      if (v.sourceText) ctx.addIssue({ code: 'custom', path: ['sourceText'], message: 'Source text is only used when adapting.' });
      if (!v.topic && !v.contentId) ctx.addIssue({ code: 'custom', path: ['topic'], message: 'Describe the topic or pick a content item.' });
    }
  })
  .transform((v): DraftRequest => {
    const targets = DRAFT_TARGETS[v.feature];
    const platform: ContentPlatform | null =
      v.platform ?? (v.feature === 'ideas' ? null : (Object.keys(targets)[0] as ContentPlatform));
    const format: ContentFormat | null = platform
      ? ((v.format as ContentFormat | null | undefined) ?? targets[platform]![0]!)
      : null;
    return {
      feature: v.feature, language: v.language, variations: v.variations ?? DRAFT_VARIATIONS[v.feature].default,
      platform, format, tone: v.tone, style: v.style, topic: v.topic, contentId: v.contentId, campaignId: v.campaignId,
      sourceText: v.sourceText, feedback: '',
    };
  });
export type DraftRequestInput = z.input<typeof DraftRequestSchema>;

export const RegenerateSchema = z
  .object({
    feedback: z.string().trim().max(500, 'Keep feedback under 500 characters.').default(''),
    language: z.enum(AI_LANGUAGES).optional(),
  })
  .strict();

export const EditDraftSchema = z.object({ output: z.unknown() }).strict();

const hash = z.string().regex(/^[0-9a-f]{64}$/, 'Unknown version of this draft.');
const variationIndex = z.number().int().min(0).max(19);

export const AcknowledgeFlagsSchema = z
  .object({ variationIndex, contentHash: hash, flagIds: z.array(z.string().min(1).max(40)).max(200) })
  .strict();

export const ApplyDraftSchema = z
  .object({
    variationIndex,
    contentHash: hash,
    target: z.enum(['new_content', 'existing_content']),
    contentId: id.optional(),
    title: z.string().trim().min(1, 'Give the content a title.').max(200).optional(),
    campaignId: id.nullable().optional(),
    replaceExisting: z.boolean().default(false),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.target === 'existing_content') {
      if (!v.contentId) ctx.addIssue({ code: 'custom', path: ['contentId'], message: 'Choose the content to add this to.' });
      if (v.title !== undefined || v.campaignId !== undefined) {
        ctx.addIssue({ code: 'custom', path: ['target'], message: 'Title and campaign are only set for new content.' });
      }
    } else if (v.contentId) {
      ctx.addIssue({ code: 'custom', path: ['contentId'], message: 'New content does not take a content ID.' });
    }
  });
export type ApplyDraftInput = z.infer<typeof ApplyDraftSchema>;

export const GenerationListQuerySchema = z.object({
  feature: z.string().max(40).optional(),
  status: z.enum(['pending', 'draft', 'applied', 'rejected', 'failed']).optional(),
  contentId: id.optional(),
});

// ---------------------------------------------------------------------------
// What the model returns (validated on the server; also used for edits)
// ---------------------------------------------------------------------------
const s = (max: number) => z.string().trim().max(max);
/** Enum that accepts any capitalisation (structured output may change case). */
const looseEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess((v) => (typeof v === 'string' ? v.trim().toLowerCase() : v), z.enum(values));
const hashtagList = z.array(s(80)).max(15);

export const IdeaSchema = z.object({
  title: s(150).min(1),
  angle: s(400),
  platform: looseEnum(CONTENT_PLATFORMS),
  format: s(20),
  hook: s(300),
  whyItFits: s(400),
});
export const CaptionVariationSchema = z.object({
  angle: s(150),
  hook: s(300).min(1),
  body: s(2000),
  cta: s(200),
  hashtags: hashtagList,
});
export const ReelBeatSchema = z.object({
  atSeconds: z.number().int().min(0).max(180),
  visual: s(300),
  voiceover: s(400),
  onScreenText: s(150),
});
export const ReelVariationSchema = z.object({
  concept: s(400).min(1),
  durationSeconds: z.number().int().min(5).max(180),
  hook: s(200).min(1),
  beats: z.array(ReelBeatSchema).min(1).max(12),
  cta: s(200),
  caption: s(1500),
  hashtags: hashtagList,
});
export const YoutubeVariationSchema = z.object({
  title: s(150).min(1),
  description: s(5500),
  tags: z.array(s(100)).max(40),
  hashtags: hashtagList,
});
export const AdaptVariationSchema = z.object({
  angle: s(150),
  title: s(150),
  caption: s(3000),
  hashtags: hashtagList,
});

export type Idea = z.infer<typeof IdeaSchema>;
export type CaptionVariation = z.infer<typeof CaptionVariationSchema>;
export type ReelVariation = z.infer<typeof ReelVariationSchema>;
export type YoutubeVariation = z.infer<typeof YoutubeVariationSchema>;
export type AdaptVariation = z.infer<typeof AdaptVariationSchema>;

export type DraftOutput =
  | { ideas: Idea[] }
  | { variations: CaptionVariation[] }
  | { variations: ReelVariation[] }
  | { variations: YoutubeVariation[] }
  | { variations: AdaptVariation[] };

/** The schema for a feature's answer with at most `max` variations. */
export function draftOutputSchema(feature: AiDraftFeature, max: number): z.ZodType<DraftOutput> {
  switch (feature) {
    case 'ideas':
      return z.object({ ideas: z.array(IdeaSchema).min(1).max(max) });
    case 'caption':
      return z.object({ variations: z.array(CaptionVariationSchema).min(1).max(max) });
    case 'reel_script':
      return z.object({ variations: z.array(ReelVariationSchema).min(1).max(max) });
    case 'youtube_description':
      return z.object({ variations: z.array(YoutubeVariationSchema).min(1).max(max) });
    case 'adapt':
      return z.object({ variations: z.array(AdaptVariationSchema).min(1).max(max) });
  }
}

/** Number of variations (or ideas) in a validated output. */
export function variationCount(output: unknown): number {
  const o = output as { ideas?: unknown[]; variations?: unknown[] } | null;
  return o?.ideas?.length ?? o?.variations?.length ?? 0;
}

// ---------------------------------------------------------------------------
// Payloads: exactly what "Use in Content Studio" writes
// ---------------------------------------------------------------------------
export type DraftPayload =
  | { kind: 'idea'; title: string; brief: string; platform: ContentPlatform | null; format: ContentFormat | null }
  | {
      kind: 'variant';
      platform: ContentPlatform;
      format: ContentFormat;
      title: string;
      caption: string;
      hashtags: string[];
      tags: string[];
      /** Script or notes; becomes the brief when a new content item is created. */
      brief: string;
    };

/** "#Steel Windows" -> "SteelWindows"; drops anything that isn't a valid hashtag. */
export function cleanHashtags(list: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    const h = raw.replace(/^#+/, '').replace(/[\s#]+/g, '');
    if (!HASHTAG_WORD.test(h) || seen.has(h.toLowerCase())) continue;
    seen.add(h.toLowerCase());
    out.push(h);
  }
  return out.slice(0, 30);
}

export function cleanTags(list: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    const t = raw.replace(/[,<>#]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
  }
  return out.slice(0, 60);
}

/** Join caption parts with blank lines, skipping empty parts and a repeated CTA. */
export function assembleCaption(parts: string[]): string {
  const kept: string[] = [];
  for (const p of parts.map((x) => x.trim()).filter(Boolean)) {
    if (!kept.some((k) => k.includes(p))) kept.push(p);
  }
  return kept.join('\n\n');
}

function reelBrief(v: ReelVariation): string {
  const lines = [
    `Concept: ${v.concept}`,
    `Length: ${v.durationSeconds} seconds`,
    `Hook (first 3 seconds): ${v.hook}`,
    '',
    ...v.beats.map((b) => {
      const parts = [b.visual && `Visual: ${b.visual}`, b.voiceover && `Voiceover: ${b.voiceover}`, b.onScreenText && `On screen: ${b.onScreenText}`];
      return `${b.atSeconds}s - ${parts.filter(Boolean).join(' | ')}`;
    }),
  ];
  if (v.cta) lines.push('', `CTA: ${v.cta}`);
  return lines.join('\n').slice(0, 5000);
}

/** The payload for every variation of a validated output. */
export function buildPayloads(request: DraftRequest, output: DraftOutput): DraftPayload[] {
  if ('ideas' in output) {
    return output.ideas.map((idea) => {
      const platform = idea.platform as ContentPlatform;
      const format = isFormatFor(platform, idea.format.toLowerCase()) ? (idea.format.toLowerCase() as ContentFormat) : CONTENT_FORMATS[platform][0];
      const brief = [
        idea.angle && `Angle: ${idea.angle}`,
        idea.hook && `Hook: ${idea.hook}`,
        idea.whyItFits && `Why it fits: ${idea.whyItFits}`,
        `Suggested: ${CONTENT_PLATFORM_LABELS[platform]} ${CONTENT_FORMAT_LABELS[format]}`,
      ].filter(Boolean).join('\n');
      return { kind: 'idea', title: idea.title.slice(0, 200), brief, platform, format };
    });
  }
  const platform = request.platform!;
  const format = request.format!;
  const base = { kind: 'variant' as const, platform, format };
  switch (request.feature) {
    case 'caption':
      return (output.variations as CaptionVariation[]).map((v) => ({
        ...base, title: '', caption: assembleCaption([v.hook, v.body, v.cta]), hashtags: cleanHashtags(v.hashtags), tags: [], brief: '',
      }));
    case 'reel_script':
      return (output.variations as ReelVariation[]).map((v) => ({
        ...base, title: platform === 'youtube' ? v.hook.slice(0, 150) : '', caption: assembleCaption([v.caption, v.cta]),
        hashtags: cleanHashtags(v.hashtags), tags: [], brief: reelBrief(v),
      }));
    case 'youtube_description':
      return (output.variations as YoutubeVariation[]).map((v) => ({
        ...base, title: v.title, caption: v.description, hashtags: cleanHashtags(v.hashtags), tags: cleanTags(v.tags), brief: '',
      }));
    default:
      return (output.variations as AdaptVariation[]).map((v) => ({
        ...base, title: platform === 'youtube' ? v.title : '', caption: v.caption, hashtags: cleanHashtags(v.hashtags), tags: [], brief: '',
      }));
  }
}

/** Fixed key order, so the same payload always gives the same hash. */
export function canonicalPayload(p: DraftPayload): string {
  return p.kind === 'idea'
    ? JSON.stringify(['idea', p.title, p.brief, p.platform, p.format])
    : JSON.stringify(['variant', p.platform, p.format, p.title, p.caption, p.hashtags, p.tags, p.brief]);
}

/** All the text of a payload, for the claims checker. */
export function payloadText(p: DraftPayload): string {
  return p.kind === 'idea'
    ? `${p.title}\n${p.brief}`
    : [p.title, p.caption, p.brief, p.hashtags.map((h) => `#${h}`).join(' '), p.tags.join(', ')].filter(Boolean).join('\n');
}

/** Platform checks for the text (media is added later in Content Studio, so media rules are skipped). */
export function payloadIssues(p: DraftPayload): ValidationIssue[] {
  if (p.kind === 'idea') {
    return p.title.trim() ? [] : [{ level: 'error', field: 'title', message: 'The idea needs a title.' }];
  }
  return validateVariant(p, []).filter((i) => i.field !== 'media');
}

// ---------------------------------------------------------------------------
// Review records and acknowledgements
// ---------------------------------------------------------------------------
export interface VariationReview {
  index: number;
  /** SHA-256 of canonicalPayload(payload), hex. */
  hash: string;
  payload: DraftPayload;
  flags: ClaimFlag[];
  issues: ValidationIssue[];
  /** True when a platform rule fails: the variation can't be used until edited. */
  blocked: boolean;
}

export interface AiAcknowledgement {
  variationIndex: number;
  contentHash: string;
  flagIds: string[];
  acknowledgedBy: string;
  acknowledgedAt: string;
}

export interface AppliedRefs {
  contentId: string;
  variantId: string | null;
}

/** Codes the apply/acknowledge endpoints return, with what each means for the screen. */
export const AI_APPLY_ERRORS = {
  already_applied: 'This draft has already been used.',
  not_draft: 'Only drafts can be used.',
  stale_content: 'This draft changed since you reviewed it. Review it again.',
  acknowledgement_required: 'Tick every flagged claim to confirm you have checked it.',
  flags_mismatch: 'The flags changed. Review them again.',
  apply_blocked: 'Fix the platform-rule errors in this draft first.',
  content_not_draft: 'Move this content back to Draft first.',
  variant_exists: 'This content already has that platform version. Confirm you want to replace it.',
  invalid_target: 'Ideas can only be used as new content.',
  variation_not_found: 'That variation does not exist.',
} as const;
export type AiApplyErrorCode = keyof typeof AI_APPLY_ERRORS;

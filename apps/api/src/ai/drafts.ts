/**
 * Prompts and settings for each drafting feature (Phase 5 M2). Instructions
 * are written here, on the server; everything from people or stored records
 * goes into <data> blocks (see prompt.ts). The answer is validated against
 * the feature's schema and reviewed (review.ts) before it is saved as a draft.
 */
import {
  AI_STYLE_LABELS,
  AI_TONE_LABELS,
  CONTENT_FORMAT_LABELS,
  CONTENT_PLATFORM_LABELS,
  LIMITS,
  draftMaxTokens,
  draftOutputSchema,
  type DraftOutput,
  type DraftRequest,
} from '@mos/shared';
import type { AiRunRequest } from './service.ts';
import { dataBlock } from './prompt.ts';
import type { DraftContext } from './context.ts';
import { allFlags, buildReview } from './review.ts';

const PLATFORM_RULES: Record<string, string> = {
  instagram: `Instagram: caption at most ${LIMITS.instagramCaption} characters; at most ${LIMITS.instagramHashtags} hashtags in total; the first line must work before "... more".`,
  facebook: 'Facebook: keep posts short and conversational; hashtags are optional (0-3).',
  youtube: `YouTube: title at most ${LIMITS.youtubeTitle} characters; description at most ${LIMITS.youtubeDescription} characters; tags at most ${LIMITS.youtubeTags} characters in total; at most 3 hashtags.`,
};

const HARD_RULES = [
  'Never state prices, discounts, offers, warranties, guarantees, delivery or installation times, statistics or figures unless they appear in the approved facts.',
  'Never write customer testimonials, reviews or quotes, or attribute words to real people.',
  'Never use any of the prohibited claims, or reworded versions of them.',
  'Prefer the approved CTAs and the brand hashtags. Hashtags have no spaces and no # inside the list.',
  'Each variation must take a genuinely different angle, not a rewording.',
  'Do not label the text as AI-written; the app does that.',
].join(' ');

const FEATURE_INSTRUCTIONS: Record<DraftRequest['feature'], string> = {
  ideas:
    'Suggest content ideas for this brand. Each idea needs a short working title, the angle, the best platform and format ' +
    '(platform one of instagram, facebook, youtube; format one of reel, post, carousel, story, short, video), a hook and one line on why it fits the brand. ' +
    'Avoid repeating the recent titles.',
  caption:
    'Write social media captions. Each variation has a hook (the first line), a body, a call to action and hashtags. ' +
    'Do not put hashtags inside the hook, body or CTA.',
  reel_script:
    'Write short vertical video concepts with scripts. Each has a concept, a length in seconds, a hook for the first 3 seconds, ' +
    'timed beats (each with the visual, the voiceover and the on-screen text), a CTA, a short post caption and hashtags. ' +
    'Beats are in time order and fit within the length.',
  youtube_description:
    'Write YouTube titles, descriptions and tags. The first two lines of the description must make sense on their own. ' +
    'Tags are search phrases (they may contain spaces). Hashtags are separate.',
  adapt:
    'Adapt the source text for the target platform and format. Keep the meaning and every fact; do not add new facts. ' +
    'Change length, structure and tone to suit the platform. For YouTube also give a title.',
};

function target(req: DraftRequest): string {
  if (!req.platform || !req.format) return 'Target platform: any';
  return `Target platform: ${req.platform} ${req.format} (${CONTENT_PLATFORM_LABELS[req.platform]} ${CONTENT_FORMAT_LABELS[req.format]})`;
}

export function draftInstructions(req: DraftRequest): string {
  const count = req.feature === 'ideas' ? `Return exactly ${req.variations} ideas.` : `Return exactly ${req.variations} variations.`;
  const rules = req.platform ? PLATFORM_RULES[req.platform] : Object.values(PLATFORM_RULES).join(' ');
  return [
    FEATURE_INSTRUCTIONS[req.feature],
    target(req),
    count,
    `Tone: ${AI_TONE_LABELS[req.tone]}. Style: ${AI_STYLE_LABELS[req.style]}.`,
    `Platform rules: ${rules}`,
    HARD_RULES,
    req.feedback ? 'A previous draft and the reviewer\'s feedback are included. Write new variations that address the feedback.' : '',
  ].filter(Boolean).join('\n');
}

export function draftPrompt(req: DraftRequest, c: DraftContext, previous?: unknown): string {
  const b = c.brand;
  const blocks = [
    dataBlock('brand_profile', {
      name: b.name, voice: b.voice, targetAudience: b.targetAudience, products: b.products,
      approvedFacts: b.approvedFacts, prohibitedClaims: b.prohibitedClaims, approvedCtas: b.approvedCtas, brandHashtags: b.hashtags,
    }),
  ];
  if (c.campaign) {
    blocks.push(dataBlock('campaign', { name: c.campaign.name, objective: c.campaign.objective, startDate: c.campaign.startDate, endDate: c.campaign.endDate }));
  }
  if (c.content) {
    blocks.push(dataBlock('content_item', { title: c.content.title, objective: c.content.objective, brief: c.content.brief, callToAction: c.content.cta }));
  }
  if (c.recentTitles.length) blocks.push(dataBlock('recent_titles', c.recentTitles));
  if (req.topic) blocks.push(dataBlock('request', req.topic));
  if (req.sourceText) blocks.push(dataBlock('source_text', req.sourceText));
  if (previous !== undefined) blocks.push(dataBlock('previous_draft', previous));
  if (req.feedback) blocks.push(dataBlock('feedback', req.feedback));
  return blocks.join('\n\n');
}

/** A short, non-sensitive line for the history list. */
export function draftSummary(req: DraftRequest): string {
  const where = req.platform && req.format ? ` · ${CONTENT_PLATFORM_LABELS[req.platform]} ${CONTENT_FORMAT_LABELS[req.format]}` : '';
  const what = (req.topic || req.sourceText).replace(/\s+/g, ' ').slice(0, 80);
  return `${what || 'Linked content'}${where}${req.feedback ? ' · regenerated' : ''}`;
}

/** Everything AiService.run needs for one draft request. */
export function draftRun(
  req: DraftRequest,
  c: DraftContext,
  opts: { previous?: unknown; parentId?: string | null } = {},
): AiRunRequest<DraftOutput> {
  return {
    feature: req.feature,
    modelRole: 'draft',
    language: req.language,
    inputSummary: draftSummary(req),
    instructions: draftInstructions(req),
    prompt: draftPrompt(req, c, opts.previous),
    schema: draftOutputSchema(req.feature, req.variations),
    maxTokens: draftMaxTokens(req.feature, req.variations),
    request: req,
    parentId: opts.parentId ?? null,
    review: (output) => buildReview(req, output, c.brand),
    flags: (output) => allFlags(buildReview(req, output, c.brand)),
  };
}

import { describe, expect, it } from 'vitest';
import {
  ApplyDraftSchema,
  DraftRequestSchema,
  NO_FLAGS_NOTE,
  VariantSchema,
  assembleCaption,
  buildPayloads,
  canonicalPayload,
  checkClaims,
  cleanHashtags,
  cleanTags,
  countHashtags,
  draftMaxTokens,
  draftOutputSchema,
  payloadIssues,
  validateVariant,
  youtubeTagsLength,
  type DraftRequest,
} from '../src/index.ts';

const brand = {
  approvedFacts: ['Steel windows with 10 year anti-rust coating', 'Every home has a story'],
  prohibitedClaims: ['Unbreakable', 'Cheapest in Kerala'],
  approvedCtas: ['DM us for a free site visit'],
};
const cats = (text: string) => checkClaims(text, brand).map((f) => f.category);

describe('claims checker', () => {
  it('flags prices, offers, warranties, delivery promises and absolute claims in English', () => {
    expect(cats('Only ₹4,500 per sq ft')).toEqual(expect.arrayContaining(['price']));
    expect(cats('Diwali offer: 20% off')).toEqual(expect.arrayContaining(['discount']));
    expect(cats('Comes with a warranty you can trust')).toContain('warranty');
    expect(cats('Installed within 3 days')).toContain('delivery');
    expect(cats('The best windows in Kerala, 100% rust free')).toEqual(expect.arrayContaining(['absolute']));
    expect(cats('Customers say they love it')).toContain('testimonial');
    expect(cats('"These windows changed our home completely" - Anil')).toContain('testimonial');
  });

  it('flags the same kinds of claims in Malayalam, including Malayalam digits', () => {
    expect(cats('വെറും ൪൫൦൦ രൂപ മാത്രം')).toContain('price');
    expect(cats('ദീപാവലി ഓഫർ ഇപ്പോൾ')).toContain('discount');
    expect(cats('പത്ത് വർഷത്തെ വാറന്റി')).toContain('warranty');
    expect(cats('ഏറ്റവും മികച്ച ജനാലകൾ')).toContain('absolute');
    expect(cats('മൂന്ന് ദിവസത്തിനുള്ളിൽ ഫിറ്റിംഗ്')).toContain('delivery');
  });

  it("flags the brand's prohibited claims in any case", () => {
    const flags = checkClaims('Our UNBREAKABLE steel', brand);
    expect(flags.find((f) => f.category === 'prohibited')).toMatchObject({ match: 'Unbreakable', approvedFact: false });
  });

  it('flags figures, marking those found in the approved facts but still showing them', () => {
    const flags = checkClaims('A 10 year coating and 25 colours', brand);
    const figures = flags.filter((f) => f.category === 'unverified_number');
    expect(figures.map((f) => [f.match, f.approvedFact])).toEqual([['10 year', true], ['25', false]]);
    expect(cats('5 window styles for Kerala homes')).toEqual([]);
  });

  it('marks wording from an approved CTA but keeps the flag', () => {
    const free = checkClaims('DM us for a free site visit', brand).find((f) => f.category === 'discount');
    expect(free).toMatchObject({ match: 'free', approvedFact: true });
  });

  it('gives stable ids for the same text and ignores hashtags', () => {
    const a = checkClaims('Best price ₹999 and best finish', brand);
    expect(a.map((f) => f.id)).toEqual(checkClaims('Best price ₹999 and best finish', brand).map((f) => f.id));
    expect(a.filter((f) => f.category === 'absolute').map((f) => f.id)).toEqual(['absolute:0', 'absolute:1']);
    expect(cats('#2026homes #best')).toEqual([]);
  });

  it('never calls an unflagged draft safe', () => {
    expect(checkClaims('Every home has a story.', brand)).toEqual([]);
    expect(NO_FLAGS_NOTE).not.toMatch(/\bsafe\b/i);
    expect(NO_FLAGS_NOTE).toMatch(/Review before use/);
  });
});

describe('Malayalam hashtags (Phase 3 fix)', () => {
  it('counts Malayalam hashtags written in the caption', () => {
    expect(countHashtags('മഴക്കാലം #കേരളം #സ്റ്റീൽ_ജനാല', [])).toBe(2);
    expect(countHashtags('#കേരളം', ['കേരളം'])).toBe(1);
  });

  it('saves Malayalam hashtags on a platform version', () => {
    const v = VariantSchema.parse({ platform: 'instagram', format: 'post', hashtags: ['#കേരളം', 'സ്റ്റീൽ_ജനാല'] });
    expect(v.hashtags).toEqual(['കേരളം', 'സ്റ്റീൽ_ജനാല']);
    expect(VariantSchema.safeParse({ platform: 'instagram', format: 'post', hashtags: ['bad tag'] }).success).toBe(false);
  });
});

describe('YouTube tags', () => {
  it('counts commas and quotes the way YouTube does', () => {
    expect(youtubeTagsLength([])).toBe(0);
    expect(youtubeTagsLength(['steel', 'kerala homes'])).toBe(5 + 14 + 1);
  });

  it('allows tags on YouTube only, up to 500 characters', () => {
    expect(VariantSchema.safeParse({ platform: 'youtube', format: 'short', tags: ['steel windows'] }).success).toBe(true);
    expect(VariantSchema.safeParse({ platform: 'instagram', format: 'reel', tags: ['steel'] }).success).toBe(false);
    const many = Array.from({ length: 60 }, (_, i) => `tag number ${i}`);
    expect(VariantSchema.safeParse({ platform: 'youtube', format: 'video', tags: many }).success).toBe(false);
    const issues = validateVariant({ platform: 'instagram', format: 'post', title: '', caption: 'x', hashtags: [], tags: ['a'] }, []);
    expect(issues.some((i) => i.field === 'tags' && i.level === 'error')).toBe(true);
  });
});

describe('draft requests', () => {
  it('fills defaults: platform, format and variation count per feature', () => {
    const r = DraftRequestSchema.parse({ feature: 'caption', language: 'ml', topic: 'Monsoon' });
    expect(r).toMatchObject({ platform: 'instagram', format: 'post', variations: 3, tone: 'warm', feedback: '' });
    expect(DraftRequestSchema.parse({ feature: 'ideas', language: 'en', topic: 'x' })).toMatchObject({ platform: null, format: null, variations: 5 });
    expect(DraftRequestSchema.parse({ feature: 'reel_script', language: 'en', topic: 'x', platform: 'youtube' }).format).toBe('short');
  });

  it('refuses unknown fields, impossible targets and out-of-range counts', () => {
    const bad = (body: object) => DraftRequestSchema.safeParse(body).success;
    expect(bad({ feature: 'caption', language: 'en', topic: 'x', status: 'published' })).toBe(false);
    expect(bad({ feature: 'caption', language: 'en', topic: 'x', platform: 'youtube' })).toBe(false);
    expect(bad({ feature: 'youtube_description', language: 'en', topic: 'x', platform: 'youtube', format: 'reel' })).toBe(false);
    expect(bad({ feature: 'caption', language: 'en', topic: 'x', variations: 6 })).toBe(false);
    expect(bad({ feature: 'ideas', language: 'en', topic: 'x', variations: 2 })).toBe(false);
    expect(bad({ feature: 'caption', language: 'fr', topic: 'x' })).toBe(false);
    expect(bad({ feature: 'caption', language: 'en' })).toBe(false);
    expect(bad({ feature: 'adapt', language: 'en', platform: 'facebook' })).toBe(false);
    expect(bad({ feature: 'caption', language: 'en', topic: 'x', sourceText: 'y' })).toBe(false);
    expect(bad({ feature: 'adapt', language: 'en', platform: 'facebook', sourceText: 'Some post' })).toBe(true);
  });

  it('caps output tokens per feature', () => {
    expect(draftMaxTokens('ideas', 10)).toBe(1500);
    expect(draftMaxTokens('caption', 3)).toBe(1500);
    expect(draftMaxTokens('reel_script', 3)).toBe(3600);
    expect(draftMaxTokens('caption', 50)).toBe(6000);
  });
});

describe('apply requests', () => {
  const hash = 'a'.repeat(64);
  it('accepts only the variation, the reviewed hash and the destination', () => {
    expect(ApplyDraftSchema.safeParse({ variationIndex: 0, contentHash: hash, target: 'new_content', title: 'New' }).success).toBe(true);
    expect(ApplyDraftSchema.safeParse({ variationIndex: 0, contentHash: hash, target: 'existing_content', contentId: 'c6' }).success).toBe(true);
  });

  it('rejects client-supplied text, statuses and schedules', () => {
    for (const extra of [{ caption: 'x' }, { variant: {} }, { status: 'published' }, { scheduledAt: '2027-01-01T00:00:00Z' }, { assigneeId: 'u' }, { platform: 'youtube' }]) {
      expect(ApplyDraftSchema.safeParse({ variationIndex: 0, contentHash: hash, target: 'new_content', ...extra }).success).toBe(false);
    }
    expect(ApplyDraftSchema.safeParse({ variationIndex: 0, contentHash: 'abc', target: 'new_content' }).success).toBe(false);
    expect(ApplyDraftSchema.safeParse({ variationIndex: 0, contentHash: hash, target: 'existing_content' }).success).toBe(false);
    expect(ApplyDraftSchema.safeParse({ variationIndex: 0, contentHash: hash, target: 'existing_content', contentId: 'c6', title: 'x' }).success).toBe(false);
  });
});

describe('payloads', () => {
  const req = (over: Partial<DraftRequest>): DraftRequest =>
    DraftRequestSchema.parse({ feature: 'caption', language: 'en', topic: 't', ...over }) as DraftRequest;

  it('assembles captions from hook, body and CTA without repeating the CTA', () => {
    expect(assembleCaption(['Hook', '', 'Body. DM us', 'DM us'])).toBe('Hook\n\nBody. DM us');
    const out = draftOutputSchema('caption', 3).parse({
      variations: [{ angle: 'a', hook: 'Rain again?', body: 'Steel holds.', cta: 'DM us', hashtags: ['#Steel Windows', 'കേരളം', 'bad-tag!', 'steelwindows'] }],
    });
    const [p] = buildPayloads(req({}), out);
    expect(p).toMatchObject({ kind: 'variant', platform: 'instagram', format: 'post', caption: 'Rain again?\n\nSteel holds.\n\nDM us' });
    expect(p!.kind === 'variant' && p!.hashtags).toEqual(['SteelWindows', 'കേരളം']);
  });

  it('turns reel scripts into a caption plus a timed brief', () => {
    const out = draftOutputSchema('reel_script', 1).parse({
      variations: [{ concept: 'Rain test', durationSeconds: 30, hook: 'Watch this', cta: 'DM us', caption: 'Rain-proof.', hashtags: [], beats: [{ atSeconds: 0, visual: 'Rain', voiceover: 'Listen', onScreenText: 'Rain test' }] }],
    });
    const [p] = buildPayloads(req({ feature: 'reel_script' }), out);
    expect(p!.kind === 'variant' && p!.brief).toContain('0s - Visual: Rain | Voiceover: Listen | On screen: Rain test');
  });

  it('keeps YouTube tags and flags a long title as a blocking issue', () => {
    const out = draftOutputSchema('youtube_description', 1).parse({
      variations: [{ title: 'T'.repeat(120), description: 'D', tags: ['steel windows', 'steel windows', 'a,b'], hashtags: [] }],
    });
    const [p] = buildPayloads(req({ feature: 'youtube_description' }), out);
    expect(p!.kind === 'variant' && p!.tags).toEqual(['steel windows', 'a b']);
    expect(payloadIssues(p!).some((i) => i.level === 'error' && i.field === 'title')).toBe(true);
    expect(payloadIssues(p!).some((i) => i.field === 'media')).toBe(false);
  });

  it('normalises idea platforms and formats from the model', () => {
    const out = draftOutputSchema('ideas', 3).parse({
      ideas: [{ title: 'Idea', angle: 'a', platform: 'Instagram', format: 'Shorts', hook: 'h', whyItFits: 'w' }],
    });
    const [p] = buildPayloads(req({ feature: 'ideas' }), out);
    expect(p).toMatchObject({ kind: 'idea', platform: 'instagram', format: 'reel' });
  });

  it('gives a canonical form that changes when any text changes', () => {
    const p = { kind: 'variant' as const, platform: 'instagram' as const, format: 'post' as const, title: '', caption: 'A', hashtags: ['x'], tags: [], brief: '' };
    expect(canonicalPayload(p)).toBe(canonicalPayload({ ...p }));
    expect(canonicalPayload(p)).not.toBe(canonicalPayload({ ...p, caption: 'A ' }));
    expect(canonicalPayload(p)).not.toBe(canonicalPayload({ ...p, hashtags: ['y'] }));
  });

  it('cleans tag and hashtag lists', () => {
    expect(cleanHashtags(['##Kerala', 'kerala', 'two words'])).toEqual(['Kerala', 'twowords']);
    expect(cleanTags([' steel  windows ', '<b>', ''])).toEqual(['steel windows', 'b']);
  });
});

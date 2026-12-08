import { describe, expect, it } from 'vitest';
import {
  CONTENT_TRANSITIONS,
  ContentStatusSchema,
  VariantSchema,
  canEditContent,
  canReschedule,
  checkContentTransition,
  countHashtags,
  readyToSchedule,
  validateVariant,
  type ContentActor,
  type ContentVariant,
  type MediaAsset,
  type RuleMedia,
  type RuleVariant,
} from '../src/index.ts';

const actor = (role: ContentActor['role'], extra: Partial<ContentActor> = {}): ContentActor => ({
  role,
  isOwner: false,
  isReviewer: false,
  ...extra,
});

const video = (p: Partial<RuleMedia> = {}): RuleMedia => ({ id: 'v', name: 'clip.mp4', kind: 'video', width: 1080, height: 1920, durationSeconds: 30, ...p });
const image = (p: Partial<RuleMedia> = {}): RuleMedia => ({ id: 'i', name: 'photo.jpg', kind: 'image', width: 1080, height: 1350, durationSeconds: null, ...p });
const variant = (p: Partial<RuleVariant>): RuleVariant => ({ platform: 'instagram', format: 'reel', title: '', caption: 'Hello', hashtags: [], ...p });
const errors = (issues: ReturnType<typeof validateVariant>) => issues.filter((i) => i.level === 'error');
const warnings = (issues: ReturnType<typeof validateVariant>) => issues.filter((i) => i.level === 'warning');

describe('content workflow permissions', () => {
  it('lets the owner (a creator) move their draft forward', () => {
    expect(checkContentTransition('draft', 'in_production', actor('content_creator', { isOwner: true })).ok).toBe(true);
    expect(checkContentTransition('in_production', 'submitted', actor('content_creator', { isOwner: true })).ok).toBe(true);
  });

  it('stops non-owners and designers from moving content', () => {
    expect(checkContentTransition('draft', 'submitted', actor('content_creator')).ok).toBe(false);
    expect(checkContentTransition('draft', 'submitted', actor('graphic_designer', { isOwner: true })).ok).toBe(false);
  });

  it('keeps review decisions for the reviewer or a manager', () => {
    expect(checkContentTransition('submitted', 'approved', actor('content_creator', { isOwner: true })).ok).toBe(false);
    expect(checkContentTransition('submitted', 'approved', actor('marketing_manager')).ok).toBe(true);
    expect(checkContentTransition('submitted', 'needs_revision', actor('video_editor', { isReviewer: true })).ok).toBe(true);
  });

  it('keeps scheduling and publishing for the publishing team and managers', () => {
    expect(checkContentTransition('approved', 'scheduled', actor('social_media_executive')).ok).toBe(true);
    expect(checkContentTransition('approved', 'scheduled', actor('content_creator', { isOwner: true })).ok).toBe(false);
    expect(checkContentTransition('scheduled', 'published', actor('marketing_manager')).ok).toBe(true);
    expect(checkContentTransition('failed', 'scheduled', actor('social_media_executive')).ok).toBe(true);
  });

  it('reopens approved content for revision (managers only), never straight to production', () => {
    expect(CONTENT_TRANSITIONS.approved).toEqual(['scheduled', 'needs_revision']);
    expect(checkContentTransition('approved', 'needs_revision', actor('super_admin')).ok).toBe(true);
    expect(checkContentTransition('approved', 'needs_revision', actor('marketing_manager')).ok).toBe(true);
    expect(checkContentTransition('approved', 'needs_revision', actor('content_creator', { isOwner: true })).ok).toBe(false);
    expect(checkContentTransition('approved', 'needs_revision', actor('social_media_executive', { isReviewer: true })).ok).toBe(false);
    for (const role of ['super_admin', 'marketing_manager', 'content_creator', 'social_media_executive'] as const) {
      expect(checkContentTransition('approved', 'in_production', actor(role, { isOwner: true, isReviewer: true })).ok).toBe(false);
    }
  });

  it('rejects moves the workflow does not allow, and published is final', () => {
    expect(checkContentTransition('draft', 'approved', actor('super_admin')).ok).toBe(false);
    expect(checkContentTransition('draft', 'scheduled', actor('super_admin')).ok).toBe(false);
    expect(checkContentTransition('published', 'scheduled', actor('super_admin')).ok).toBe(false);
  });

  it('lets owners edit until submission and managers always (except once published)', () => {
    const owner = actor('content_creator', { isOwner: true });
    expect(canEditContent('draft', owner)).toBe(true);
    expect(canEditContent('needs_revision', owner)).toBe(true);
    expect(canEditContent('submitted', owner)).toBe(false);
    expect(canEditContent('approved', actor('marketing_manager'))).toBe(true);
    expect(canEditContent('published', actor('super_admin'))).toBe(false);
  });

  it('lets the publishing team reschedule approved and scheduled content', () => {
    expect(canReschedule('scheduled', actor('social_media_executive'))).toBe(true);
    expect(canReschedule('scheduled', actor('content_creator', { isOwner: true }))).toBe(false);
    expect(canReschedule('draft', actor('content_creator', { isOwner: true }))).toBe(true);
    expect(canReschedule('published', actor('super_admin'))).toBe(false);
  });

  it('requires a note for revision requests', () => {
    expect(ContentStatusSchema.safeParse({ status: 'needs_revision' }).success).toBe(false);
    expect(ContentStatusSchema.safeParse({ status: 'needs_revision', note: 'Shorter hook' }).success).toBe(true);
  });
});

describe('platform rules', () => {
  it('counts hashtags from the caption and the list without double counting', () => {
    expect(countHashtags('Strong windows #Steel #home', ['steel', 'kerala'])).toBe(3);
  });

  it('blocks more than 5 hashtags on Instagram', () => {
    const issues = validateVariant(variant({ hashtags: ['a', 'b', 'c', 'd', 'e', 'f'] }), [video()]);
    expect(errors(issues).map((i) => i.field)).toContain('hashtags');
  });

  it('blocks Instagram captions over 2,200 characters', () => {
    expect(errors(validateVariant(variant({ caption: 'x'.repeat(2201) }), [video()]))[0]?.field).toBe('caption');
    expect(errors(validateVariant(variant({ caption: 'x'.repeat(2200) }), [video()]))).toHaveLength(0);
  });

  it('needs exactly one video for a Reel and warns when it is not 9:16', () => {
    expect(errors(validateVariant(variant({}), []))[0]?.message).toMatch(/needs a video/);
    expect(errors(validateVariant(variant({}), [image()]))).not.toHaveLength(0);
    expect(warnings(validateVariant(variant({}), [video({ width: 1920, height: 1080 })]))[0]?.message).toMatch(/9:16/);
    expect(validateVariant(variant({}), [video()])).toHaveLength(0);
  });

  it('checks carousel size, warning above the 10-item API limit', () => {
    const items = (n: number) => Array.from({ length: n }, (_, i) => image({ id: `i${i}` }));
    expect(errors(validateVariant(variant({ format: 'carousel' }), items(1)))).not.toHaveLength(0);
    expect(validateVariant(variant({ format: 'carousel' }), items(10))).toHaveLength(0);
    expect(warnings(validateVariant(variant({ format: 'carousel' }), items(12)))[0]?.message).toMatch(/10/);
    expect(errors(validateVariant(variant({ format: 'carousel' }), items(21)))).not.toHaveLength(0);
  });

  it('rejects documents as post media', () => {
    const doc: RuleMedia = { id: 'd', name: 'brochure.pdf', kind: 'document', width: null, height: null, durationSeconds: null };
    expect(errors(validateVariant(variant({ format: 'post' }), [doc]))[0]?.message).toMatch(/Documents/);
  });

  it('needs a YouTube title up to 100 characters', () => {
    expect(errors(validateVariant(variant({ platform: 'youtube', format: 'short' }), [video()]))[0]?.field).toBe('title');
    expect(errors(validateVariant(variant({ platform: 'youtube', format: 'short', title: 'x'.repeat(101) }), [video()]))[0]?.field).toBe('title');
  });

  it('limits Shorts to 3 minutes and warns about landscape Shorts', () => {
    const short = variant({ platform: 'youtube', format: 'short', title: 'Install' });
    expect(errors(validateVariant(short, [video({ durationSeconds: 181 })]))[0]?.message).toMatch(/3 minutes/);
    expect(warnings(validateVariant(short, [video({ width: 1920, height: 1080 })]))[0]?.message).toMatch(/Landscape/);
    expect(validateVariant(short, [video()])).toHaveLength(0);
  });

  it('warns that a short vertical "video" will become a Short', () => {
    const v = variant({ platform: 'youtube', format: 'video', title: 'Walkthrough' });
    expect(warnings(validateVariant(v, [video()]))[0]?.message).toMatch(/Short/);
  });

  it('allows a text-only Facebook post but not an empty one', () => {
    expect(validateVariant(variant({ platform: 'facebook', format: 'post', caption: 'Hello' }), [])).toHaveLength(0);
    expect(errors(validateVariant(variant({ platform: 'facebook', format: 'post', caption: ' ' }), []))).not.toHaveLength(0);
  });

  it('notes when a story caption will not be shown', () => {
    expect(warnings(validateVariant(variant({ format: 'story', caption: 'Hi' }), [video()]))[0]?.field).toBe('caption');
  });
});

describe('scheduling readiness', () => {
  const media: MediaAsset[] = [
    { id: 'm1', workspaceId: 'w', name: 'reel.mp4', kind: 'video', mimeType: 'video/mp4', sizeBytes: 1, width: 1080, height: 1920, durationSeconds: 20, tags: [], altText: '', rightsNotes: '', uploadedBy: null, createdAt: '', usageCount: 1 },
  ];
  const good: ContentVariant = { id: 'v1', contentId: 'c', platform: 'instagram', format: 'reel', title: '', caption: 'Hi', hashtags: [], tags: [], mediaIds: ['m1'], aiGenerationId: null, updatedAt: '' };
  const now = new Date('2027-01-10T10:00:00Z').getTime();
  const future = { publishAt: '2027-01-11T10:00:00Z' };

  it('needs a version, a future publish time and no blocking errors', () => {
    expect(readyToSchedule(future, [], media, now).ok).toBe(false);
    expect(readyToSchedule({ publishAt: null }, [good], media, now).ok).toBe(false);
    expect(readyToSchedule({ publishAt: '2027-01-09T10:00:00Z' }, [good], media, now).ok).toBe(false);
    expect(readyToSchedule(future, [{ ...good, mediaIds: [] }], media, now).ok).toBe(false);
    expect(readyToSchedule(future, [good], media, now).ok).toBe(true);
  });
});

describe('variant schema', () => {
  it('strips # from hashtags, removes duplicates and checks the format', () => {
    const v = VariantSchema.parse({ platform: 'instagram', format: 'reel', hashtags: ['#Steel', 'Steel', 'kerala'] });
    expect(v.hashtags).toEqual(['Steel', 'kerala']);
    expect(VariantSchema.safeParse({ platform: 'youtube', format: 'reel' }).success).toBe(false);
    expect(VariantSchema.safeParse({ platform: 'instagram', format: 'post', hashtags: ['bad tag'] }).success).toBe(false);
  });
});

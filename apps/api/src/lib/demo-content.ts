/**
 * Demo-mode content planning data: campaigns, content items, platform
 * versions and media library. SAMPLE DATA ONLY - used when DEMO_MODE=true,
 * reset whenever the API restarts. Mirrors the database rules (history,
 * notifications, counters) so demo mode behaves like production.
 */
import { randomUUID } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import type {
  Campaign,
  ContentActivity,
  ContentItem,
  ContentStatus,
  ContentVariant,
  MediaAsset,
  NotificationKind,
  Task,
} from '@mos/shared';
import { DEMO_MEMBERSHIPS } from '@mos/shared';
import type { Actor, DataStore, NewMedia } from './types.ts';
import { MediaInUseError } from './types.ts';

/** A calendar moment relative to today - for plans, which may be in the future. */
function onDay(days: number, hour = 10): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}
const dateOnly = (days: number) => onDay(days).slice(0, 10);
/** A moment that has already happened - for recorded events. */
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

// ---------------------------------------------------------------------------
// Tiny PNG generator so demo images have real files to preview.
// ---------------------------------------------------------------------------
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
/** A simple two-tone PNG (top colour fading to a darker band). */
export function samplePng(width: number, height: number, rgb: [number, number, number]): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const shade = y > height * 0.72 ? 0.55 : 1 - (y / height) * 0.25;
    raw[y * (width * 3 + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const o = y * (width * 3 + 1) + 1 + x * 3;
      raw[o] = Math.round(rgb[0] * shade);
      raw[o + 1] = Math.round(rgb[1] * shade);
      raw[o + 2] = Math.round(rgb[2] * shade);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
export interface DemoContentContext {
  name: (id: string | null) => string;
  nextSeq: () => number;
  pushNotification: (n: {
    workspaceId: string;
    userId: string;
    kind: NotificationKind;
    contentId: string;
    actorId: string;
    message: string;
  }) => void;
  issueFileToken: (file: { data: Buffer; mimeType: string; name: string }, opts: { singleUse: boolean; ttlMs: number }) => string;
  tasks: () => Task[];
}

type ContentPart = Pick<
  DataStore,
  | 'campaigns'
  | 'getCampaign'
  | 'createCampaign'
  | 'updateCampaign'
  | 'deleteCampaign'
  | 'listContent'
  | 'getContent'
  | 'createContent'
  | 'updateContent'
  | 'changeContentStatus'
  | 'duplicateContent'
  | 'deleteContent'
  | 'contentActivity'
  | 'variants'
  | 'createVariant'
  | 'updateVariant'
  | 'deleteVariant'
  | 'listMedia'
  | 'getMedia'
  | 'addMedia'
  | 'updateMedia'
  | 'deleteMedia'
  | 'mediaUrls'
> & {
  /** Called by the task part when a production task is created for content. */
  onTaskLinked: (task: Task, actorId: string) => void;
  /** Synchronous helpers for the AI store's atomic "Use in Content Studio" (M2). */
  aiInternals: DemoContentInternals;
};

type AiVariantFields = Pick<ContentVariant, 'platform' | 'format' | 'title' | 'caption' | 'hashtags' | 'tags'> & { aiGenerationId: string };

/** Synchronous, so a whole apply runs without another request in between. */
export interface DemoContentInternals {
  item(workspaceId: string, id: string): Pick<ContentItem, 'id' | 'workspaceId' | 'status' | 'ownerId' | 'reviewerId'> | undefined;
  campaignIn(workspaceId: string, id: string): boolean;
  variantOf(contentId: string, platform: string, format: string): Pick<ContentVariant, 'id'> | undefined;
  /** Inserts a Draft. No reviewer, dates or URL; owner = the actor. */
  insertDraft(fields: { workspaceId: string; campaignId: string | null; title: string; brief: string; aiGenerationId: string }, actorId: string): string;
  insertVariant(contentId: string, fields: AiVariantFields, actorId: string): string;
  replaceVariant(variantId: string, fields: Omit<AiVariantFields, 'platform' | 'format'>, actorId: string): void;
}

type StoredContent = Omit<ContentItem, 'variants' | 'taskCount'>;
type StoredMedia = Omit<MediaAsset, 'usageCount'> & { data: Buffer | null };

const MANAGERS = new Set(['super_admin', 'marketing_manager']);

export function createDemoContent(ctx: DemoContentContext): ContentPart {
  const campaigns: Campaign[] = [];
  const items: StoredContent[] = [];
  const variants: ContentVariant[] = [];
  const media: StoredMedia[] = [];
  const activity: Array<ContentActivity & { seq: number; workspaceId: string }> = [];

  const log = (
    item: StoredContent,
    entry: Partial<ContentActivity> & Pick<ContentActivity, 'event'>,
    actorId: string | null,
  ) => {
    const row: ContentActivity = {
      id: randomUUID(),
      contentId: item.id,
      actorId,
      comment: null,
      fromStatus: null,
      toStatus: null,
      detail: {},
      createdAt: new Date().toISOString(),
      ...entry,
    };
    activity.push({ ...row, seq: ctx.nextSeq(), workspaceId: item.workspaceId });
    return row;
  };

  const view = (c: StoredContent): ContentItem => ({
    ...structuredClone(c),
    variants: variants.filter((v) => v.contentId === c.id).map((v) => ({ platform: v.platform, format: v.format })),
    taskCount: ctx.tasks().filter((t) => t.contentId === c.id).length,
  });
  const usage = (id: string) => variants.filter((v) => v.mediaIds.includes(id)).length;
  const mediaView = ({ data: _data, ...m }: StoredMedia): MediaAsset => ({ ...structuredClone(m), usageCount: usage(m.id) });

  // --- Seed -----------------------------------------------------------------
  const camp = (c: Partial<Campaign> & Pick<Campaign, 'id' | 'workspaceId' | 'name'>): Campaign => ({
    objective: '', startDate: null, endDate: null, budget: null, status: 'planned', createdAt: ago(240), updatedAt: ago(48), ...c,
  });
  campaigns.push(
    camp({ id: 'cmp-monsoon', workspaceId: 'ws-simplex', name: 'Monsoon protection (sample)', objective: 'Show how steel windows keep homes dry and secure in heavy rain.', startDate: dateOnly(-10), endDate: dateOnly(30), budget: 50000, status: 'active' }),
    camp({ id: 'cmp-diwali', workspaceId: 'ws-simplex', name: 'Diwali 2026 (sample)', objective: 'Festive offer awareness and showroom visits.', startDate: dateOnly(14), endDate: dateOnly(40), status: 'planned' }),
    camp({ id: 'cmp-fable-launch', workspaceId: 'ws-fable', name: 'Fable launch (sample)', status: 'planned' }),
  );

  const img = (id: string, name: string, w: number, h: number, rgb: [number, number, number], tags: string[]): StoredMedia => {
    const data = samplePng(w, h, rgb);
    return {
      id, workspaceId: 'ws-simplex', name, kind: 'image', mimeType: 'image/png', sizeBytes: data.length, width: w, height: h,
      durationSeconds: null, tags: [...tags, 'sample'], altText: '', rightsNotes: 'Sample image generated for the demo.',
      uploadedBy: 'u-designer', createdAt: ago(100), data,
    };
  };
  const vid = (id: string, name: string, w: number, h: number, seconds: number, tags: string[]): StoredMedia => ({
    id, workspaceId: 'ws-simplex', name, kind: 'video', mimeType: 'video/mp4', sizeBytes: 0, width: w, height: h,
    durationSeconds: seconds, tags: [...tags, 'sample'], altText: '',
    rightsNotes: 'Sample entry: details only, no video file attached.', uploadedBy: 'u-editor', createdAt: ago(90), data: null,
  });
  media.push(
    vid('md-reel', 'Rain test reel (sample).mp4', 1080, 1920, 28, ['monsoon', 'reel']),
    vid('md-timelapse', 'Installation time-lapse (sample).mp4', 1920, 1080, 210, ['install']),
    img('md-slide1', 'Window style 1 - casement (sample).png', 108, 135, [37, 83, 224], ['carousel']),
    img('md-slide2', 'Window style 2 - sliding (sample).png', 108, 135, [15, 118, 110], ['carousel']),
    img('md-slide3', 'Window style 3 - fixed (sample).png', 108, 135, [180, 83, 9], ['carousel']),
    img('md-slide4', 'Window style 4 - pivot (sample).png', 108, 135, [126, 34, 206], ['carousel']),
    img('md-slide5', 'Window style 5 - bay (sample).png', 108, 135, [190, 18, 60], ['carousel']),
    img('md-monsoon', 'Monsoon hero image (sample).png', 120, 120, [30, 64, 175], ['monsoon']),
    img('md-story', 'Factory tour story (sample).png', 108, 192, [71, 85, 105], ['story']),
  );

  const item = (c: Partial<StoredContent> & Pick<StoredContent, 'id' | 'title' | 'status'>): StoredContent => ({
    workspaceId: 'ws-simplex', campaignId: null, objective: '', brief: '', cta: '', ownerId: 'u-creator', reviewerId: 'u-manager',
    dueAt: null, publishAt: null, revisionCount: 0, publishedUrl: null, aiGenerationId: null, createdBy: 'u-creator', createdAt: ago(200), updatedAt: ago(20),
    ...c,
  });
  items.push(
    item({ id: 'c1', title: 'Every home has a story - Reel', status: 'scheduled', campaignId: 'cmp-monsoon', objective: 'Reach new homeowners', brief: 'Rain test footage with the brand line.', cta: 'DM us for a site visit', dueAt: onDay(0, 12), publishAt: onDay(1, 18) }),
    item({ id: 'c2', title: 'Monsoon-proof windows', status: 'approved', campaignId: 'cmp-monsoon', cta: 'Call for a free site check', publishAt: onDay(2, 11) }),
    item({ id: 'c3', title: '5 window styles for Kerala homes', status: 'submitted', brief: 'One style per slide with a short benefit line.', dueAt: onDay(1, 18), publishAt: onDay(3, 19) }),
    item({ id: 'c4', title: 'Installation time-lapse', status: 'in_production', ownerId: 'u-manager', reviewerId: 'u-admin', createdBy: 'u-manager', publishAt: onDay(5, 17) }),
    item({ id: 'c5', title: 'Customer site visit story', status: 'needs_revision', revisionCount: 1, publishAt: onDay(6, 18) }),
    item({ id: 'c6', title: 'Diwali offer teaser', status: 'draft', campaignId: 'cmp-diwali', brief: 'Tease the festive offer. Confirm offer details before writing copy.' }),
    item({ id: 'c7', title: 'Steel vs aluminium strength test', status: 'published', publishAt: onDay(-2, 18) }),
    item({ id: 'c8', title: 'Weekend story: factory tour', status: 'planned', publishAt: onDay(8, 10) }),
    item({ id: 'c9', workspaceId: 'ws-fable', title: 'Blinds colour guide', status: 'draft', ownerId: 'u-admin', reviewerId: null, createdBy: 'u-admin', publishAt: onDay(4, 18), campaignId: 'cmp-fable-launch' }),
  );

  const variant = (v: Pick<ContentVariant, 'contentId' | 'platform' | 'format'> & Partial<ContentVariant>): ContentVariant => ({
    id: `var-${v.contentId}-${v.platform}-${v.format}`, title: '', caption: '', hashtags: [], tags: [], mediaIds: [], aiGenerationId: null, updatedAt: ago(30), ...v,
  });
  variants.push(
    variant({ contentId: 'c1', platform: 'instagram', format: 'reel', caption: 'Every home has a story. Ours starts with windows that stand strong through the monsoon.', hashtags: ['steelwindows', 'keralahomes', 'monsoon'], mediaIds: ['md-reel'] }),
    variant({ contentId: 'c1', platform: 'facebook', format: 'reel', caption: 'Rain test: steel windows that stay sealed in a Kerala downpour.', mediaIds: ['md-reel'] }),
    variant({ contentId: 'c1', platform: 'youtube', format: 'short', title: 'Rain test: steel windows in a Kerala downpour', caption: 'Watch our steel windows face heavy rain.', mediaIds: ['md-reel'] }),
    variant({ contentId: 'c2', platform: 'facebook', format: 'post', caption: 'Monsoon is here. Is your home ready? Steel windows keep the rain out and the home secure.', mediaIds: ['md-monsoon'] }),
    variant({ contentId: 'c3', platform: 'instagram', format: 'carousel', caption: 'Five window styles that suit Kerala homes. Which one is yours?', hashtags: ['windows', 'interiors'], mediaIds: ['md-slide1', 'md-slide2', 'md-slide3', 'md-slide4', 'md-slide5'] }),
    variant({ contentId: 'c4', platform: 'youtube', format: 'short', title: 'Steel window installation in 60 seconds', caption: 'From frame to finish.', mediaIds: ['md-timelapse'] }),
    variant({ contentId: 'c5', platform: 'instagram', format: 'reel', caption: 'Visiting the Nair family a year after their install.', mediaIds: [] }),
    variant({ contentId: 'c7', platform: 'instagram', format: 'reel', caption: 'Steel vs aluminium: the strength test.', mediaIds: ['md-reel'] }),
    variant({ contentId: 'c8', platform: 'instagram', format: 'story', mediaIds: ['md-story'] }),
  );

  const seedLog = (id: string, e: Partial<ContentActivity> & Pick<ContentActivity, 'event'>, actor: string) =>
    log(items.find((i) => i.id === id)!, e, actor);
  for (const i of items) seedLog(i.id, { event: 'created', createdAt: i.createdAt }, i.createdBy ?? 'u-creator');
  seedLog('c1', { event: 'status_changed', fromStatus: 'submitted', toStatus: 'approved', createdAt: ago(30) }, 'u-manager');
  seedLog('c1', { event: 'status_changed', fromStatus: 'approved', toStatus: 'scheduled', createdAt: ago(26) }, 'u-exec');
  seedLog('c3', { event: 'status_changed', fromStatus: 'in_production', toStatus: 'submitted', createdAt: ago(5) }, 'u-creator');
  seedLog('c5', { event: 'status_changed', fromStatus: 'submitted', toStatus: 'needs_revision', comment: 'Open with the family, not the product. Keep it under 30 seconds.', createdAt: ago(18) }, 'u-manager');
  ctx.pushNotification({
    workspaceId: 'ws-simplex', userId: 'u-manager', kind: 'content_submitted', contentId: 'c3', actorId: 'u-creator',
    message: 'Rahul Menon submitted "5 window styles for Kerala homes" for review',
  });

  // --- Helpers ----------------------------------------------------------------
  const find = (id: string) => items.find((x) => x.id === id)!;
  const notifyReviewers = (c: StoredContent, actorId: string, message: string) => {
    const targets = c.reviewerId
      ? [c.reviewerId]
      : DEMO_MEMBERSHIPS.filter((m) => m.workspaceId === c.workspaceId && MANAGERS.has(m.role)).map((m) => m.userId);
    for (const userId of targets) {
      if (userId !== actorId) ctx.pushNotification({ workspaceId: c.workspaceId, userId, kind: 'content_submitted', contentId: c.id, actorId, message });
    }
  };
  const notifyOwner = (c: StoredContent, kind: NotificationKind, actorId: string, message: string) => {
    if (c.ownerId && c.ownerId !== actorId) ctx.pushNotification({ workspaceId: c.workspaceId, userId: c.ownerId, kind, contentId: c.id, actorId, message });
  };

  const FIELD_LABELS: Record<string, string> = {
    title: 'title', campaignId: 'campaign', objective: 'objective', brief: 'brief', cta: 'call to action',
    reviewerId: 'reviewer', dueAt: 'due date', ownerId: 'owner',
  };

  return {
    // --- Campaigns ------------------------------------------------------------
    async campaigns(ws) {
      return campaigns.filter((c) => c.workspaceId === ws).map((c) => structuredClone(c));
    },
    async getCampaign(ws, id) {
      const c = campaigns.find((x) => x.workspaceId === ws && x.id === id);
      return c ? structuredClone(c) : null;
    },
    async createCampaign(ws, input) {
      const now = new Date().toISOString();
      const c: Campaign = { id: `cmp-${randomUUID().slice(0, 8)}`, workspaceId: ws, ...input, createdAt: now, updatedAt: now };
      campaigns.push(c);
      return structuredClone(c);
    },
    async updateCampaign(current, patch) {
      const c = campaigns.find((x) => x.id === current.id)!;
      Object.assign(c, patch, { updatedAt: new Date().toISOString() });
      return structuredClone(c);
    },
    async deleteCampaign(current) {
      const i = campaigns.findIndex((x) => x.id === current.id);
      if (i >= 0) campaigns.splice(i, 1);
      for (const c of items) if (c.campaignId === current.id) c.campaignId = null;
    },

    // --- Content ----------------------------------------------------------------
    async listContent(ws) {
      return items.filter((c) => c.workspaceId === ws).map(view);
    },
    async getContent(ws, id) {
      const c = items.find((x) => x.workspaceId === ws && x.id === id);
      return c ? view(c) : null;
    },
    async createContent(ws, input, actor) {
      const now = new Date().toISOString();
      const c: StoredContent = {
        id: `c-${randomUUID().slice(0, 8)}`, workspaceId: ws, ...input, ownerId: input.ownerId ?? actor.userId,
        revisionCount: 0, publishedUrl: null, aiGenerationId: null, createdBy: actor.userId, createdAt: now, updatedAt: now,
      };
      items.push(c);
      log(c, { event: 'created' }, actor.userId);
      return view(c);
    },
    async updateContent(current, patch, actor) {
      const c = find(current.id);
      const changed: string[] = [];
      let rescheduled: { from: string | null; to: string | null } | null = null;
      for (const [key, value] of Object.entries(patch) as Array<[keyof StoredContent, unknown]>) {
        if (JSON.stringify(c[key]) === JSON.stringify(value)) continue;
        if (key === 'publishAt') rescheduled = { from: c.publishAt, to: value as string | null };
        else if (FIELD_LABELS[key]) changed.push(FIELD_LABELS[key]);
        (c as unknown as Record<string, unknown>)[key] = value;
      }
      if (changed.length) log(c, { event: 'updated', detail: { fields: changed } }, actor.userId);
      if (rescheduled) log(c, { event: 'rescheduled', detail: rescheduled }, actor.userId);
      c.updatedAt = new Date().toISOString();
      return view(c);
    },
    async changeContentStatus(current, status: ContentStatus, extra, actor) {
      const c = find(current.id);
      const from = c.status;
      c.status = status;
      if (status === 'needs_revision') c.revisionCount += 1;
      if (status === 'published') c.publishedUrl = extra.publishedUrl ?? null;
      c.updatedAt = new Date().toISOString();
      log(c, { event: 'status_changed', fromStatus: from, toStatus: status, comment: extra.note ?? null }, actor.userId);
      const who = ctx.name(actor.userId);
      if (status === 'submitted') notifyReviewers(c, actor.userId, `${who} submitted "${c.title}" for review`);
      else if (status === 'needs_revision') {
        notifyOwner(c, 'content_revision_requested', actor.userId, `${who} requested changes on "${c.title}": ${(extra.note ?? '').slice(0, 140)}`);
      } else if (status === 'approved' && from === 'submitted') {
        notifyOwner(c, 'content_approved', actor.userId, `${who} approved "${c.title}"`);
      }
      return view(c);
    },
    async duplicateContent(source, actor) {
      const now = new Date().toISOString();
      const copy: StoredContent = {
        ...structuredClone(find(source.id)),
        id: `c-${randomUUID().slice(0, 8)}`,
        title: `Copy of ${source.title}`.slice(0, 200),
        status: 'draft',
        ownerId: actor.userId,
        reviewerId: source.reviewerId === actor.userId ? null : source.reviewerId,
        dueAt: null,
        publishAt: null,
        revisionCount: 0,
        publishedUrl: null,
        aiGenerationId: null,
        createdBy: actor.userId,
        createdAt: now,
        updatedAt: now,
      };
      items.push(copy);
      for (const v of variants.filter((x) => x.contentId === source.id)) {
        variants.push({ ...structuredClone(v), id: `var-${randomUUID().slice(0, 8)}`, contentId: copy.id, aiGenerationId: null, updatedAt: now });
      }
      log(copy, { event: 'duplicated', detail: { from: source.id } }, actor.userId);
      return view(copy);
    },
    async deleteContent(current) {
      const i = items.findIndex((x) => x.id === current.id);
      if (i >= 0) items.splice(i, 1);
      for (let j = variants.length - 1; j >= 0; j--) if (variants[j]!.contentId === current.id) variants.splice(j, 1);
      for (let j = activity.length - 1; j >= 0; j--) if (activity[j]!.contentId === current.id) activity.splice(j, 1);
      for (const t of ctx.tasks()) if (t.contentId === current.id) t.contentId = null;
    },
    async contentActivity(current) {
      return activity
        .filter((a) => a.contentId === current.id)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.seq - b.seq)
        .map(({ seq: _s, workspaceId: _w, ...a }) => a);
    },

    // --- Platform versions --------------------------------------------------------
    async variants(current) {
      return variants.filter((v) => v.contentId === current.id).map((v) => structuredClone(v));
    },
    async createVariant(current, input, actor) {
      const v: ContentVariant = { id: `var-${randomUUID().slice(0, 8)}`, contentId: current.id, ...input, aiGenerationId: null, updatedAt: new Date().toISOString() };
      variants.push(v);
      log(find(current.id), { event: 'variant_saved', detail: { platform: v.platform, format: v.format } }, actor.userId);
      return structuredClone(v);
    },
    async updateVariant(current, existing, input, actor) {
      const v = variants.find((x) => x.id === existing.id)!;
      Object.assign(v, input, { updatedAt: new Date().toISOString() });
      log(find(current.id), { event: 'variant_saved', detail: { platform: v.platform, format: v.format } }, actor.userId);
      return structuredClone(v);
    },
    async deleteVariant(current, existing, actor) {
      const i = variants.findIndex((x) => x.id === existing.id);
      if (i >= 0) variants.splice(i, 1);
      log(find(current.id), { event: 'variant_removed', detail: { platform: existing.platform, format: existing.format } }, actor.userId);
    },

    // --- Media library -------------------------------------------------------------
    async listMedia(ws) {
      return media
        .filter((m) => m.workspaceId === ws)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(mediaView);
    },
    async getMedia(ws, id) {
      const m = media.find((x) => x.workspaceId === ws && x.id === id);
      return m ? mediaView(m) : null;
    },
    async addMedia(ws, file: NewMedia, actor: Actor) {
      const m: StoredMedia = {
        id: `md-${randomUUID().slice(0, 8)}`, workspaceId: ws, name: file.name, kind: file.kind, mimeType: file.mimeType,
        sizeBytes: file.data.length, width: file.width, height: file.height, durationSeconds: file.durationSeconds,
        tags: [], altText: '', rightsNotes: '', uploadedBy: actor.userId, createdAt: new Date().toISOString(), data: file.data,
      };
      media.push(m);
      return mediaView(m);
    },
    async updateMedia(asset, patch) {
      const m = media.find((x) => x.id === asset.id)!;
      Object.assign(m, patch);
      return mediaView(m);
    },
    async deleteMedia(asset) {
      const usedBy = [...new Set(variants.filter((v) => v.mediaIds.includes(asset.id)).map((v) => v.contentId))];
      if (usedBy.length) throw new MediaInUseError(usedBy.map((id) => items.find((c) => c.id === id)?.title ?? id));
      const i = media.findIndex((x) => x.id === asset.id);
      if (i >= 0) media.splice(i, 1);
    },
    async mediaUrls(assets, _actor, opts) {
      const out: Record<string, string> = {};
      for (const a of assets) {
        const m = media.find((x) => x.id === a.id);
        if (!m?.data) continue; // sample entries without a file
        out[a.id] = `/api/files/${ctx.issueFileToken(
          { data: m.data, mimeType: m.mimeType, name: m.name },
          opts.download ? { singleUse: true, ttlMs: 60_000 } : { singleUse: false, ttlMs: 10 * 60_000 },
        )}`;
      }
      return out;
    },

    aiInternals: {
      item(ws, id) {
        const c = items.find((x) => x.workspaceId === ws && x.id === id);
        return c && { id: c.id, workspaceId: c.workspaceId, status: c.status, ownerId: c.ownerId, reviewerId: c.reviewerId };
      },
      campaignIn: (ws, id) => campaigns.some((c) => c.workspaceId === ws && c.id === id),
      variantOf: (contentId, platform, format) => variants.find((v) => v.contentId === contentId && v.platform === platform && v.format === format),
      insertDraft(fields, actorId) {
        const now = new Date().toISOString();
        const c: StoredContent = {
          id: `c-${randomUUID().slice(0, 8)}`, workspaceId: fields.workspaceId, campaignId: fields.campaignId, title: fields.title,
          objective: '', brief: fields.brief, cta: '', ownerId: actorId, reviewerId: null, status: 'draft', dueAt: null, publishAt: null,
          revisionCount: 0, publishedUrl: null, aiGenerationId: fields.aiGenerationId, createdBy: actorId, createdAt: now, updatedAt: now,
        };
        items.push(c);
        log(c, { event: 'created' }, actorId);
        return c.id;
      },
      insertVariant(contentId, fields, actorId) {
        const v: ContentVariant = { id: `var-${randomUUID().slice(0, 8)}`, contentId, mediaIds: [], updatedAt: new Date().toISOString(), ...fields };
        variants.push(v);
        log(find(contentId), { event: 'variant_saved', detail: { platform: v.platform, format: v.format } }, actorId);
        return v.id;
      },
      replaceVariant(variantId, fields, actorId) {
        const v = variants.find((x) => x.id === variantId)!;
        Object.assign(v, fields, { updatedAt: new Date().toISOString() });
        log(find(v.contentId), { event: 'variant_saved', detail: { platform: v.platform, format: v.format } }, actorId);
      },
    },

    onTaskLinked(task, actorId) {
      if (!task.contentId) return;
      const c = items.find((x) => x.id === task.contentId);
      if (c) log(c, { event: 'task_created', detail: { task: task.id, title: task.title } }, actorId);
    },
  };
}

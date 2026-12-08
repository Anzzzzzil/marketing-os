/**
 * Content planning model (Phase 3): campaigns, content items, platform
 * variants, media assets and the content workflow. Shared by web and API.
 */
import { z } from 'zod';
import { can, type Role } from './roles.ts';
import type { Task } from './task-model.ts';
import {
  CONTENT_PLATFORMS,
  HASHTAG_WORD,
  LIMITS,
  isFormatFor,
  validateVariant,
  youtubeTagsLength,
  type ContentFormat,
  type ContentPlatform,
  type RuleMedia,
  type ValidationIssue,
} from './platform-rules.ts';

// ---------------------------------------------------------------------------
// Statuses and workflow
// ---------------------------------------------------------------------------
export const CONTENT_STATUSES = [
  'draft',
  'planned',
  'in_production',
  'submitted',
  'needs_revision',
  'approved',
  'scheduled',
  'published',
  'failed',
] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

export const CONTENT_STATUS_LABELS: Record<ContentStatus, string> = {
  draft: 'Draft',
  planned: 'Planned',
  in_production: 'In Production',
  submitted: 'Submitted',
  needs_revision: 'Needs Revision',
  approved: 'Approved',
  scheduled: 'Scheduled',
  published: 'Published',
  failed: 'Failed',
};

export const CONTENT_TRANSITIONS: Record<ContentStatus, readonly ContentStatus[]> = {
  draft: ['planned', 'in_production', 'submitted'],
  planned: ['draft', 'in_production', 'submitted'],
  in_production: ['planned', 'submitted'],
  submitted: ['approved', 'needs_revision'],
  needs_revision: ['in_production', 'submitted'],
  // Reopening approved content sends it back for revision (with a note), never straight to production.
  approved: ['scheduled', 'needs_revision'],
  scheduled: ['approved', 'published', 'failed'],
  failed: ['scheduled', 'approved'],
  published: [],
};

/** Statuses in which the owner may still edit the content. */
export const OWNER_EDITABLE: ReadonlySet<ContentStatus> = new Set(['draft', 'planned', 'in_production', 'needs_revision']);

type MoveKind = 'authoring' | 'review' | 'reopen' | 'publishing';

function moveKind(from: ContentStatus, to: ContentStatus): MoveKind {
  if (from === 'submitted') return 'review';
  if (from === 'approved' && to === 'needs_revision') return 'reopen';
  if (to === 'scheduled' || from === 'scheduled' || from === 'failed') return 'publishing';
  return 'authoring';
}

export interface ContentActor {
  role: Role;
  isOwner: boolean;
  isReviewer: boolean;
}

export type Check = { ok: true } | { ok: false; reason: string };

/** Who may move content between statuses. */
export function checkContentTransition(from: ContentStatus, to: ContentStatus, actor: ContentActor): Check {
  if (!CONTENT_TRANSITIONS[from].includes(to)) {
    return { ok: false, reason: `Content can't move from ${CONTENT_STATUS_LABELS[from]} to ${CONTENT_STATUS_LABELS[to]}.` };
  }
  const manager = can(actor.role, 'content:approve');
  switch (moveKind(from, to)) {
    case 'review':
      return manager || actor.isReviewer
        ? { ok: true }
        : { ok: false, reason: 'Only the reviewer or a manager can approve or request changes.' };
    case 'reopen':
      return manager ? { ok: true } : { ok: false, reason: 'Only a manager can reopen approved content.' };
    case 'publishing':
      return can(actor.role, 'publishing:manage')
        ? { ok: true }
        : { ok: false, reason: 'Only the publishing team or a manager can schedule or mark content as published.' };
    case 'authoring':
      return manager || (actor.isOwner && can(actor.role, 'content:create'))
        ? { ok: true }
        : { ok: false, reason: 'Only the owner or a manager can move this content.' };
  }
}

/** Can this person edit the content's fields and platform versions? */
export function canEditContent(status: ContentStatus, actor: ContentActor): boolean {
  if (status === 'published') return false;
  if (can(actor.role, 'content:approve')) return true;
  return actor.isOwner && can(actor.role, 'content:create') && OWNER_EDITABLE.has(status);
}

/** Can this person change the publish date (calendar drag / reschedule)? */
export function canReschedule(status: ContentStatus, actor: ContentActor): boolean {
  if (status === 'published') return false;
  if (status === 'scheduled' || status === 'approved' || status === 'failed') {
    return can(actor.role, 'publishing:manage') || can(actor.role, 'content:approve');
  }
  return canEditContent(status, actor);
}

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------
export const CAMPAIGN_STATUSES = ['planned', 'active', 'completed', 'archived'] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];
export const CAMPAIGN_STATUS_LABELS: Record<CampaignStatus, string> = {
  planned: 'Planned',
  active: 'Active',
  completed: 'Completed',
  archived: 'Archived',
};

export interface Campaign {
  id: string;
  workspaceId: string;
  name: string;
  objective: string;
  startDate: string | null; // YYYY-MM-DD
  endDate: string | null;
  budget: number | null;
  status: CampaignStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ContentItem {
  id: string;
  workspaceId: string;
  campaignId: string | null;
  title: string;
  objective: string;
  brief: string;
  cta: string;
  ownerId: string | null;
  reviewerId: string | null;
  status: ContentStatus;
  dueAt: string | null;
  publishAt: string | null;
  revisionCount: number;
  publishedUrl: string | null;
  /** Set when the item was created from an AI draft (permanent "AI-drafted" marker). */
  aiGenerationId: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  /** Platform + format of each version, for lists and the calendar. */
  variants: Array<{ platform: ContentPlatform; format: ContentFormat }>;
  taskCount: number;
}

export interface ContentVariant {
  id: string;
  contentId: string;
  platform: ContentPlatform;
  format: ContentFormat;
  title: string;
  caption: string;
  hashtags: string[];
  /** YouTube tags; always empty for other platforms. */
  tags: string[];
  mediaIds: string[];
  /** Set when this version's text came from an AI draft (permanent marker). */
  aiGenerationId: string | null;
  updatedAt: string;
}

export const MEDIA_KINDS = ['image', 'video', 'document'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

export interface MediaAsset {
  id: string;
  workspaceId: string;
  name: string;
  kind: MediaKind;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  tags: string[];
  altText: string;
  rightsNotes: string;
  uploadedBy: string | null;
  createdAt: string;
  usageCount: number;
}

export const CONTENT_EVENTS = [
  'created',
  'status_changed',
  'updated',
  'rescheduled',
  'variant_saved',
  'variant_removed',
  'duplicated',
  'task_created',
] as const;
export type ContentEvent = (typeof CONTENT_EVENTS)[number];

export interface ContentActivity {
  id: string;
  contentId: string;
  actorId: string | null;
  event: ContentEvent;
  comment: string | null;
  fromStatus: ContentStatus | null;
  toStatus: ContentStatus | null;
  detail: Record<string, unknown>;
  createdAt: string;
}

export interface ContentDetail {
  content: ContentItem;
  variants: ContentVariant[];
  media: MediaAsset[];
  activity: ContentActivity[];
  tasks: Task[];
}

// ---------------------------------------------------------------------------
// Validation of a whole content item
// ---------------------------------------------------------------------------
export interface VariantCheck {
  variantId: string;
  platform: ContentPlatform;
  format: ContentFormat;
  issues: ValidationIssue[];
}

export function toRuleMedia(m: MediaAsset): RuleMedia {
  return { id: m.id, name: m.name, kind: m.kind, width: m.width, height: m.height, durationSeconds: m.durationSeconds };
}

export function checkVariants(variants: ContentVariant[], media: MediaAsset[]): VariantCheck[] {
  const byId = new Map(media.map((m) => [m.id, m]));
  return variants.map((v) => ({
    variantId: v.id,
    platform: v.platform,
    format: v.format,
    issues: validateVariant(
      v,
      v.mediaIds.flatMap((id) => {
        const m = byId.get(id);
        return m ? [toRuleMedia(m)] : [];
      }),
    ),
  }));
}

/** Requirements before content can be submitted for review. */
export function readyToSubmit(variants: ContentVariant[]): Check {
  return variants.length > 0
    ? { ok: true }
    : { ok: false, reason: 'Add at least one platform version before submitting.' };
}

/** Requirements before content can be scheduled. */
export function readyToSchedule(
  content: Pick<ContentItem, 'publishAt'>,
  variants: ContentVariant[],
  media: MediaAsset[],
  now: number = Date.now(),
): Check {
  if (variants.length === 0) return { ok: false, reason: 'Add at least one platform version before scheduling.' };
  if (!content.publishAt) return { ok: false, reason: 'Set a publish date and time before scheduling.' };
  if (new Date(content.publishAt).getTime() <= now) return { ok: false, reason: 'The publish time is in the past. Pick a future time.' };
  const blocking = checkVariants(variants, media).filter((c) => c.issues.some((i) => i.level === 'error'));
  if (blocking.length > 0) {
    const names = blocking.map((b) => `${b.platform} ${b.format}`).join(', ');
    return { ok: false, reason: `Fix the errors in the preview first (${names}).` };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Request schemas
// ---------------------------------------------------------------------------
const id = z.string().min(1).max(64);
const isoDate = z.string().datetime({ offset: true });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2027-01-31.');
const text = (max: number) => z.string().trim().max(max);

export const CampaignCreateSchema = z
  .object({
    name: z.string().trim().min(1, 'Give the campaign a name.').max(120),
    objective: text(1000).default(''),
    startDate: day.nullable().default(null),
    endDate: day.nullable().default(null),
    budget: z.number().min(0).max(1e12).nullable().default(null),
    status: z.enum(CAMPAIGN_STATUSES).default('planned'),
  })
  .refine((v) => !v.startDate || !v.endDate || v.startDate <= v.endDate, {
    message: 'The end date must be on or after the start date.',
    path: ['endDate'],
  });
export type CampaignInput = z.infer<typeof CampaignCreateSchema>;

export const CampaignUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    objective: text(1000),
    startDate: day.nullable(),
    endDate: day.nullable(),
    budget: z.number().min(0).max(1e12).nullable(),
    status: z.enum(CAMPAIGN_STATUSES),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update.' });

const contentFields = {
  title: z.string().trim().min(1, 'Give the content a title.').max(200),
  campaignId: id.nullable(),
  objective: text(500),
  brief: text(5000),
  cta: text(300),
  ownerId: id.nullable(),
  reviewerId: id.nullable(),
  dueAt: isoDate.nullable(),
  publishAt: isoDate.nullable(),
};

export const ContentCreateSchema = z
  .object({
    title: contentFields.title,
    campaignId: contentFields.campaignId.default(null),
    objective: contentFields.objective.default(''),
    brief: contentFields.brief.default(''),
    cta: contentFields.cta.default(''),
    ownerId: contentFields.ownerId.default(null),
    reviewerId: contentFields.reviewerId.default(null),
    dueAt: contentFields.dueAt.default(null),
    publishAt: contentFields.publishAt.default(null),
    status: z.enum(['draft', 'planned']).default('draft'),
  })
  .refine((v) => !v.ownerId || v.ownerId !== v.reviewerId, {
    message: 'The reviewer must be someone other than the owner.',
    path: ['reviewerId'],
  });
export type ContentCreateInput = z.infer<typeof ContentCreateSchema>;

export const ContentUpdateSchema = z
  .object(contentFields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update.' });
export type ContentUpdateInput = z.infer<typeof ContentUpdateSchema>;

export const RescheduleSchema = z.object({ publishAt: isoDate });

export const ContentStatusSchema = z
  .object({
    status: z.enum(CONTENT_STATUSES),
    note: text(2000).optional(),
    publishedUrl: z
      .string()
      .trim()
      .url()
      .refine((u) => /^https?:\/\//i.test(u), 'Only http and https links are allowed.')
      .optional(),
  })
  .refine((v) => v.status !== 'needs_revision' || (v.note && v.note.length > 0), {
    message: 'Explain what needs to change when requesting a revision.',
    path: ['note'],
  });
export type ContentStatusInput = z.infer<typeof ContentStatusSchema>;

const TAG = z.string().trim().min(1).max(100).regex(/^[^,<>]+$/, "Tags can't contain commas or < >.");

export const VariantSchema = z
  .object({
    platform: z.enum(CONTENT_PLATFORMS),
    format: z.string(),
    title: text(300).default(''),
    caption: z.string().max(63206).default(''),
    hashtags: z
      .array(z.string().trim().transform((h) => h.replace(/^#/, '')).pipe(z.string().regex(HASHTAG_WORD, 'Hashtags use letters, numbers and _ only.')))
      .max(30)
      .default([]),
    tags: z.array(TAG).max(60).default([]),
    mediaIds: z.array(id).max(20).default([]),
  })
  .refine((v) => isFormatFor(v.platform, v.format), {
    message: 'That format is not available on this platform.',
    path: ['format'],
  })
  .refine((v) => v.platform === 'youtube' || v.tags.length === 0, {
    message: 'Tags are only used on YouTube.',
    path: ['tags'],
  })
  .refine((v) => youtubeTagsLength(v.tags) <= LIMITS.youtubeTags, {
    message: `YouTube tags can be up to ${LIMITS.youtubeTags} characters in total.`,
    path: ['tags'],
  })
  .transform((v) => ({ ...v, format: v.format as ContentFormat, hashtags: [...new Set(v.hashtags)], tags: [...new Set(v.tags)] }));
export type VariantInput = z.infer<typeof VariantSchema>;

export const ContentListQuerySchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  status: z.enum(CONTENT_STATUSES).optional(),
  platform: z.enum(CONTENT_PLATFORMS).optional(),
  campaignId: id.optional(),
  ownerId: id.optional(),
  q: z.string().trim().max(100).optional(),
  unscheduled: z.enum(['true', 'false']).optional(),
});
export type ContentListQuery = z.infer<typeof ContentListQuerySchema>;

export const MediaUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    tags: z.array(z.string().trim().min(1).max(40)).max(20),
    altText: text(500),
    rightsNotes: text(2000),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update.' });

export const MediaListQuerySchema = z.object({
  kind: z.enum(MEDIA_KINDS).optional(),
  tag: z.string().trim().max(40).optional(),
  q: z.string().trim().max(100).optional(),
});

/** Dimensions and length measured in the browser before upload. */
export const MediaMetaSchema = z.object({
  width: z.coerce.number().int().min(1).max(20000).nullable().default(null),
  height: z.coerce.number().int().min(1).max(20000).nullable().default(null),
  durationSeconds: z.coerce.number().min(0).max(86400).nullable().default(null),
});

export const MAX_MEDIA_BYTES = 50 * 1024 * 1024;

export const MEDIA_TYPES: Record<string, MediaKind> = {
  'image/png': 'image',
  'image/jpeg': 'image',
  'image/webp': 'image',
  'image/gif': 'image',
  'video/mp4': 'video',
  'video/quicktime': 'video',
  'video/webm': 'video',
  'application/pdf': 'document',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'document',
};


/** A media asset with a short-lived preview link (images only). */
export interface MediaWithPreview extends MediaAsset {
  previewUrl: string | null;
}

export interface ContentDetailResponse extends Omit<ContentDetail, 'media'> {
  media: MediaWithPreview[];
  /** True when this person may not browse the media library (viewers). */
  mediaHidden: boolean;
}

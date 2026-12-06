import type {
  AppNotification,
  Campaign,
  CampaignInput,
  ContentActivity,
  ContentCreateInput,
  ContentItem,
  ContentStatus,
  ContentUpdateInput,
  ContentVariant,
  MediaAsset,
  VariantInput,
  Member,
  Role,
  Task,
  TaskActivity,
  TaskAttachment,
  TaskCreateInput,
  TaskStatus,
  TaskUpdateInput,
} from '@mos/shared';

export interface Membership {
  workspaceId: string;
  workspaceName: string;
  role: Role;
}

/** Who is acting, resolved server-side on every request. */
export interface Actor {
  userId: string;
  role: Role;
  /** The user's own session token (Supabase mode) so database security applies. */
  token?: string;
}

export interface AuditEntry {
  workspaceId: string;
  actorId: string;
  action: string;
  entity: string;
  entityId: string;
  detail?: Record<string, unknown>;
  at: string;
}

export interface NewFile {
  name: string;
  mimeType: string;
  data: Buffer;
}

export type FileAccess = { url: string };

/**
 * Everything the API needs from storage. The demo store and the Supabase
 * store both implement it. The API does its own permission checks before
 * calling these; the Supabase store additionally runs every query as the
 * signed-in user so database policies apply too.
 */
export interface DataStore {
  authenticate(auth: { bearer?: string; demoUser?: string }): Promise<{ userId: string; token?: string } | null>;
  memberships(userId: string, token?: string): Promise<Membership[]>;
  members(workspaceId: string, actor: Actor): Promise<Member[]>;

  listTasks(workspaceId: string, actor: Actor): Promise<Task[]>;
  getTask(workspaceId: string, taskId: string, actor: Actor): Promise<Task | null>;
  createTask(workspaceId: string, input: TaskCreateInput, actor: Actor): Promise<Task>;
  updateTask(task: Task, patch: TaskUpdateInput, actor: Actor): Promise<Task>;
  changeStatus(task: Task, status: TaskStatus, note: string | undefined, actor: Actor): Promise<Task>;

  activity(task: Task, actor: Actor): Promise<TaskActivity[]>;
  addComment(task: Task, body: string, actor: Actor): Promise<TaskActivity>;

  attachments(task: Task, actor: Actor): Promise<TaskAttachment[]>;
  getAttachment(workspaceId: string, attachmentId: string, actor: Actor): Promise<TaskAttachment | null>;
  addLink(task: Task, link: { name: string; url: string }, actor: Actor): Promise<TaskAttachment>;
  addFile(task: Task, file: NewFile, actor: Actor): Promise<TaskAttachment>;
  fileAccess(attachment: TaskAttachment, actor: Actor): Promise<FileAccess>;
  deleteAttachment(attachment: TaskAttachment, actor: Actor): Promise<void>;

  // --- Phase 3: content planning -------------------------------------------
  campaigns(workspaceId: string, actor: Actor): Promise<Campaign[]>;
  getCampaign(workspaceId: string, campaignId: string, actor: Actor): Promise<Campaign | null>;
  createCampaign(workspaceId: string, input: CampaignInput, actor: Actor): Promise<Campaign>;
  updateCampaign(campaign: Campaign, patch: Partial<CampaignInput>, actor: Actor): Promise<Campaign>;
  deleteCampaign(campaign: Campaign, actor: Actor): Promise<void>;

  listContent(workspaceId: string, actor: Actor): Promise<ContentItem[]>;
  getContent(workspaceId: string, contentId: string, actor: Actor): Promise<ContentItem | null>;
  createContent(workspaceId: string, input: ContentCreateInput, actor: Actor): Promise<ContentItem>;
  updateContent(item: ContentItem, patch: ContentUpdateInput, actor: Actor): Promise<ContentItem>;
  changeContentStatus(
    item: ContentItem,
    status: ContentStatus,
    extra: { note?: string; publishedUrl?: string },
    actor: Actor,
  ): Promise<ContentItem>;
  duplicateContent(item: ContentItem, actor: Actor): Promise<ContentItem>;
  deleteContent(item: ContentItem, actor: Actor): Promise<void>;
  contentActivity(item: ContentItem, actor: Actor): Promise<ContentActivity[]>;

  variants(item: ContentItem, actor: Actor): Promise<ContentVariant[]>;
  createVariant(item: ContentItem, input: VariantInput, actor: Actor): Promise<ContentVariant>;
  updateVariant(item: ContentItem, variant: ContentVariant, input: VariantInput, actor: Actor): Promise<ContentVariant>;
  deleteVariant(item: ContentItem, variant: ContentVariant, actor: Actor): Promise<void>;

  listMedia(workspaceId: string, actor: Actor): Promise<MediaAsset[]>;
  getMedia(workspaceId: string, mediaId: string, actor: Actor): Promise<MediaAsset | null>;
  addMedia(workspaceId: string, file: NewMedia, actor: Actor): Promise<MediaAsset>;
  updateMedia(asset: MediaAsset, patch: MediaPatch, actor: Actor): Promise<MediaAsset>;
  /** Throws MediaInUseError when a platform version still uses the file. */
  deleteMedia(asset: MediaAsset, actor: Actor): Promise<void>;
  /** Short-lived links to the files, keyed by media id. */
  mediaUrls(assets: MediaAsset[], actor: Actor, opts: { download?: boolean }): Promise<Record<string, string>>;

  notifications(workspaceId: string, actor: Actor): Promise<AppNotification[]>;
  markNotificationsRead(workspaceId: string, ids: string[] | 'all', actor: Actor): Promise<void>;

  audit(entry: AuditEntry): Promise<void>;
}

export interface NewMedia {
  name: string;
  mimeType: string;
  kind: MediaAsset['kind'];
  data: Buffer;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
}

export interface MediaPatch {
  name?: string;
  tags?: string[];
  altText?: string;
  rightsNotes?: string;
}

/** Raised when deleting media that a platform version still uses. */
export class MediaInUseError extends Error {
  constructor(public usedBy: string[]) {
    super('This file is used in content. Remove it from those posts first.');
  }
}

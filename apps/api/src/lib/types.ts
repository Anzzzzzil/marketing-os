import { AI_APPLY_ERRORS } from '@mos/shared';
import type {
  AiFeature,
  AiGeneration,
  AiLanguage,
  AiSettingsInput,
  AiUsageRow,
  AppliedRefs,
  ApplyDraftInput,
  DraftRequest,
  VariationReview,
  AiApplyErrorCode,
  AppNotification,
  BrandProfile,
  BrandProfileInput,
  Campaign,
  CampaignInput,
  ContentActivity,
  ContentCreateInput,
  ContentItem,
  ContentStatus,
  ContentUpdateInput,
  ContentVariant,
  MediaAsset,
  MetricEntry,
  MetricEntryCreateInput,
  MetricFacts,
  Target,
  TargetCreateInput,
  TargetUpdateInput,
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
  /** IANA time zone used for target periods and reports. */
  timezone: string;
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

  // --- Phase 4: targets and reporting ----------------------------------------
  /** Targets the caller may see (personal targets only for the person and managers). */
  listTargets(workspaceId: string, actor: Actor): Promise<Target[]>;
  getTarget(workspaceId: string, targetId: string, actor: Actor): Promise<Target | null>;
  createTarget(workspaceId: string, input: NewTarget, actor: Actor): Promise<Target>;
  updateTarget(target: Target, patch: TargetUpdateInput, actor: Actor): Promise<Target>;
  deleteTarget(target: Target, actor: Actor): Promise<void>;
  /** Manually entered values the caller may see. */
  listEntries(workspaceId: string, actor: Actor): Promise<MetricEntry[]>;
  getEntry(workspaceId: string, entryId: string, actor: Actor): Promise<MetricEntry | null>;
  createEntry(workspaceId: string, input: MetricEntryCreateInput, actor: Actor): Promise<MetricEntry>;
  deleteEntry(entry: MetricEntry, actor: Actor): Promise<void>;
  /** Facts behind calculated metrics; task identities masked for non-managers. */
  metricFacts(workspaceId: string, window: { from: string; to: string }, actor: Actor): Promise<MetricFacts>;
  /** Per person for managers, one team-wide row (userId null) for everyone else. */
  teamReport(workspaceId: string, window: { from: string; to: string }, actor: Actor): Promise<TeamReportRow[]>;

  // --- Phase 5: Claude assistant ---------------------------------------------
  /** The workspace's default brand profile, or null when none is saved yet. */
  getBrandProfile(workspaceId: string, actor: Actor): Promise<BrandProfile | null>;
  saveBrandProfile(workspaceId: string, input: BrandProfileInput, actor: Actor): Promise<BrandProfile>;
  aiBudget(workspaceId: string, defaultBudget: number, actor: Actor): Promise<{ monthlyTokenBudget: number; usedTokens: number; reservedTokens: number }>;
  updateAiSettings(workspaceId: string, input: AiSettingsInput, actor: Actor): Promise<void>;
  /** Generations the caller may see: their own, or all for managers. */
  listGenerations(workspaceId: string, actor: Actor): Promise<AiGeneration[]>;
  getGeneration(workspaceId: string, id: string, actor: Actor): Promise<AiGeneration | null>;
  rejectGeneration(generation: AiGeneration, note: string, actor: Actor): Promise<void>;
  aiUsage(workspaceId: string, actor: Actor): Promise<AiUsageRow[]>;
  /**
   * Ledger: reserve budget atomically before calling the provider. The actor id
   * comes from the API's verified session, and the store re-checks membership.
   * Throws AiBudgetError when the budget would be exceeded.
   */
  aiReserve(req: AiReserveRequest): Promise<string>;
  /** Ledger: replace a reservation with actual usage. Once per generation. */
  aiSettle(req: AiSettleRequest): Promise<void>;
  /**
   * M2: save the creator's edit with its server-built review. Resets the
   * generation's acknowledgements. Runs through the ledger (service role).
   */
  aiSaveEdit(req: AiSaveEditRequest): Promise<void>;
  /** M2: acknowledge exactly the current flags of one variation, as the signed-in user. */
  aiAcknowledge(generation: AiGeneration, ack: AiAcknowledgeRequest, actor: Actor): Promise<void>;
  /**
   * M2: copy a stored, reviewed variation into a Draft, atomically and once.
   * Throws AiDraftError (conflicts), or errors with statusCode 403/404.
   */
  aiApply(generation: AiGeneration, input: ApplyDraftInput, actor: Actor): Promise<AppliedRefs>;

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

export type NewTarget = TargetCreateInput & Pick<Target, 'unit' | 'source' | 'calculation'>;

export interface TeamReportRow {
  userId: string | null;
  completed: number;
  withDue: number;
  onTime: number;
  revisions: number;
  open: number;
  overdue: number;
}

export interface AiReserveRequest {
  workspaceId: string;
  actorId: string;
  feature: AiFeature;
  model: string;
  language: AiLanguage | null;
  inputSummary: string;
  tokens: number;
  defaultBudget: number;
  /** M2: cleaned request options, stored so the draft can be regenerated. */
  request?: DraftRequest | null;
  /** M2: the generation being regenerated (must be the actor's, or the actor a manager). */
  parentId?: string | null;
}

export interface AiSettleRequest {
  generationId: string;
  workspaceId: string;
  status: 'draft' | 'failed';
  inputTokens: number;
  outputTokens: number;
  usageUncertain: boolean;
  output: unknown;
  flags: unknown[];
  cost: number | null;
  currency: string | null;
  pricing: unknown;
  error: string | null;
  /** M2: review record per variation (drafts only). */
  review?: VariationReview[];
}

export interface AiSaveEditRequest {
  generationId: string;
  workspaceId: string;
  actorId: string;
  output: unknown;
  review: VariationReview[];
  flags: unknown[];
}

export interface AiAcknowledgeRequest {
  variationIndex: number;
  contentHash: string;
  flagIds: string[];
}

/** A refused draft action with a code the screen understands (409 unless noted). */
export class AiDraftError extends Error {
  constructor(public code: AiApplyErrorCode, message?: string, public status = 409) {
    super(message ?? AI_APPLY_ERRORS[code]);
  }
}

/** The workspace's monthly AI budget would be exceeded. */
export class AiBudgetError extends Error {
  constructor() {
    super('The workspace AI budget for this month is used up. A manager can raise it in Settings.');
  }
}

/** The AI ledger can't run (e.g. SUPABASE_SERVICE_ROLE_KEY missing). */
export class AiUnavailableError extends Error {}

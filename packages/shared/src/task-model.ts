/**
 * Task domain model shared by the web app and the API:
 * record shapes, request schemas (validated on both sides), and the
 * calculations behind overdue flags and the workload view.
 */
import { z } from 'zod';
import type { Role } from './roles.ts';
import { TASK_PRIORITIES, TASK_STATUSES, type TaskPriority, type TaskStatus } from './tasks.ts';
import { TASK_DELIVERABLES, type TaskDeliverable } from './metric-catalog.ts';

export const TASK_PLATFORMS = ['instagram', 'facebook', 'youtube', 'cross_platform', 'internal'] as const;
export type TaskPlatform = (typeof TASK_PLATFORMS)[number];

export const TASK_PLATFORM_LABELS: Record<TaskPlatform, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  youtube: 'YouTube',
  cross_platform: 'Cross-platform',
  internal: 'Internal',
};

export interface Task {
  id: string;
  workspaceId: string;
  /** Content item this production task belongs to, if any. */
  contentId: string | null;
  title: string;
  brief: string;
  acceptanceCriteria: string;
  platform: TaskPlatform;
  /** What the task produces; used by output targets such as "designs completed". */
  deliverable: TaskDeliverable | null;
  assigneeId: string | null;
  reviewerId: string | null;
  collaboratorIds: string[];
  status: TaskStatus;
  priority: TaskPriority;
  progress: number | null;
  startAt: string | null;
  dueAt: string | null;
  plannedEffortHours: number | null;
  revisionCount: number;
  submittedAt: string | null;
  completedAt: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  commentCount: number;
  attachmentCount: number;
}

export const ACTIVITY_EVENTS = ['created', 'status_changed', 'comment', 'assigned', 'file_added', 'updated'] as const;
export type ActivityEvent = (typeof ACTIVITY_EVENTS)[number];

export interface TaskActivity {
  id: string;
  taskId: string;
  actorId: string | null;
  event: ActivityEvent;
  comment: string | null;
  fromStatus: TaskStatus | null;
  toStatus: TaskStatus | null;
  detail: Record<string, unknown>;
  createdAt: string;
}

export interface TaskAttachment {
  id: string;
  taskId: string;
  kind: 'file' | 'link';
  name: string;
  url: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  uploadedBy: string | null;
  createdAt: string;
}

export const NOTIFICATION_KINDS = [
  'task_assigned',
  'task_submitted',
  'revision_requested',
  'task_approved',
  'task_comment',
  'content_submitted',
  'content_revision_requested',
  'content_approved',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export interface AppNotification {
  id: string;
  workspaceId: string;
  userId: string;
  kind: NotificationKind;
  taskId: string | null;
  contentId: string | null;
  actorId: string | null;
  message: string;
  readAt: string | null;
  createdAt: string;
}

export interface Member {
  userId: string;
  name: string;
  email: string;
  initials: string;
  role: Role;
}

export interface TaskDetail {
  task: Task;
  activity: TaskActivity[];
  attachments: TaskAttachment[];
}

// ---------------------------------------------------------------------------
// Request schemas
// ---------------------------------------------------------------------------
const id = z.string().min(1).max(64);
const isoDate = z.string().datetime({ offset: true });
const longText = (max: number) => z.string().trim().max(max);

export const TaskCreateSchema = z
  .object({
    title: z.string().trim().min(1, 'Give the task a title.').max(200),
    brief: longText(5000).default(''),
    acceptanceCriteria: longText(3000).default(''),
    platform: z.enum(TASK_PLATFORMS).default('internal'),
    deliverable: z.enum(TASK_DELIVERABLES).nullable().default(null),
    assigneeId: id.nullable().default(null),
    reviewerId: id.nullable().default(null),
    collaboratorIds: z.array(id).max(20).default([]),
    priority: z.enum(TASK_PRIORITIES).default('medium'),
    startAt: isoDate.nullable().default(null),
    dueAt: isoDate.nullable().default(null),
    plannedEffortHours: z.number().min(0).max(1000).nullable().default(null),
    contentId: id.nullable().default(null),
  })
  .refine((v) => !v.startAt || !v.dueAt || v.startAt <= v.dueAt, {
    message: 'The due date must be on or after the start date.',
    path: ['dueAt'],
  })
  .refine((v) => !v.assigneeId || v.assigneeId !== v.reviewerId, {
    message: 'The reviewer must be someone other than the assignee.',
    path: ['reviewerId'],
  });
export type TaskCreateInput = z.infer<typeof TaskCreateSchema>;

/** Field edits. Managers may change any of these; others only `progress`. */
export const TaskUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    brief: longText(5000),
    acceptanceCriteria: longText(3000),
    platform: z.enum(TASK_PLATFORMS),
    deliverable: z.enum(TASK_DELIVERABLES).nullable(),
    assigneeId: id.nullable(),
    reviewerId: id.nullable(),
    collaboratorIds: z.array(id).max(20),
    priority: z.enum(TASK_PRIORITIES),
    startAt: isoDate.nullable(),
    dueAt: isoDate.nullable(),
    plannedEffortHours: z.number().min(0).max(1000).nullable(),
    progress: z.number().int().min(0).max(100).nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update.' });
export type TaskUpdateInput = z.infer<typeof TaskUpdateSchema>;

export const ASSIGNEE_EDITABLE_FIELDS: ReadonlySet<keyof TaskUpdateInput> = new Set(['progress']);

export const StatusChangeSchema = z
  .object({
    status: z.enum(TASK_STATUSES),
    note: longText(2000).optional(),
  })
  .refine((v) => v.status !== 'needs_revision' || (v.note && v.note.length > 0), {
    message: 'Explain what needs to change when requesting a revision.',
    path: ['note'],
  });
export type StatusChangeInput = z.infer<typeof StatusChangeSchema>;

export const CommentSchema = z.object({ body: z.string().trim().min(1, 'Write a comment first.').max(4000) });

export const LinkAttachmentSchema = z.object({
  name: z.string().trim().min(1).max(200),
  url: z
    .string()
    .trim()
    .url('Enter a full link starting with https://')
    .refine((u) => /^https?:\/\//i.test(u), 'Only http and https links are allowed.'),
});

export const TaskListQuerySchema = z.object({
  status: z.enum(TASK_STATUSES).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  platform: z.enum(TASK_PLATFORMS).optional(),
  assigneeId: id.optional(),
  q: z.string().trim().max(100).optional(),
  mine: z.enum(['true', 'false']).optional(),
  contentId: id.optional(),
});
export type TaskListQuery = z.infer<typeof TaskListQuerySchema>;

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

/** Allowed proof-of-work file types. HTML and SVG are excluded on purpose (script risk). */
export const ALLOWED_ATTACHMENT_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'text/plain': 'txt',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
};

export const INLINE_PREVIEW_TYPES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

// ---------------------------------------------------------------------------
// Calculations
// ---------------------------------------------------------------------------
/** Statuses where the deadline is still the assignee's responsibility. */
const WORKING: ReadonlySet<TaskStatus> = new Set(['assigned', 'in_progress', 'needs_revision', 'blocked']);

export function isOverdue(task: Pick<Task, 'status' | 'dueAt'>, now: number = Date.now()): boolean {
  return !!task.dueAt && WORKING.has(task.status) && new Date(task.dueAt).getTime() < now;
}

export function isOpen(task: Pick<Task, 'status'>): boolean {
  return task.status !== 'completed';
}

export interface WorkloadRow {
  userId: string;
  open: number;
  overdue: number;
  awaitingReview: number;
  blocked: number;
  completed: number;
  /** Completed tasks whose first submission met the due date; null when none had a due date. */
  onTimeRate: number | null;
  revisions: number;
  plannedHoursOpen: number;
}

/**
 * Workload per member. Deliberately several separate measures rather than
 * one score: the blueprint warns against ranking people by task count.
 */
export function computeWorkload(
  tasks: readonly Task[],
  memberIds: readonly string[],
  opts: { now?: number; since?: number } = {},
): WorkloadRow[] {
  const now = opts.now ?? Date.now();
  const since = opts.since ?? 0;
  return memberIds.map((userId) => {
    const mine = tasks.filter((t) => t.assigneeId === userId);
    const completed = mine.filter(
      (t) => t.status === 'completed' && t.completedAt && new Date(t.completedAt).getTime() >= since,
    );
    const measurable = completed.filter((t) => t.dueAt && t.submittedAt);
    const onTime = measurable.filter((t) => t.submittedAt! <= t.dueAt!).length;
    return {
      userId,
      open: mine.filter(isOpen).length,
      overdue: mine.filter((t) => isOverdue(t, now)).length,
      awaitingReview: mine.filter((t) => t.status === 'submitted').length,
      blocked: mine.filter((t) => t.status === 'blocked').length,
      completed: completed.length,
      onTimeRate: measurable.length ? Math.round((onTime / measurable.length) * 100) : null,
      revisions: mine.reduce((sum, t) => sum + t.revisionCount, 0),
      plannedHoursOpen: mine.filter(isOpen).reduce((sum, t) => sum + (t.plannedEffortHours ?? 0), 0),
    };
  });
}

/** Who may see a task: managers see all; others only tasks they are part of. */
export function canSeeTask(
  task: Pick<Task, 'assigneeId' | 'reviewerId' | 'collaboratorIds'>,
  userId: string,
  seesAll: boolean,
): boolean {
  return seesAll || task.assigneeId === userId || task.reviewerId === userId || task.collaboratorIds.includes(userId);
}

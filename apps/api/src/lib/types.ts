import type {
  AppNotification,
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

  notifications(workspaceId: string, actor: Actor): Promise<AppNotification[]>;
  markNotificationsRead(workspaceId: string, ids: string[] | 'all', actor: Actor): Promise<void>;

  audit(entry: AuditEntry): Promise<void>;
}

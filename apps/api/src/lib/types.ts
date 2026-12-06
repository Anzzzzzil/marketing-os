import type { Role, TaskPriority, TaskStatus } from '@mos/shared';

export interface Membership {
  workspaceId: string;
  workspaceName: string;
  role: Role;
}

export interface Task {
  id: string;
  workspaceId: string;
  title: string;
  assigneeId: string | null;
  reviewerId: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  dueAt: string | null;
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

/** Everything the API needs from storage. Demo and Supabase both implement it. */
export interface DataStore {
  /** Resolve the signed-in user from a request's auth material, or null. */
  authenticate(auth: { bearer?: string; demoUser?: string }): Promise<{ userId: string; token?: string } | null>;
  memberships(userId: string, token?: string): Promise<Membership[]>;
  listTasks(workspaceId: string, opts: { assigneeId?: string }, token?: string): Promise<Task[]>;
  getTask(workspaceId: string, taskId: string, token?: string): Promise<Task | null>;
  updateTaskStatus(task: Task, status: TaskStatus, actorId: string, token?: string): Promise<Task>;
  audit(entry: AuditEntry): Promise<void>;
}

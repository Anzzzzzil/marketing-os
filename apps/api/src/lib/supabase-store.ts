/**
 * Supabase-backed store. Every query runs as the signed-in user (their JWT
 * is forwarded), so the database's row-level-security policies and triggers
 * apply on top of the API's own permission checks - two independent layers.
 * History, notifications and counters are written by database triggers.
 */
import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  isRole,
  type AppNotification,
  type Member,
  type Task,
  type TaskActivity,
  type TaskAttachment,
  type TaskUpdateInput,
} from '@mos/shared';
import type { Actor, DataStore, Membership } from './types.ts';
import { createSupabaseContent } from './supabase-content.ts';
import { createSupabaseTargets } from './supabase-targets.ts';
import { createSupabaseAi } from './supabase-ai.ts';

const BUCKET = 'task-files';

const TASK_COLUMNS =
  'id, workspace_id, content_id, title, brief, acceptance_criteria, platform, deliverable, assignee_id, reviewer_id, collaborator_ids, status, priority, progress, start_at, due_at, planned_effort_hours, revision_count, submitted_at, completed_at, created_by, created_at, updated_at, comment_count, attachment_count';

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

function toTask(r: Row): Task {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    contentId: str(r.content_id),
    title: String(r.title),
    brief: String(r.brief ?? ''),
    acceptanceCriteria: String(r.acceptance_criteria ?? ''),
    platform: r.platform as Task['platform'],
    deliverable: (str(r.deliverable) as Task['deliverable']) ?? null,
    assigneeId: str(r.assignee_id),
    reviewerId: str(r.reviewer_id),
    collaboratorIds: (r.collaborator_ids as string[] | null) ?? [],
    status: r.status as Task['status'],
    priority: r.priority as Task['priority'],
    progress: num(r.progress),
    startAt: str(r.start_at),
    dueAt: str(r.due_at),
    plannedEffortHours: num(r.planned_effort_hours),
    revisionCount: Number(r.revision_count ?? 0),
    submittedAt: str(r.submitted_at),
    completedAt: str(r.completed_at),
    createdBy: str(r.created_by),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    commentCount: Number(r.comment_count ?? 0),
    attachmentCount: Number(r.attachment_count ?? 0),
  };
}

function toActivity(r: Row): TaskActivity {
  return {
    id: String(r.id),
    taskId: String(r.task_id),
    actorId: str(r.actor_id),
    event: r.event as TaskActivity['event'],
    comment: str(r.comment),
    fromStatus: (r.from_status as TaskActivity['fromStatus']) ?? null,
    toStatus: (r.to_status as TaskActivity['toStatus']) ?? null,
    detail: (r.detail as Record<string, unknown>) ?? {},
    createdAt: String(r.created_at),
  };
}

function toAttachment(r: Row): TaskAttachment & { storagePath: string | null } {
  return {
    id: String(r.id),
    taskId: String(r.task_id),
    kind: r.kind as TaskAttachment['kind'],
    name: String(r.name),
    url: str(r.url),
    mimeType: str(r.mime_type),
    sizeBytes: num(r.size_bytes),
    uploadedBy: str(r.uploaded_by),
    createdAt: String(r.created_at),
    storagePath: str(r.storage_path),
  };
}

const ATTACHMENT_COLUMNS = 'id, task_id, kind, name, url, mime_type, size_bytes, uploaded_by, created_at, storage_path';

/** Map our camelCase patch onto database columns. */
const COLUMN: Record<keyof TaskUpdateInput, string> = {
  title: 'title',
  brief: 'brief',
  acceptanceCriteria: 'acceptance_criteria',
  platform: 'platform',
  deliverable: 'deliverable',
  assigneeId: 'assignee_id',
  reviewerId: 'reviewer_id',
  collaboratorIds: 'collaborator_ids',
  priority: 'priority',
  startAt: 'start_at',
  dueAt: 'due_at',
  plannedEffortHours: 'planned_effort_hours',
  progress: 'progress',
};

function initialsOf(name: string): string {
  return name.split(/\s+/).map((p) => p[0] ?? '').join('').slice(0, 2).toUpperCase() || '?';
}

export function createSupabaseStore(url: string, anonKey: string, serviceRoleKey?: string): DataStore {
  const base = createClient(url, anonKey, { auth: { persistSession: false } });

  const db = (actor: { token?: string }): SupabaseClient => {
    if (!actor.token) throw new Error('Missing user token');
    return createClient(url, anonKey, {
      auth: { persistSession: false },
      global: { headers: { Authorization: `Bearer ${actor.token}` } },
    });
  };

  const must = <T>(res: { data: T | null; error: { message: string; code?: string } | null }): T => {
    if (res.error) throw Object.assign(new Error(res.error.message), { dbCode: res.error.code });
    return res.data as T;
  };

  return {
    ...createSupabaseContent(db),
    ...createSupabaseTargets(db),
    ...createSupabaseAi(db, { url, serviceRoleKey }),

    async authenticate({ bearer }) {
      if (!bearer) return null;
      const { data, error } = await base.auth.getUser(bearer);
      if (error || !data.user) return null;
      return { userId: data.user.id, token: bearer };
    },

    async memberships(userId, token) {
      const data = must(
        await db({ token })
          .from('workspace_members')
          .select('role, workspace:workspaces(id, name, timezone)')
          .eq('user_id', userId),
      );
      return (data ?? []).flatMap((row): Membership[] => {
        const ws = Array.isArray(row.workspace) ? row.workspace[0] : row.workspace;
        if (!ws || !isRole(row.role)) return [];
        return [{ workspaceId: ws.id, workspaceName: ws.name, timezone: ws.timezone || 'Asia/Kolkata', role: row.role }];
      });
    },

    async members(workspaceId, actor): Promise<Member[]> {
      const client = db(actor);
      const rows = must(await client.from('workspace_members').select('user_id, role').eq('workspace_id', workspaceId));
      const ids = rows.map((r) => r.user_id as string);
      if (ids.length === 0) return [];
      const profiles = must(await client.from('profiles').select('id, full_name, email').in('id', ids));
      return rows.flatMap((r) => {
        if (!isRole(r.role)) return [];
        const p = profiles.find((x) => x.id === r.user_id);
        const name = (p?.full_name as string) || (p?.email as string) || 'Team member';
        return [{ userId: r.user_id as string, name, email: (p?.email as string) ?? '', initials: initialsOf(name), role: r.role }];
      });
    },

    async listTasks(workspaceId, actor) {
      const data = must(
        await db(actor)
          .from('tasks')
          .select(TASK_COLUMNS)
          .eq('workspace_id', workspaceId)
          .order('due_at', { ascending: true, nullsFirst: false })
          .limit(1000),
      );
      return (data as Row[]).map(toTask);
    },

    async getTask(workspaceId, taskId, actor) {
      const data = must(
        await db(actor).from('tasks').select(TASK_COLUMNS).eq('workspace_id', workspaceId).eq('id', taskId).maybeSingle(),
      );
      return data ? toTask(data as unknown as Row) : null;
    },

    async createTask(workspaceId, input, actor) {
      const data = must(
        await db(actor)
          .from('tasks')
          .insert({
            workspace_id: workspaceId,
            title: input.title,
            brief: input.brief,
            acceptance_criteria: input.acceptanceCriteria,
            platform: input.platform,
            deliverable: input.deliverable,
            assignee_id: input.assigneeId,
            reviewer_id: input.reviewerId,
            collaborator_ids: input.collaboratorIds,
            priority: input.priority,
            start_at: input.startAt,
            due_at: input.dueAt,
            planned_effort_hours: input.plannedEffortHours,
            content_id: input.contentId,
          })
          .select(TASK_COLUMNS)
          .single(),
      );
      return toTask(data as unknown as Row);
    },

    async updateTask(task, patch, actor) {
      const update: Row = {};
      for (const [key, value] of Object.entries(patch)) update[COLUMN[key as keyof TaskUpdateInput]] = value;
      const data = must(
        await db(actor).from('tasks').update(update).eq('id', task.id).select(TASK_COLUMNS).single(),
      );
      return toTask(data as unknown as Row);
    },

    async changeStatus(task, status, note, actor) {
      const data = must(
        await db(actor).rpc('change_task_status', { p_task: task.id, p_status: status, p_note: note ?? null }).single(),
      );
      return toTask(data as unknown as Row);
    },

    async activity(task, actor) {
      const data = must(
        await db(actor)
          .from('task_activity')
          .select('id, task_id, actor_id, event, comment, from_status, to_status, detail, created_at')
          .eq('task_id', task.id)
          .order('created_at', { ascending: true })
          .limit(500),
      );
      return (data as Row[]).map(toActivity);
    },

    async addComment(task, body, actor) {
      const data = must(
        await db(actor)
          .from('task_activity')
          .insert({ workspace_id: task.workspaceId, task_id: task.id, actor_id: actor.userId, event: 'comment', comment: body })
          .select('id, task_id, actor_id, event, comment, from_status, to_status, detail, created_at')
          .single(),
      );
      return toActivity(data as unknown as Row);
    },

    async attachments(task, actor) {
      const data = must(
        await db(actor).from('task_attachments').select(ATTACHMENT_COLUMNS).eq('task_id', task.id).order('created_at'),
      );
      return (data as Row[]).map((r) => {
        const { storagePath: _p, ...a } = toAttachment(r);
        return a;
      });
    },

    async getAttachment(workspaceId, attachmentId, actor) {
      const data = must(
        await db(actor)
          .from('task_attachments')
          .select(ATTACHMENT_COLUMNS)
          .eq('workspace_id', workspaceId)
          .eq('id', attachmentId)
          .maybeSingle(),
      );
      return data ? toAttachment(data as unknown as Row) : null;
    },

    async addLink(task, link, actor) {
      const data = must(
        await db(actor)
          .from('task_attachments')
          .insert({ workspace_id: task.workspaceId, task_id: task.id, kind: 'link', name: link.name, url: link.url, uploaded_by: actor.userId })
          .select(ATTACHMENT_COLUMNS)
          .single(),
      );
      const { storagePath: _p, ...a } = toAttachment(data as unknown as Row);
      return a;
    },

    async addFile(task, file, actor) {
      const client = db(actor);
      const safe = file.name.replace(/[^\w.-]+/g, '_').slice(-120);
      const path = `${task.workspaceId}/${task.id}/${randomUUID()}-${safe}`;
      const up = await client.storage.from(BUCKET).upload(path, file.data, { contentType: file.mimeType, upsert: false });
      if (up.error) throw new Error(up.error.message);
      const res = await client
        .from('task_attachments')
        .insert({
          workspace_id: task.workspaceId, task_id: task.id, kind: 'file', name: file.name,
          storage_path: path, mime_type: file.mimeType, size_bytes: file.data.length, uploaded_by: actor.userId,
        })
        .select(ATTACHMENT_COLUMNS)
        .single();
      if (res.error) {
        await client.storage.from(BUCKET).remove([path]); // don't leave orphaned files
        throw new Error(res.error.message);
      }
      const { storagePath: _p, ...a } = toAttachment(res.data as unknown as Row);
      return a;
    },

    async fileAccess(attachment, actor) {
      const path = (attachment as TaskAttachment & { storagePath?: string | null }).storagePath;
      if (!path) throw new Error('Attachment has no file');
      const res = await db(actor).storage.from(BUCKET).createSignedUrl(path, 60, { download: attachment.name });
      if (res.error) throw new Error(res.error.message);
      return { url: res.data.signedUrl };
    },

    async deleteAttachment(attachment, actor) {
      const client = db(actor);
      const path = (attachment as TaskAttachment & { storagePath?: string | null }).storagePath;
      must(await client.from('task_attachments').delete().eq('id', attachment.id));
      if (path) await client.storage.from(BUCKET).remove([path]);
    },

    async notifications(workspaceId, actor: Actor): Promise<AppNotification[]> {
      const data = must(
        await db(actor)
          .from('notifications')
          .select('id, workspace_id, user_id, kind, task_id, content_id, actor_id, message, read_at, created_at')
          .eq('workspace_id', workspaceId)
          .eq('user_id', actor.userId)
          .order('created_at', { ascending: false })
          .limit(50),
      );
      return (data as Row[]).map((r) => ({
        id: String(r.id),
        workspaceId: String(r.workspace_id),
        userId: String(r.user_id),
        kind: r.kind as AppNotification['kind'],
        taskId: str(r.task_id),
        contentId: str(r.content_id),
        actorId: str(r.actor_id),
        message: String(r.message),
        readAt: str(r.read_at),
        createdAt: String(r.created_at),
      }));
    },

    async markNotificationsRead(workspaceId, ids, actor) {
      let q = db(actor)
        .from('notifications')
        .update({ read_at: new Date().toISOString() })
        .eq('workspace_id', workspaceId)
        .eq('user_id', actor.userId)
        .is('read_at', null);
      if (ids !== 'all') q = q.in('id', ids);
      must(await q);
    },

    async audit() {
      // Status changes, role changes and attachments are audited by database
      // triggers (see supabase/migrations), so no client can skip them.
    },
  };
}

/**
 * Supabase-backed store. Every query runs as the signed-in user (their JWT
 * is forwarded), so the database's row-level-security policies apply on top
 * of the API's own permission checks - two independent layers.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { isRole, type TaskStatus } from '@mos/shared';
import type { DataStore, Membership, Task } from './types.ts';

interface TaskRow {
  id: string;
  workspace_id: string;
  title: string;
  assignee_id: string | null;
  reviewer_id: string | null;
  status: TaskStatus;
  priority: Task['priority'];
  due_at: string | null;
}

const TASK_COLUMNS = 'id, workspace_id, title, assignee_id, reviewer_id, status, priority, due_at';

function toTask(r: TaskRow): Task {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    title: r.title,
    assigneeId: r.assignee_id,
    reviewerId: r.reviewer_id,
    status: r.status,
    priority: r.priority,
    dueAt: r.due_at,
  };
}

export function createSupabaseStore(url: string, anonKey: string): DataStore {
  const base = createClient(url, anonKey, { auth: { persistSession: false } });

  const asUser = (token?: string): SupabaseClient => {
    if (!token) throw new Error('Missing user token');
    return createClient(url, anonKey, {
      auth: { persistSession: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
  };

  return {
    async authenticate({ bearer }) {
      if (!bearer) return null;
      const { data, error } = await base.auth.getUser(bearer);
      if (error || !data.user) return null;
      return { userId: data.user.id, token: bearer };
    },

    async memberships(userId, token) {
      const { data, error } = await asUser(token)
        .from('workspace_members')
        .select('role, workspace:workspaces(id, name)')
        .eq('user_id', userId);
      if (error) throw error;
      return (data ?? []).flatMap((row): Membership[] => {
        const ws = Array.isArray(row.workspace) ? row.workspace[0] : row.workspace;
        if (!ws || !isRole(row.role)) return [];
        return [{ workspaceId: ws.id, workspaceName: ws.name, role: row.role }];
      });
    },

    async listTasks(workspaceId, { assigneeId }, token) {
      let q = asUser(token).from('tasks').select(TASK_COLUMNS).eq('workspace_id', workspaceId);
      if (assigneeId) q = q.eq('assignee_id', assigneeId);
      const { data, error } = await q.order('due_at', { ascending: true, nullsFirst: false });
      if (error) throw error;
      return (data as TaskRow[]).map(toTask);
    },

    async getTask(workspaceId, taskId, token) {
      const { data, error } = await asUser(token)
        .from('tasks')
        .select(TASK_COLUMNS)
        .eq('workspace_id', workspaceId)
        .eq('id', taskId)
        .maybeSingle();
      if (error) throw error;
      return data ? toTask(data as TaskRow) : null;
    },

    async updateTaskStatus(task, status, _actorId, token) {
      const { data, error } = await asUser(token)
        .from('tasks')
        .update({ status })
        .eq('id', task.id)
        .eq('status', task.status) // optimistic check: fail if someone changed it meanwhile
        .select(TASK_COLUMNS)
        .single();
      if (error) throw error;
      return toTask(data as TaskRow);
    },

    async audit() {
      // Task status changes are written to audit_logs by a database trigger
      // (see supabase/migrations), so they can't be skipped by any client.
    },
  };
}

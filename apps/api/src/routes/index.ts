import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { can, checkTaskTransition, TASK_STATUSES } from '@mos/shared';
import type { DataStore } from '../lib/types.ts';
import { makeGuards } from '../auth/guard.ts';

const WorkspaceParams = z.object({ workspaceId: z.string().min(1).max(64) });
const TaskParams = WorkspaceParams.extend({ taskId: z.string().min(1).max(64) });
const StatusBody = z.object({ status: z.enum(TASK_STATUSES) });

export async function registerRoutes(app: FastifyInstance, store: DataStore, opts: { demoMode: boolean }) {
  const { requireUser, requireWorkspace } = makeGuards(store, opts);

  app.get('/api/health', async () => ({ ok: true, mode: opts.demoMode ? 'demo' : 'supabase' }));

  app.get('/api/me', { preHandler: requireUser }, async (req) => {
    const auth = req.auth!;
    return { userId: auth.userId, memberships: await store.memberships(auth.userId, auth.token) };
  });

  app.get<{ Params: { workspaceId: string } }>(
    '/api/workspaces/:workspaceId/tasks',
    { preHandler: [requireUser, requireWorkspace('tasks:view_own', 'tasks:view_all')] },
    async (req, reply) => {
      const params = WorkspaceParams.safeParse(req.params);
      if (!params.success) return reply.code(400).send({ error: 'invalid_params' });
      const ctx = req.workspace!;
      // Members only ever receive their own tasks; managers get the whole workspace.
      const assigneeId = can(ctx.role, 'tasks:view_all') ? undefined : ctx.userId;
      return { tasks: await store.listTasks(ctx.workspaceId, { assigneeId }, ctx.token) };
    },
  );

  app.patch<{ Params: { workspaceId: string; taskId: string } }>(
    '/api/workspaces/:workspaceId/tasks/:taskId/status',
    { preHandler: [requireUser, requireWorkspace()] },
    async (req, reply) => {
      const params = TaskParams.safeParse(req.params);
      const body = StatusBody.safeParse(req.body);
      if (!params.success || !body.success) {
        return reply.code(400).send({ error: 'invalid_request', message: 'A valid task status is required.' });
      }
      const ctx = req.workspace!;
      const task = await store.getTask(ctx.workspaceId, params.data.taskId, ctx.token);
      // Treat tasks a member can't see as missing.
      const visible = task && (can(ctx.role, 'tasks:view_all') || task.assigneeId === ctx.userId || task.reviewerId === ctx.userId);
      if (!task || !visible) return reply.code(404).send({ error: 'not_found', message: 'Task not found.' });

      const check = checkTaskTransition(task.status, body.data.status, {
        role: ctx.role,
        isAssignee: task.assigneeId === ctx.userId,
        isReviewer: task.reviewerId === ctx.userId,
      });
      if (!check.ok) return reply.code(403).send({ error: 'forbidden', message: check.reason });

      const updated = await store.updateTaskStatus(task, body.data.status, ctx.userId, ctx.token);
      await store.audit({
        workspaceId: ctx.workspaceId,
        actorId: ctx.userId,
        action: 'task.status_changed',
        entity: 'task',
        entityId: task.id,
        detail: { from: task.status, to: updated.status },
        at: new Date().toISOString(),
      });
      return { task: updated };
    },
  );
}

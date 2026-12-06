import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  ALLOWED_ATTACHMENT_TYPES,
  ASSIGNEE_EDITABLE_FIELDS,
  CommentSchema,
  LinkAttachmentSchema,
  MAX_ATTACHMENT_BYTES,
  StatusChangeSchema,
  TaskCreateSchema,
  TaskListQuerySchema,
  TaskUpdateSchema,
  can,
  canSeeTask,
  checkTaskTransition,
  computeWorkload,
  type Member,
  type Task,
  type TaskDetail,
} from '@mos/shared';
import type { DataStore } from '../lib/types.ts';
import type { Guards, WorkspaceContext } from '../auth/guard.ts';
import { forbidden, notFound, parse } from './http.ts';

type G = { Params: Record<string, string>; Querystring: Record<string, string> };
type Req = FastifyRequest<G>;

/**
 * Checks that every person named on a task belongs to the workspace and can
 * do work (viewers are read-only). Returns an error message or null.
 */
function checkPeople(
  members: Member[],
  people: { assigneeId?: string | null; reviewerId?: string | null; collaboratorIds?: string[] },
): string | null {
  const byId = new Map(members.map((m) => [m.userId, m]));
  const named = [people.assigneeId, people.reviewerId, ...(people.collaboratorIds ?? [])].filter(
    (x): x is string => !!x,
  );
  for (const id of named) {
    const m = byId.get(id);
    if (!m) return 'Everyone on a task must be a member of this workspace.';
    if (m.role === 'viewer') return `${m.name} has view-only access and can't be added to tasks.`;
  }
  if (people.assigneeId && people.assigneeId === people.reviewerId) {
    return 'The reviewer must be someone other than the assignee.';
  }
  return null;
}

export async function registerTaskRoutes(app: FastifyInstance, store: DataStore, guards: Guards) {
  const { requireUser, requireWorkspace } = guards;
  const viewTasks = [requireUser, requireWorkspace('tasks:view_own', 'tasks:view_all')];
  const base = '/api/workspaces/:workspaceId';

  /** Load a task the caller is allowed to see, or reply 404. */
  async function loadTask(req: Req, reply: FastifyReply): Promise<{ ctx: WorkspaceContext; task: Task } | undefined> {
    const ctx = req.workspace!;
    const taskId = req.params.taskId ?? '';
    if (taskId.length === 0 || taskId.length > 64) {
      notFound(reply, 'Task');
      return undefined;
    }
    const task = await store.getTask(ctx.workspaceId, taskId, ctx);
    if (!task || !canSeeTask(task, ctx.userId, can(ctx.role, 'tasks:view_all'))) {
      // Tasks you can't see are reported as missing, not forbidden.
      notFound(reply, 'Task');
      return undefined;
    }
    return { ctx, task };
  }

  app.get<G>(`${base}/members`, { preHandler: [requireUser, requireWorkspace()] }, async (req) => {
    const ctx = req.workspace!;
    return { members: await store.members(ctx.workspaceId, ctx) };
  });

  app.get<G>(`${base}/tasks`, { preHandler: viewTasks }, async (req, reply) => {
    const query = parse(TaskListQuerySchema, req.query, reply);
    if (!query) return;
    const ctx = req.workspace!;
    const seesAll = can(ctx.role, 'tasks:view_all');
    const q = query.q?.toLowerCase();
    const tasks = (await store.listTasks(ctx.workspaceId, ctx))
      .filter((t) => canSeeTask(t, ctx.userId, seesAll))
      .filter((t) => (query.mine === 'true' ? t.assigneeId === ctx.userId : true))
      .filter((t) => (query.status ? t.status === query.status : true))
      .filter((t) => (query.priority ? t.priority === query.priority : true))
      .filter((t) => (query.platform ? t.platform === query.platform : true))
      .filter((t) => (query.assigneeId ? t.assigneeId === query.assigneeId : true))
      .filter((t) => (query.contentId ? t.contentId === query.contentId : true))
      .filter((t) => (q ? `${t.title} ${t.brief}`.toLowerCase().includes(q) : true));
    return { tasks };
  });

  app.post<G>(`${base}/tasks`, { preHandler: [requireUser, requireWorkspace('tasks:create')] }, async (req, reply) => {
    const input = parse(TaskCreateSchema, req.body, reply);
    if (!input) return;
    const ctx = req.workspace!;
    const problem = checkPeople(await store.members(ctx.workspaceId, ctx), input);
    if (problem) return reply.code(400).send({ error: 'invalid_request', message: problem });
    if (input.contentId && !(await store.getContent(ctx.workspaceId, input.contentId, ctx))) {
      return reply.code(400).send({ error: 'invalid_request', message: 'That content item was not found in this workspace.' });
    }
    const task = await store.createTask(ctx.workspaceId, input, ctx);
    await store.audit({
      workspaceId: ctx.workspaceId, actorId: ctx.userId, action: 'task.created', entity: 'task', entityId: task.id,
      at: new Date().toISOString(),
    });
    return reply.code(201).send({ task });
  });

  app.get<G>(`${base}/tasks/:taskId`, { preHandler: viewTasks }, async (req, reply) => {
    const loaded = await loadTask(req, reply);
    if (!loaded) return;
    const [activity, attachments] = await Promise.all([
      store.activity(loaded.task, loaded.ctx),
      store.attachments(loaded.task, loaded.ctx),
    ]);
    const detail: TaskDetail = { task: loaded.task, activity, attachments };
    return detail;
  });

  app.patch<G>(`${base}/tasks/:taskId`, { preHandler: viewTasks }, async (req, reply) => {
    const patch = parse(TaskUpdateSchema, req.body, reply);
    if (!patch) return;
    const loaded = await loadTask(req, reply);
    if (!loaded) return;
    const { ctx, task } = loaded;
    const isManager = can(ctx.role, 'tasks:assign');
    const keys = Object.keys(patch) as Array<keyof typeof patch>;

    if (!isManager) {
      const onlyAssigneeFields = keys.every((k) => ASSIGNEE_EDITABLE_FIELDS.has(k));
      if (!onlyAssigneeFields) return forbidden(reply, 'Only a manager can change task details.');
      if (task.assigneeId !== ctx.userId) return forbidden(reply, 'Only the assignee or a manager can update progress.');
    }

    const merged = { ...task, ...patch };
    if (merged.startAt && merged.dueAt && merged.startAt > merged.dueAt) {
      return reply.code(400).send({ error: 'invalid_request', message: 'The due date must be on or after the start date.' });
    }
    if (keys.some((k) => k === 'assigneeId' || k === 'reviewerId' || k === 'collaboratorIds')) {
      const problem = checkPeople(await store.members(ctx.workspaceId, ctx), merged);
      if (problem) return reply.code(400).send({ error: 'invalid_request', message: problem });
    }

    const updated = await store.updateTask(task, patch, ctx);
    await store.audit({
      workspaceId: ctx.workspaceId, actorId: ctx.userId, action: 'task.updated', entity: 'task', entityId: task.id,
      detail: { fields: keys }, at: new Date().toISOString(),
    });
    return { task: updated };
  });

  app.patch<G>(`${base}/tasks/:taskId/status`, { preHandler: viewTasks }, async (req, reply) => {
    const body = parse(StatusChangeSchema, req.body, reply);
    if (!body) return;
    const loaded = await loadTask(req, reply);
    if (!loaded) return;
    const { ctx, task } = loaded;

    const check = checkTaskTransition(task.status, body.status, {
      role: ctx.role,
      isAssignee: task.assigneeId === ctx.userId,
      isReviewer: task.reviewerId === ctx.userId,
    });
    if (!check.ok) return forbidden(reply, check.reason);

    const updated = await store.changeStatus(task, body.status, body.note || undefined, ctx);
    await store.audit({
      workspaceId: ctx.workspaceId, actorId: ctx.userId, action: 'task.status_changed', entity: 'task', entityId: task.id,
      detail: { from: task.status, to: updated.status }, at: new Date().toISOString(),
    });
    return { task: updated };
  });

  app.post<G>(`${base}/tasks/:taskId/comments`, { preHandler: viewTasks }, async (req, reply) => {
    const body = parse(CommentSchema, req.body, reply);
    if (!body) return;
    const loaded = await loadTask(req, reply);
    if (!loaded) return;
    const comment = await store.addComment(loaded.task, body.body, loaded.ctx);
    return reply.code(201).send({ comment });
  });

  // --- Attachments -----------------------------------------------------------
  app.post<G>(`${base}/tasks/:taskId/links`, { preHandler: viewTasks }, async (req, reply) => {
    const body = parse(LinkAttachmentSchema, req.body, reply);
    if (!body) return;
    const loaded = await loadTask(req, reply);
    if (!loaded) return;
    const attachment = await store.addLink(loaded.task, body, loaded.ctx);
    return reply.code(201).send({ attachment });
  });

  app.post<G>(`${base}/tasks/:taskId/files`, { preHandler: viewTasks }, async (req, reply) => {
    const loaded = await loadTask(req, reply);
    if (!loaded) return;
    const part = await req.file({ limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1 } });
    if (!part) return reply.code(400).send({ error: 'invalid_request', message: 'Choose a file to upload.' });
    if (!ALLOWED_ATTACHMENT_TYPES[part.mimetype]) {
      part.file.resume(); // drain
      return reply.code(415).send({
        error: 'unsupported_type',
        message: 'That file type is not allowed. Use images, videos, PDF, Office files, ZIP or text.',
      });
    }
    const data = await part.toBuffer();
    if (part.file.truncated) {
      return reply.code(413).send({ error: 'too_large', message: 'Files can be up to 25 MB.' });
    }
    // Drop path separators and invisible control characters from the file name.
    const name =
      [...part.filename].map((ch) => (ch === '/' || ch === '\\' || ch.charCodeAt(0) < 32 ? '_' : ch)).join('').slice(0, 200) || 'file';
    const attachment = await store.addFile(loaded.task, { name, mimeType: part.mimetype, data }, loaded.ctx);
    return reply.code(201).send({ attachment });
  });

  const AttachmentParams = z.object({ attachmentId: z.string().min(1).max(64) });

  app.get<G>(`${base}/attachments/:attachmentId/url`, { preHandler: viewTasks }, async (req, reply) => {
    const params = parse(AttachmentParams, req.params, reply);
    if (!params) return;
    const ctx = req.workspace!;
    const att = await store.getAttachment(ctx.workspaceId, params.attachmentId, ctx);
    const task = att && (await store.getTask(ctx.workspaceId, att.taskId, ctx));
    if (!att || !task || !canSeeTask(task, ctx.userId, can(ctx.role, 'tasks:view_all'))) return notFound(reply, 'File');
    if (att.kind === 'link') return { url: att.url };
    return store.fileAccess(att, ctx);
  });

  app.delete<G>(`${base}/attachments/:attachmentId`, { preHandler: viewTasks }, async (req, reply) => {
    const params = parse(AttachmentParams, req.params, reply);
    if (!params) return;
    const ctx = req.workspace!;
    const att = await store.getAttachment(ctx.workspaceId, params.attachmentId, ctx);
    const task = att && (await store.getTask(ctx.workspaceId, att.taskId, ctx));
    if (!att || !task || !canSeeTask(task, ctx.userId, can(ctx.role, 'tasks:view_all'))) return notFound(reply, 'File');
    if (att.uploadedBy !== ctx.userId && !can(ctx.role, 'tasks:assign')) {
      return forbidden(reply, 'Only the person who added this, or a manager, can remove it.');
    }
    await store.deleteAttachment(att, ctx);
    await store.audit({
      workspaceId: ctx.workspaceId, actorId: ctx.userId, action: 'attachment.deleted', entity: 'task_attachment',
      entityId: att.id, detail: { taskId: att.taskId, name: att.name }, at: new Date().toISOString(),
    });
    return reply.code(204).send();
  });

  // --- Workload --------------------------------------------------------------
  const WorkloadQuery = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) });

  app.get<G>(`${base}/workload`, { preHandler: [requireUser, requireWorkspace('tasks:view_all')] }, async (req, reply) => {
    const query = parse(WorkloadQuery, req.query, reply);
    if (!query) return;
    const ctx = req.workspace!;
    const [tasks, members] = await Promise.all([store.listTasks(ctx.workspaceId, ctx), store.members(ctx.workspaceId, ctx)]);
    const workers = members.filter((m) => m.role !== 'viewer');
    const since = Date.now() - query.days * 86_400_000;
    return {
      days: query.days,
      rows: computeWorkload(tasks, workers.map((m) => m.userId), { since }),
      unassigned: tasks.filter((t) => !t.assigneeId && t.status !== 'completed').length,
    };
  });
}

/**
 * In-memory store used when DEMO_MODE=true. Sample data only - it resets
 * whenever the API restarts. It reproduces the database's workflow rules
 * (history, notifications, counters) so demo mode behaves like production.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  DEMO_MEMBERSHIPS,
  DEMO_USERS,
  DEMO_WORKSPACES,
  demoUser,
  type AppNotification,
  type Member,
  type NotificationKind,
  type Task,
  type TaskActivity,
  type TaskAttachment,
  type TaskStatus,
} from '@mos/shared';
import type { AuditEntry, DataStore, Membership } from './types.ts';
import { createDemoContent } from './demo-content.ts';
import { createDemoTargets } from './demo-targets.ts';
import { createDemoAi } from './demo-ai.ts';

interface StoredFile {
  data: Buffer;
  mimeType: string;
  name: string;
}

export interface DemoStore extends DataStore {
  auditLog: AuditEntry[];
  /** Demo-only: AI generation log, for tests. */
  aiGenerations: import('@mos/shared').AiGeneration[];
  /** Demo-only: resolve a short-lived download token. */
  readFileByToken(token: string): StoredFile | null;
}

const MANAGER_ROLES = new Set(['super_admin', 'marketing_manager']);

/**
 * A calendar date relative to today, at a fixed local hour. Use ONLY for
 * plans and deadlines (start/due dates), which may lie in the future.
 */
function onDay(days: number, hour = 10): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}

/**
 * A moment that has already happened. Use for every recorded event
 * (created, submitted, completed, history, notifications, uploads) so the
 * sample data is never dated in the future - whatever the time of day.
 */
function ago(hours: number): string {
  return new Date(Date.now() - Math.max(hours, 0) * 3_600_000).toISOString();
}

function baseTask(partial: Partial<Task> & Pick<Task, 'id' | 'workspaceId' | 'title'>): Task {
  return {
    contentId: null,
    brief: '',
    acceptanceCriteria: '',
    platform: 'internal',
    deliverable: null,
    assigneeId: null,
    reviewerId: null,
    collaboratorIds: [],
    status: 'assigned',
    priority: 'medium',
    progress: null,
    startAt: null,
    dueAt: null,
    plannedEffortHours: null,
    revisionCount: 0,
    submittedAt: null,
    completedAt: null,
    createdBy: 'u-manager',
    createdAt: ago(7 * 24),
    updatedAt: ago(24),
    commentCount: 0,
    attachmentCount: 0,
    ...partial,
  };
}

function seedTasks(): Task[] {
  return [
    baseTask({
      id: 't1', deliverable: 'video_edit', workspaceId: 'ws-simplex', title: 'Reel: steel vs aluminium window strength test',
      brief: 'Side-by-side test showing how our steel frames hold up. 20-30 seconds, vertical.',
      acceptanceCriteria: '- 9:16, under 30s\n- Logo end card\n- Captions burned in',
      platform: 'instagram', assigneeId: 'u-editor', reviewerId: 'u-manager', collaboratorIds: ['u-creator'],
      status: 'in_progress', priority: 'high', progress: 60, startAt: onDay(-3), dueAt: onDay(1), plannedEffortHours: 6,
    }),
    baseTask({
      id: 't2', deliverable: 'design', workspaceId: 'ws-simplex', contentId: 'c3', title: 'Carousel design: 5 window styles for Kerala homes',
      brief: 'Five slides, one window style each, with a short benefit line.',
      acceptanceCriteria: '- 1080x1350\n- Brand colours only',
      platform: 'instagram', assigneeId: 'u-designer', reviewerId: 'u-manager',
      status: 'submitted', priority: 'medium', progress: 100, dueAt: onDay(0, 18), submittedAt: ago(3), plannedEffortHours: 4,
    }),
    baseTask({
      id: 't3', deliverable: 'script', workspaceId: 'ws-simplex', contentId: 'c5', title: 'Caption + script: customer site visit story',
      brief: 'Script for a 45s reel following a customer through their finished home.',
      platform: 'instagram', assigneeId: 'u-creator', reviewerId: 'u-manager',
      status: 'needs_revision', priority: 'medium', progress: 80, dueAt: onDay(-1), submittedAt: ago(50), revisionCount: 1, plannedEffortHours: 2,
    }),
    baseTask({
      id: 't4', deliverable: 'video_edit', workspaceId: 'ws-simplex', contentId: 'c4', title: 'YouTube Short: installation time-lapse',
      platform: 'youtube', assigneeId: 'u-editor', reviewerId: 'u-manager',
      status: 'assigned', priority: 'low', dueAt: onDay(4), plannedEffortHours: 3,
    }),
    baseTask({
      id: 't5', workspaceId: 'ws-simplex', title: 'Reply to pending price enquiries',
      brief: 'Use approved templates. Do not quote prices in public replies.',
      platform: 'internal', assigneeId: 'u-exec', reviewerId: 'u-manager',
      status: 'in_progress', priority: 'urgent', progress: 30, dueAt: onDay(-2),
    }),
    baseTask({
      id: 't6', workspaceId: 'ws-simplex', contentId: 'c2', title: 'Facebook post: monsoon-proof windows',
      platform: 'facebook', assigneeId: 'u-creator', reviewerId: 'u-manager',
      status: 'approved', priority: 'medium', progress: 100, dueAt: onDay(2), submittedAt: ago(26),
    }),
    baseTask({
      id: 't7', deliverable: 'design', workspaceId: 'ws-simplex', title: 'Thumbnail set for project walkthrough',
      brief: 'Blocked until the walkthrough video is final.',
      platform: 'youtube', assigneeId: 'u-designer', reviewerId: 'u-manager',
      status: 'blocked', priority: 'high', dueAt: onDay(-3),
    }),
    baseTask({
      id: 't8', workspaceId: 'ws-simplex', title: 'Weekly comment report',
      platform: 'internal', assigneeId: 'u-exec', reviewerId: 'u-manager',
      status: 'completed', priority: 'low', progress: 100, dueAt: onDay(-4), submittedAt: ago(5 * 24), completedAt: ago(90),
    }),
    baseTask({
      id: 't9', deliverable: 'design', workspaceId: 'ws-fable', title: 'Blinds colour guide carousel', createdBy: 'u-admin',
      platform: 'instagram', assigneeId: 'u-admin', status: 'in_progress', priority: 'medium', progress: 20, dueAt: onDay(3),
    }),
  ];
}

export function createDemoStore(): DemoStore {
  const tasks = seedTasks();
  // `seq` records insertion order. It breaks ties between events stamped in
  // the same millisecond, so "newest first" really is newest first.
  let seq = 0;
  const activity: Array<TaskActivity & { seq: number }> = [];
  const attachments: Array<TaskAttachment & { workspaceId: string; file?: StoredFile }> = [];
  const notifications: Array<AppNotification & { seq: number }> = [];
  const auditLog: AuditEntry[] = [];
  // Download links for files held in memory: single-use for downloads,
  // reusable for a few minutes for image previews.
  const downloadTokens = new Map<string, { file: StoredFile; expires: number; singleUse: boolean }>();
  const issueFileToken = (file: StoredFile, opts: { singleUse: boolean; ttlMs: number }) => {
    const token = randomBytes(24).toString('base64url');
    downloadTokens.set(token, { file, expires: Date.now() + opts.ttlMs, singleUse: opts.singleUse });
    return token;
  };
  const knownUsers = new Set(DEMO_USERS.map((u) => u.id));

  const name = (id: string | null) => (id && demoUser(id)?.name) || 'Someone';
  const memberOf = (ws: string, userId: string) => DEMO_MEMBERSHIPS.some((m) => m.workspaceId === ws && m.userId === userId);

  function log(task: Task, entry: Partial<TaskActivity> & Pick<TaskActivity, 'event'>, actorId: string | null) {
    const row: TaskActivity = {
      id: randomUUID(),
      taskId: task.id,
      actorId,
      comment: null,
      fromStatus: null,
      toStatus: null,
      detail: {},
      createdAt: new Date().toISOString(),
      ...entry,
    };
    activity.push({ ...row, seq: ++seq });
    return row;
  }

  function notify(ws: string, userId: string | null, kind: NotificationKind, task: Task, actorId: string, message: string) {
    if (!userId || userId === actorId || !memberOf(ws, userId)) return;
    notifications.push({
      id: randomUUID(), workspaceId: ws, userId, kind, taskId: task.id, contentId: null, actorId, message,
      readAt: null, createdAt: new Date().toISOString(), seq: ++seq,
    });
  }

  // Seed some history so the demo has something to show.
  const t2 = tasks.find((t) => t.id === 't2')!;
  const t3 = tasks.find((t) => t.id === 't3')!;
  log(t2, { event: 'created', createdAt: ago(6 * 24) }, 'u-manager');
  log(t2, { event: 'status_changed', fromStatus: 'assigned', toStatus: 'in_progress', createdAt: ago(72) }, 'u-designer');
  log(t2, { event: 'status_changed', fromStatus: 'in_progress', toStatus: 'submitted', createdAt: ago(3) }, 'u-designer');
  log(t3, { event: 'status_changed', fromStatus: 'submitted', toStatus: 'needs_revision', comment: 'Open with the customer quote, not the product shot.', createdAt: ago(20) }, 'u-manager');
  log(t3, { event: 'comment', comment: 'Got it - reworking the first 5 seconds today.', createdAt: ago(19) }, 'u-creator');
  t3.commentCount = 1;
  attachments.push({
    id: randomUUID(), workspaceId: 'ws-simplex', taskId: 't2', kind: 'link', name: 'Canva draft (sample link)',
    url: 'https://www.canva.com/', mimeType: null, sizeBytes: null, uploadedBy: 'u-designer', createdAt: ago(3),
  });
  t2.attachmentCount = 1;
  notifications.push({
    id: randomUUID(), workspaceId: 'ws-simplex', userId: 'u-manager', kind: 'task_submitted', taskId: 't2', contentId: null, actorId: 'u-designer',
    message: 'Fathima Rasheed submitted "Carousel design: 5 window styles for Kerala homes" for review', readAt: null, createdAt: ago(3),
    seq: ++seq,
  });
  notifications.push({
    id: randomUUID(), workspaceId: 'ws-simplex', userId: 'u-creator', kind: 'revision_requested', taskId: 't3', contentId: null, actorId: 'u-manager',
    message: 'Meera Nair requested changes on "Caption + script: customer site visit story": Open with the customer quote, not the product shot.',
    readAt: null, createdAt: ago(20),
    seq: ++seq,
  });

  const touch = (t: Task) => {
    t.updatedAt = new Date().toISOString();
  };

  const content = createDemoContent({
    name,
    nextSeq: () => ++seq,
    pushNotification: (n) => {
      if (!memberOf(n.workspaceId, n.userId)) return;
      notifications.push({ id: randomUUID(), taskId: null, readAt: null, createdAt: new Date().toISOString(), seq: ++seq, ...n });
    },
    issueFileToken,
    tasks: () => tasks,
  });
  const { onTaskLinked, aiInternals, ...contentStore } = content;
  const targetStore = createDemoTargets({
    tasks: () => tasks,
    activity: () => activity,
    content: (ws) => contentStore.listContent(ws, { userId: 'u-admin', role: 'super_admin' }),
  });

  const { generations: aiGenerations, ...aiStore } = createDemoAi({ audit: (e) => auditLog.push(e), content: aiInternals });

  return {
    auditLog,
    aiGenerations,
    ...contentStore,
    ...targetStore,
    ...aiStore,

    async authenticate({ demoUser: id }) {
      return id && knownUsers.has(id) ? { userId: id } : null;
    },

    async memberships(userId): Promise<Membership[]> {
      return DEMO_MEMBERSHIPS.filter((m) => m.userId === userId).flatMap((m) => {
        const ws = DEMO_WORKSPACES.find((w) => w.id === m.workspaceId);
        return ws ? [{ workspaceId: ws.id, workspaceName: ws.name, timezone: ws.timezone, role: m.role }] : [];
      });
    },

    async members(workspaceId): Promise<Member[]> {
      return DEMO_MEMBERSHIPS.filter((m) => m.workspaceId === workspaceId).flatMap((m) => {
        const u = demoUser(m.userId);
        return u ? [{ userId: u.id, name: u.name, email: u.email, initials: u.initials, role: m.role }] : [];
      });
    },

    async listTasks(workspaceId) {
      return tasks.filter((t) => t.workspaceId === workspaceId).map((t) => structuredClone(t));
    },

    async getTask(workspaceId, taskId) {
      const t = tasks.find((x) => x.id === taskId && x.workspaceId === workspaceId);
      return t ? structuredClone(t) : null;
    },

    async createTask(workspaceId, input, actor) {
      const now = new Date().toISOString();
      const task = baseTask({
        ...input,
        id: `t-${randomUUID().slice(0, 8)}`,
        workspaceId,
        createdBy: actor.userId,
        createdAt: now,
        updatedAt: now,
        status: 'assigned',
      });
      tasks.push(task);
      log(task, { event: 'created' }, actor.userId);
      onTaskLinked(task, actor.userId);
      notify(workspaceId, task.assigneeId, 'task_assigned', task, actor.userId, `${name(actor.userId)} assigned you "${task.title}"`);
      return structuredClone(task);
    },

    async updateTask(current, patch, actor) {
      const t = tasks.find((x) => x.id === current.id)!;
      const changed: string[] = [];
      const labels: Record<string, string> = {
        title: 'title', brief: 'brief', acceptanceCriteria: 'acceptance criteria', platform: 'platform', deliverable: 'deliverable type',
        priority: 'priority', startAt: 'start date', dueAt: 'due date', reviewerId: 'reviewer',
        collaboratorIds: 'collaborators', plannedEffortHours: 'planned effort', progress: 'progress',
      };
      const previousAssignee = t.assigneeId;
      for (const [key, value] of Object.entries(patch) as Array<[keyof Task, unknown]>) {
        if (JSON.stringify(t[key]) === JSON.stringify(value)) continue;
        (t as unknown as Record<string, unknown>)[key] = value;
        if (labels[key]) changed.push(labels[key]);
      }
      if (t.assigneeId !== previousAssignee) {
        log(t, { event: 'assigned', detail: { from: previousAssignee, to: t.assigneeId } }, actor.userId);
        notify(t.workspaceId, t.assigneeId, 'task_assigned', t, actor.userId, `${name(actor.userId)} assigned you "${t.title}"`);
      }
      if (changed.length) log(t, { event: 'updated', detail: { fields: changed } }, actor.userId);
      touch(t);
      return structuredClone(t);
    },

    async changeStatus(current, status: TaskStatus, note, actor) {
      const t = tasks.find((x) => x.id === current.id)!;
      const from = t.status;
      t.status = status;
      if (status === 'needs_revision') t.revisionCount += 1;
      if (status === 'submitted' && !t.submittedAt) t.submittedAt = new Date().toISOString();
      if (status === 'completed') {
        t.completedAt = new Date().toISOString();
        t.progress = 100;
      }
      log(t, { event: 'status_changed', fromStatus: from, toStatus: status, comment: note ?? null }, actor.userId);
      const who = name(actor.userId);
      if (status === 'submitted') {
        const reviewers = t.reviewerId
          ? [t.reviewerId]
          : DEMO_MEMBERSHIPS.filter((m) => m.workspaceId === t.workspaceId && MANAGER_ROLES.has(m.role)).map((m) => m.userId);
        for (const r of reviewers) notify(t.workspaceId, r, 'task_submitted', t, actor.userId, `${who} submitted "${t.title}" for review`);
      } else if (status === 'needs_revision') {
        notify(t.workspaceId, t.assigneeId, 'revision_requested', t, actor.userId, `${who} requested changes on "${t.title}": ${(note ?? '').slice(0, 140)}`);
      } else if (status === 'approved') {
        notify(t.workspaceId, t.assigneeId, 'task_approved', t, actor.userId, `${who} approved "${t.title}"`);
      }
      touch(t);
      return structuredClone(t);
    },

    async activity(task) {
      return activity
        .filter((a) => a.taskId === task.id)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.seq - b.seq)
        .map(({ seq: _seq, ...a }) => a);
    },

    async addComment(task, body, actor) {
      const t = tasks.find((x) => x.id === task.id)!;
      const row = log(t, { event: 'comment', comment: body }, actor.userId);
      t.commentCount += 1;
      const people = new Set([t.assigneeId, t.reviewerId, ...t.collaboratorIds]);
      for (const p of people) {
        notify(t.workspaceId, p, 'task_comment', t, actor.userId, `${name(actor.userId)} commented on "${t.title}": ${body.slice(0, 140)}`);
      }
      return row;
    },

    async attachments(task) {
      return attachments
        .filter((a) => a.taskId === task.id)
        .map(({ file: _file, workspaceId: _ws, ...a }) => a);
    },

    async getAttachment(workspaceId, attachmentId) {
      const a = attachments.find((x) => x.id === attachmentId && x.workspaceId === workspaceId);
      if (!a) return null;
      const { file: _file, workspaceId: _ws, ...rest } = a;
      return rest;
    },

    async addLink(task, link, actor) {
      const t = tasks.find((x) => x.id === task.id)!;
      const row = {
        id: randomUUID(), workspaceId: t.workspaceId, taskId: t.id, kind: 'link' as const, name: link.name, url: link.url,
        mimeType: null, sizeBytes: null, uploadedBy: actor.userId, createdAt: new Date().toISOString(),
      };
      attachments.push(row);
      t.attachmentCount += 1;
      log(t, { event: 'file_added', detail: { name: link.name, kind: 'link' } }, actor.userId);
      const { workspaceId: _ws, ...rest } = row;
      return rest;
    },

    async addFile(task, file, actor) {
      const t = tasks.find((x) => x.id === task.id)!;
      const row = {
        id: randomUUID(), workspaceId: t.workspaceId, taskId: t.id, kind: 'file' as const, name: file.name, url: null,
        mimeType: file.mimeType, sizeBytes: file.data.length, uploadedBy: actor.userId, createdAt: new Date().toISOString(),
        file: { data: file.data, mimeType: file.mimeType, name: file.name },
      };
      attachments.push(row);
      t.attachmentCount += 1;
      log(t, { event: 'file_added', detail: { name: file.name, kind: 'file' } }, actor.userId);
      const { file: _f, workspaceId: _ws, ...rest } = row;
      return rest;
    },

    async fileAccess(attachment) {
      const file = attachments.find((a) => a.id === attachment.id)?.file;
      if (!file) throw new Error('Attachment has no file');
      return { url: `/api/files/${issueFileToken(file, { singleUse: true, ttlMs: 60_000 })}` };
    },

    readFileByToken(token) {
      const entry = downloadTokens.get(token);
      if (!entry || entry.expires < Date.now()) return null;
      if (entry.singleUse) downloadTokens.delete(token);
      return entry.file;
    },

    async deleteAttachment(attachment) {
      const i = attachments.findIndex((a) => a.id === attachment.id);
      if (i >= 0) {
        attachments.splice(i, 1);
        const t = tasks.find((x) => x.id === attachment.taskId);
        if (t) t.attachmentCount = Math.max(0, t.attachmentCount - 1);
      }
    },

    async notifications(workspaceId, actor) {
      return notifications
        .filter((n) => n.workspaceId === workspaceId && n.userId === actor.userId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.seq - a.seq)
        .slice(0, 50)
        .map(({ seq: _seq, ...n }) => n);
    },

    async markNotificationsRead(workspaceId, ids, actor) {
      const now = new Date().toISOString();
      for (const n of notifications) {
        if (n.workspaceId !== workspaceId || n.userId !== actor.userId || n.readAt) continue;
        if (ids === 'all' || ids.includes(n.id)) n.readAt = now;
      }
    },

    async audit(entry) {
      auditLog.push(entry);
    },
  };
}

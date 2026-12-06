import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server.ts';
import { loadEnv } from '../src/env.ts';
import { createDemoStore, type DemoStore } from '../src/lib/demo-store.ts';

let app: FastifyInstance;
let store: DemoStore;

beforeEach(async () => {
  store = createDemoStore();
  app = await buildServer(loadEnv({ NODE_ENV: 'test', DEMO_MODE: 'true' }), store);
});

const as = (user: string) => ({ 'x-demo-user': user });
const ws = '/api/workspaces/ws-simplex';

async function call(user: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) {
  const res = await app.inject({ method, url, headers: as(user), payload: payload as never });
  return { status: res.statusCode, body: res.body ? res.json() : null };
}

function multipartBody(filename: string, type: string, content: string | Buffer) {
  const boundary = '----mosboundary';
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`;
  const payload = Buffer.concat([Buffer.from(head), Buffer.from(content), Buffer.from(`\r\n--${boundary}--\r\n`)]);
  return { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

describe('environment', () => {
  it('refuses demo mode in production', () => {
    expect(() => loadEnv({ NODE_ENV: 'production', DEMO_MODE: 'true' })).toThrow(/Demo mode must be off/);
  });

  it('requires Supabase settings when demo mode is off', () => {
    expect(() => loadEnv({ DEMO_MODE: 'false' })).toThrow(/SUPABASE_URL/);
  });
});

describe('access basics', () => {
  it('reports health', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.json()).toEqual({ ok: true, mode: 'demo' });
  });

  it('rejects requests without a session', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/me' });
    expect(res.statusCode).toBe(401);
  });

  it('hides workspaces the user does not belong to', async () => {
    expect((await call('u-designer', 'GET', '/api/workspaces/ws-fable/tasks')).status).toBe(404);
  });

  it('lists workspace members for any member', async () => {
    const { body } = await call('u-designer', 'GET', `${ws}/members`);
    expect(body.members.map((m: { userId: string }) => m.userId)).toContain('u-manager');
  });
});

describe('task visibility', () => {
  it('shows a member only tasks they are part of', async () => {
    const { body } = await call('u-editor', 'GET', `${ws}/tasks`);
    expect(body.tasks.map((t: { id: string }) => t.id).sort()).toEqual(['t1', 't4']);
  });

  it('includes tasks where the member is a collaborator', async () => {
    const { body } = await call('u-creator', 'GET', `${ws}/tasks`);
    expect(body.tasks.map((t: { id: string }) => t.id)).toContain('t1');
  });

  it('shows a manager every task and supports filters', async () => {
    expect((await call('u-manager', 'GET', `${ws}/tasks`)).body.tasks).toHaveLength(8);
    expect((await call('u-manager', 'GET', `${ws}/tasks?status=blocked`)).body.tasks.map((t: { id: string }) => t.id)).toEqual(['t7']);
    expect((await call('u-manager', 'GET', `${ws}/tasks?q=thumbnail`)).body.tasks).toHaveLength(1);
    expect((await call('u-manager', 'GET', `${ws}/tasks?platform=youtube&priority=low`)).body.tasks).toHaveLength(1);
  });

  it('rejects unknown filter values', async () => {
    expect((await call('u-manager', 'GET', `${ws}/tasks?status=done`)).status).toBe(400);
  });

  it('forbids a viewer from listing tasks', async () => {
    expect((await call('u-viewer', 'GET', `${ws}/tasks`)).status).toBe(403);
  });

  it("reports another member's task as not found", async () => {
    expect((await call('u-designer', 'GET', `${ws}/tasks/t1`)).status).toBe(404);
  });

  it('returns task detail with history and attachments', async () => {
    const { status, body } = await call('u-designer', 'GET', `${ws}/tasks/t2`);
    expect(status).toBe(200);
    expect(body.task.id).toBe('t2');
    expect(body.activity.length).toBeGreaterThan(0);
    expect(body.attachments).toHaveLength(1);
  });
});

describe('creating and editing tasks', () => {
  const draft = { title: 'Story frames for Diwali offer', assigneeId: 'u-designer', reviewerId: 'u-manager', priority: 'high', platform: 'instagram' };

  it('lets a manager create a task and notifies the assignee', async () => {
    const { status, body } = await call('u-manager', 'POST', `${ws}/tasks`, draft);
    expect(status).toBe(201);
    expect(body.task).toMatchObject({ title: draft.title, status: 'assigned', createdBy: 'u-manager' });
    const notes = await call('u-designer', 'GET', `${ws}/notifications`);
    expect(notes.body.notifications[0]).toMatchObject({ kind: 'task_assigned', taskId: body.task.id });
  });

  it('stops non-managers creating tasks', async () => {
    expect((await call('u-designer', 'POST', `${ws}/tasks`, draft)).status).toBe(403);
  });

  it('validates the task', async () => {
    expect((await call('u-manager', 'POST', `${ws}/tasks`, { ...draft, title: '  ' })).status).toBe(400);
    const sameReviewer = await call('u-manager', 'POST', `${ws}/tasks`, { ...draft, reviewerId: 'u-designer' });
    expect(sameReviewer.body.message).toMatch(/reviewer must be someone other/);
    const badDates = await call('u-manager', 'POST', `${ws}/tasks`, {
      ...draft, startAt: '2027-01-10T00:00:00.000Z', dueAt: '2027-01-01T00:00:00.000Z',
    });
    expect(badDates.status).toBe(400);
  });

  it('refuses outsiders and viewers as assignees', async () => {
    const outsider = await call('u-manager', 'POST', `${ws}/tasks`, { ...draft, assigneeId: 'u-nobody' });
    expect(outsider.body.message).toMatch(/member of this workspace/);
    const viewer = await call('u-manager', 'POST', `${ws}/tasks`, { ...draft, assigneeId: 'u-viewer' });
    expect(viewer.body.message).toMatch(/view-only/);
  });

  it('lets a manager edit details and reassign, logging both', async () => {
    const res = await call('u-manager', 'PATCH', `${ws}/tasks/t4`, { assigneeId: 'u-designer', priority: 'urgent' });
    expect(res.body.task).toMatchObject({ assigneeId: 'u-designer', priority: 'urgent' });
    const detail = await call('u-manager', 'GET', `${ws}/tasks/t4`);
    const events = detail.body.activity.map((a: { event: string }) => a.event);
    expect(events).toEqual(expect.arrayContaining(['assigned', 'updated']));
    const notes = await call('u-designer', 'GET', `${ws}/notifications`);
    expect(notes.body.notifications.some((n: { taskId: string }) => n.taskId === 't4')).toBe(true);
  });

  it('lets the assignee update progress but nothing else', async () => {
    expect((await call('u-editor', 'PATCH', `${ws}/tasks/t1`, { progress: 80 })).body.task.progress).toBe(80);
    expect((await call('u-editor', 'PATCH', `${ws}/tasks/t1`, { dueAt: '2030-01-01T00:00:00.000Z' })).status).toBe(403);
  });

  it('stops a collaborator updating progress', async () => {
    expect((await call('u-creator', 'PATCH', `${ws}/tasks/t1`, { progress: 10 })).status).toBe(403);
  });
});

describe('workflow', () => {
  it('lets the assignee submit, notifies the reviewer and audits it', async () => {
    const res = await call('u-editor', 'PATCH', `${ws}/tasks/t1/status`, { status: 'submitted' });
    expect(res.status).toBe(200);
    expect(res.body.task.submittedAt).toBeTruthy();
    expect(store.auditLog.at(-1)).toMatchObject({ action: 'task.status_changed', actorId: 'u-editor' });
    const notes = await call('u-manager', 'GET', `${ws}/notifications`);
    expect(notes.body.notifications[0]).toMatchObject({ kind: 'task_submitted', taskId: 't1' });
  });

  it('stops an assignee approving their own work', async () => {
    expect((await call('u-designer', 'PATCH', `${ws}/tasks/t2/status`, { status: 'approved' })).status).toBe(403);
  });

  it('requires a note to request revisions and sends it to the assignee', async () => {
    expect((await call('u-manager', 'PATCH', `${ws}/tasks/t2/status`, { status: 'needs_revision' })).status).toBe(400);
    const res = await call('u-manager', 'PATCH', `${ws}/tasks/t2/status`, { status: 'needs_revision', note: 'Swap slide 3 photo' });
    expect(res.body.task).toMatchObject({ status: 'needs_revision', revisionCount: 1 });
    const notes = await call('u-designer', 'GET', `${ws}/notifications`);
    expect(notes.body.notifications[0].message).toContain('Swap slide 3 photo');
  });

  it('runs the full loop: revise, resubmit, approve, complete', async () => {
    await call('u-manager', 'PATCH', `${ws}/tasks/t2/status`, { status: 'needs_revision', note: 'Tighten copy' });
    const firstSubmit = (await call('u-designer', 'GET', `${ws}/tasks/t2`)).body.task.submittedAt;
    for (const status of ['in_progress', 'submitted']) {
      expect((await call('u-designer', 'PATCH', `${ws}/tasks/t2/status`, { status })).status).toBe(200);
    }
    expect((await call('u-manager', 'PATCH', `${ws}/tasks/t2/status`, { status: 'approved' })).status).toBe(200);
    const done = await call('u-manager', 'PATCH', `${ws}/tasks/t2/status`, { status: 'completed' });
    expect(done.body.task).toMatchObject({ status: 'completed', progress: 100, submittedAt: firstSubmit });
    expect(done.body.task.completedAt).toBeTruthy();
  });

  it('rejects an invalid status value and an impossible move', async () => {
    expect((await call('u-editor', 'PATCH', `${ws}/tasks/t1/status`, { status: 'published' })).status).toBe(400);
    expect((await call('u-manager', 'PATCH', `${ws}/tasks/t4/status`, { status: 'completed' })).status).toBe(403);
  });
});

describe('comments', () => {
  it('lets people on the task comment and notifies the others', async () => {
    const res = await call('u-editor', 'POST', `${ws}/tasks/t1/comments`, { body: 'First cut uploaded' });
    expect(res.status).toBe(201);
    for (const user of ['u-manager', 'u-creator']) {
      const notes = await call(user, 'GET', `${ws}/notifications`);
      expect(notes.body.notifications[0]).toMatchObject({ kind: 'task_comment', taskId: 't1' });
    }
    expect((await call('u-editor', 'GET', `${ws}/tasks/t1`)).body.task.commentCount).toBe(1);
  });

  it('rejects empty comments and comments on hidden tasks', async () => {
    expect((await call('u-editor', 'POST', `${ws}/tasks/t1/comments`, { body: ' ' })).status).toBe(400);
    expect((await call('u-designer', 'POST', `${ws}/tasks/t1/comments`, { body: 'hi' })).status).toBe(404);
  });
});

describe('attachments', () => {
  it('adds a link and rejects unsafe links', async () => {
    const ok = await call('u-editor', 'POST', `${ws}/tasks/t1/links`, { name: 'Drive folder', url: 'https://drive.google.com/x' });
    expect(ok.status).toBe(201);
    const bad = await call('u-editor', 'POST', `${ws}/tasks/t1/links`, { name: 'x', url: 'javascript:alert(1)' });
    expect(bad.status).toBe(400);
  });

  it('uploads a file and downloads it once through a short-lived link', async () => {
    const { payload, headers } = multipartBody('proof.png', 'image/png', 'PNGDATA');
    const up = await app.inject({ method: 'POST', url: `${ws}/tasks/t1/files`, headers: { ...as('u-editor'), ...headers }, payload });
    expect(up.statusCode).toBe(201);
    const att = up.json().attachment;
    expect(att).toMatchObject({ kind: 'file', name: 'proof.png', sizeBytes: 7 });

    const link = await call('u-manager', 'GET', `${ws}/attachments/${att.id}/url`);
    const file = await app.inject({ method: 'GET', url: link.body.url });
    expect(file.statusCode).toBe(200);
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(file.body).toBe('PNGDATA');
    expect((await app.inject({ method: 'GET', url: link.body.url })).statusCode).toBe(404); // single use
  });

  it('refuses unsafe file types', async () => {
    const { payload, headers } = multipartBody('page.html', 'text/html', '<script>alert(1)</script>');
    const res = await app.inject({ method: 'POST', url: `${ws}/tasks/t1/files`, headers: { ...as('u-editor'), ...headers }, payload });
    expect(res.statusCode).toBe(415);
  });

  it('refuses files over 25 MB', async () => {
    const { payload, headers } = multipartBody('big.mp4', 'video/mp4', Buffer.alloc(25 * 1024 * 1024 + 10));
    const res = await app.inject({ method: 'POST', url: `${ws}/tasks/t1/files`, headers: { ...as('u-editor'), ...headers }, payload });
    expect(res.statusCode).toBe(413);
  });

  it("hides another task's files and lets only the uploader or a manager remove them", async () => {
    const att = (await call('u-designer', 'GET', `${ws}/tasks/t2`)).body.attachments[0];
    expect((await call('u-editor', 'GET', `${ws}/attachments/${att.id}/url`)).status).toBe(404);
    const added = await call('u-editor', 'POST', `${ws}/tasks/t1/links`, { name: 'x', url: 'https://x.com' });
    expect((await call('u-creator', 'DELETE', `${ws}/attachments/${added.body.attachment.id}`)).status).toBe(403);
    expect((await call('u-manager', 'DELETE', `${ws}/attachments/${added.body.attachment.id}`)).status).toBe(204);
  });
});

describe('notifications and workload', () => {
  it('marks notifications read', async () => {
    expect((await call('u-manager', 'GET', `${ws}/notifications`)).body.unread).toBeGreaterThan(0);
    expect((await call('u-manager', 'POST', `${ws}/notifications/read`, {})).status).toBe(204);
    expect((await call('u-manager', 'GET', `${ws}/notifications`)).body.unread).toBe(0);
  });

  it('never returns other people’s notifications', async () => {
    const { body } = await call('u-designer', 'GET', `${ws}/notifications`);
    expect(body.notifications.every((n: { userId: string }) => n.userId === 'u-designer')).toBe(true);
  });

  it('gives managers a workload view without viewers in it', async () => {
    const { status, body } = await call('u-manager', 'GET', `${ws}/workload?days=30`);
    expect(status).toBe(200);
    const ids = body.rows.map((r: { userId: string }) => r.userId);
    expect(ids).toContain('u-editor');
    expect(ids).not.toContain('u-viewer');
    const exec = body.rows.find((r: { userId: string }) => r.userId === 'u-exec');
    expect(exec).toMatchObject({ completed: 1, overdue: 1 });
  });

  it('keeps the workload view from team members', async () => {
    expect((await call('u-designer', 'GET', `${ws}/workload`)).status).toBe(403);
  });
});

describe('time-of-day independence (regression: tests failed when run before 9 AM IST)', () => {
  const originalTz = process.env.TZ;
  afterEach(() => {
    vi.useRealTimers();
    process.env.TZ = originalTz;
  });

  /** Rebuild the server as if the clock read `iso` in India. */
  async function atClock(iso: string) {
    process.env.TZ = 'Asia/Kolkata';
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(iso) });
    store = createDemoStore();
    app = await buildServer(loadEnv({ NODE_ENV: 'test', DEMO_MODE: 'true' }), store);
    return new Date(iso).getTime();
  }

  // Just after midnight (when the failure was reported), just before the old
  // 9 AM seed time, and late evening.
  for (const iso of ['2026-12-07T00:14:00+05:30', '2026-12-07T08:59:00+05:30', '2026-12-07T23:59:00+05:30']) {
    it(`never dates sample events in the future at ${iso}`, async () => {
      const now = await atClock(iso);
      const notPast = (label: string, value: string | null) => {
        if (value) expect(new Date(value).getTime(), label).toBeLessThanOrEqual(now);
      };
      const tasks = (await call('u-manager', 'GET', `${ws}/tasks`)).body.tasks;
      for (const t of tasks) {
        notPast(`${t.id}.createdAt`, t.createdAt);
        notPast(`${t.id}.updatedAt`, t.updatedAt);
        notPast(`${t.id}.submittedAt`, t.submittedAt);
        notPast(`${t.id}.completedAt`, t.completedAt);
        const detail = (await call('u-manager', 'GET', `${ws}/tasks/${t.id}`)).body;
        for (const a of detail.activity) notPast(`${t.id} history`, a.createdAt);
        for (const f of detail.attachments) notPast(`${t.id} attachment`, f.createdAt);
      }
      for (const user of ['u-manager', 'u-creator', 'u-designer', 'u-editor', 'u-exec']) {
        for (const n of (await call(user, 'GET', `${ws}/notifications`)).body.notifications) {
          notPast(`${user} notification`, n.createdAt);
        }
      }
    });

    it(`puts a brand-new notification first at ${iso}`, async () => {
      await atClock(iso);
      vi.advanceTimersByTime(1000);
      await call('u-editor', 'PATCH', `${ws}/tasks/t1/status`, { status: 'submitted' });
      const notes = await call('u-manager', 'GET', `${ws}/notifications`);
      expect(notes.body.notifications[0]).toMatchObject({ kind: 'task_submitted', taskId: 't1' });
    });
  }

  it('keeps the true order of events recorded in the same millisecond', async () => {
    await atClock('2026-12-07T00:14:00+05:30'); // the clock does not move from here
    await call('u-editor', 'POST', `${ws}/tasks/t1/comments`, { body: 'Uploading the cut now' });
    await call('u-editor', 'PATCH', `${ws}/tasks/t1/status`, { status: 'submitted' });

    const notes = (await call('u-manager', 'GET', `${ws}/notifications`)).body.notifications;
    expect(notes.slice(0, 2).map((n: { kind: string }) => n.kind)).toEqual(['task_submitted', 'task_comment']);

    const history = (await call('u-editor', 'GET', `${ws}/tasks/t1`)).body.activity;
    expect(history.slice(-2).map((a: { event: string }) => a.event)).toEqual(['comment', 'status_changed']);
  });
});

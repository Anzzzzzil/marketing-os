import { beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server.ts';
import { loadEnv } from '../src/env.ts';
import { createDemoStore, type DemoStore } from '../src/lib/demo-store.ts';
import { samplePng } from '../src/lib/demo-content.ts';

let app: FastifyInstance;
let store: DemoStore;

beforeEach(async () => {
  store = createDemoStore();
  app = await buildServer(loadEnv({ NODE_ENV: 'test', DEMO_MODE: 'true' }), store);
});

const ws = '/api/workspaces/ws-simplex';
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();

async function call(user: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown) {
  const res = await app.inject({ method, url, headers: { 'x-demo-user': user }, payload: payload as never });
  return { status: res.statusCode, body: res.body ? res.json() : null };
}

function upload(user: string, file: { name: string; type: string; data: Buffer | string }, fields: Record<string, string> = {}) {
  const b = '----mosmedia';
  const parts = Object.entries(fields).map(([k, v]) => `--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`);
  const head = `--${b}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`;
  const payload = Buffer.concat([Buffer.from(parts.join('') + head), Buffer.from(file.data), Buffer.from(`\r\n--${b}--\r\n`)]);
  return app.inject({
    method: 'POST',
    url: `${ws}/media`,
    headers: { 'x-demo-user': user, 'content-type': `multipart/form-data; boundary=${b}` },
    payload,
  });
}

const ids = (list: Array<{ id: string }>) => list.map((x) => x.id).sort();

describe('campaigns', () => {
  it('lists campaigns for any member, including viewers', async () => {
    const { status, body } = await call('u-viewer', 'GET', `${ws}/campaigns`);
    expect(status).toBe(200);
    expect(body.campaigns.map((c: { id: string }) => c.id)).toEqual(expect.arrayContaining(['cmp-monsoon', 'cmp-diwali']));
  });

  it('lets managers create, edit and delete campaigns', async () => {
    const created = await call('u-manager', 'POST', `${ws}/campaigns`, { name: 'Onam 2027', startDate: '2027-08-01', endDate: '2027-09-10', budget: 75000 });
    expect(created.status).toBe(201);
    expect(created.body.campaign).toMatchObject({ name: 'Onam 2027', status: 'planned', budget: 75000 });
    const edited = await call('u-manager', 'PATCH', `${ws}/campaigns/${created.body.campaign.id}`, { status: 'active' });
    expect(edited.body.campaign.status).toBe('active');
    expect((await call('u-manager', 'DELETE', `${ws}/campaigns/${created.body.campaign.id}`)).status).toBe(204);
  });

  it('keeps campaigns away from non-managers and checks dates', async () => {
    expect((await call('u-creator', 'POST', `${ws}/campaigns`, { name: 'x' })).status).toBe(403);
    expect((await call('u-manager', 'POST', `${ws}/campaigns`, { name: 'x', startDate: '2027-02-01', endDate: '2027-01-01' })).status).toBe(400);
    expect((await call('u-manager', 'PATCH', `${ws}/campaigns/cmp-monsoon`, { endDate: '2000-01-01' })).status).toBe(400);
  });

  it('unlinks content when its campaign is deleted', async () => {
    await call('u-admin', 'DELETE', `${ws}/campaigns/cmp-monsoon`);
    expect((await call('u-manager', 'GET', `${ws}/content/c1`)).body.content.campaignId).toBeNull();
  });
});

describe('content list and filters', () => {
  it('shows the calendar to every member, read-only for viewers', async () => {
    expect((await call('u-viewer', 'GET', `${ws}/content`)).status).toBe(200);
    expect((await call('u-designer', 'GET', `${ws}/content`)).body.content.length).toBe(8);
    expect((await call('u-designer', 'GET', '/api/workspaces/ws-fable/content')).status).toBe(404);
  });

  it('filters by status, platform, campaign, owner, search and date range', async () => {
    const get = async (q: string) => ids((await call('u-manager', 'GET', `${ws}/content?${q}`)).body.content);
    expect(await get('status=scheduled')).toEqual(['c1']);
    expect(await get('platform=youtube')).toEqual(['c1', 'c4']);
    expect(await get('campaignId=cmp-monsoon')).toEqual(['c1', 'c2']);
    expect(await get('ownerId=u-manager')).toEqual(['c4']);
    expect(await get('q=carousel')).toEqual([]);
    expect(await get('q=window%20styles')).toEqual(['c3']);
    expect(await get('unscheduled=true')).toEqual(['c6']);
    expect(await get(`from=${encodeURIComponent(inDays(0))}&to=${encodeURIComponent(inDays(4))}`)).toEqual(['c1', 'c2', 'c3']);
  });

  it('rejects unknown filter values', async () => {
    expect((await call('u-manager', 'GET', `${ws}/content?status=live`)).status).toBe(400);
    expect((await call('u-manager', 'GET', `${ws}/content?platform=tiktok`)).status).toBe(400);
  });
});

describe('creating and editing content', () => {
  it('lets a creator create a draft they own', async () => {
    const res = await call('u-creator', 'POST', `${ws}/content`, { title: 'Onam greeting', campaignId: 'cmp-diwali', reviewerId: 'u-manager' });
    expect(res.status).toBe(201);
    expect(res.body.content).toMatchObject({ status: 'draft', ownerId: 'u-creator', createdBy: 'u-creator', variants: [] });
    const detail = await call('u-creator', 'GET', `${ws}/content/${res.body.content.id}`);
    expect(detail.body.activity[0].event).toBe('created');
  });

  it('keeps content creation to creators and managers', async () => {
    expect((await call('u-designer', 'POST', `${ws}/content`, { title: 'x' })).status).toBe(403);
    expect((await call('u-exec', 'POST', `${ws}/content`, { title: 'x' })).status).toBe(403);
  });

  it('validates owners, reviewers and campaigns', async () => {
    expect((await call('u-creator', 'POST', `${ws}/content`, { title: 'x', ownerId: 'u-manager' })).status).toBe(403);
    expect((await call('u-manager', 'POST', `${ws}/content`, { title: 'x', ownerId: 'u-designer' })).body.message).toMatch(/can't own content/);
    expect((await call('u-creator', 'POST', `${ws}/content`, { title: 'x', reviewerId: 'u-viewer' })).body.message).toMatch(/view-only/);
    expect((await call('u-creator', 'POST', `${ws}/content`, { title: 'x', reviewerId: 'u-creator' })).status).toBe(400);
    expect((await call('u-creator', 'POST', `${ws}/content`, { title: 'x', campaignId: 'cmp-fable-launch' })).body.message).toMatch(/campaign/);
  });

  it('lets the owner edit until submission and records it', async () => {
    const res = await call('u-creator', 'PATCH', `${ws}/content/c6`, { brief: 'New brief', cta: 'Visit the showroom' });
    expect(res.body.content).toMatchObject({ brief: 'New brief', cta: 'Visit the showroom' });
    const detail = await call('u-creator', 'GET', `${ws}/content/c6`);
    expect(detail.body.activity.at(-1)).toMatchObject({ event: 'updated', detail: { fields: ['brief', 'call to action'] } });
    expect((await call('u-creator', 'PATCH', `${ws}/content/c3`, { title: 'x' })).status).toBe(403); // submitted
  });

  it('stops other members editing and keeps ownership changes for managers', async () => {
    expect((await call('u-designer', 'PATCH', `${ws}/content/c6`, { title: 'x' })).status).toBe(403);
    expect((await call('u-creator', 'PATCH', `${ws}/content/c6`, { ownerId: 'u-manager' })).status).toBe(403);
    expect((await call('u-manager', 'PATCH', `${ws}/content/c2`, { cta: 'Book a visit' })).status).toBe(200); // approved
  });

  it('freezes published content', async () => {
    expect((await call('u-admin', 'PATCH', `${ws}/content/c7`, { title: 'late' })).status).toBe(403);
  });
});

describe('rescheduling (calendar drag and drop)', () => {
  it('lets the owner move a draft and logs it', async () => {
    const to = inDays(9);
    const res = await call('u-creator', 'PATCH', `${ws}/content/c6/schedule`, { publishAt: to });
    expect(res.body.content.publishAt).toBe(to);
    const detail = await call('u-creator', 'GET', `${ws}/content/c6`);
    expect(detail.body.activity.at(-1)).toMatchObject({ event: 'rescheduled', detail: { from: null, to } });
  });

  it('keeps approved and scheduled content for the publishing team', async () => {
    expect((await call('u-creator', 'PATCH', `${ws}/content/c1/schedule`, { publishAt: inDays(3) })).status).toBe(403);
    expect((await call('u-exec', 'PATCH', `${ws}/content/c1/schedule`, { publishAt: inDays(3) })).status).toBe(200);
  });

  it('never moves scheduled content into the past', async () => {
    expect((await call('u-exec', 'PATCH', `${ws}/content/c1/schedule`, { publishAt: inDays(-1) })).status).toBe(400);
  });

  it('cannot reschedule published content or by a viewer', async () => {
    expect((await call('u-admin', 'PATCH', `${ws}/content/c7/schedule`, { publishAt: inDays(5) })).status).toBe(403);
    expect((await call('u-viewer', 'PATCH', `${ws}/content/c6/schedule`, { publishAt: inDays(5) })).status).toBe(403);
  });
});

describe('platform versions', () => {
  const reel = { platform: 'instagram', format: 'reel', caption: 'Teaser', hashtags: ['#Diwali', 'offer'], mediaIds: ['md-reel'] };

  it('adds, edits and removes a version, logging each step', async () => {
    const added = await call('u-creator', 'POST', `${ws}/content/c6/variants`, reel);
    expect(added.status).toBe(201);
    expect(added.body.variant).toMatchObject({ platform: 'instagram', format: 'reel', hashtags: ['Diwali', 'offer'], mediaIds: ['md-reel'] });
    const edited = await call('u-creator', 'PUT', `${ws}/content/c6/variants/${added.body.variant.id}`, { ...reel, caption: 'New caption' });
    expect(edited.body.variant.caption).toBe('New caption');
    expect((await call('u-creator', 'DELETE', `${ws}/content/c6/variants/${added.body.variant.id}`)).status).toBe(204);
    const events = (await call('u-creator', 'GET', `${ws}/content/c6`)).body.activity.map((a: { event: string }) => a.event);
    expect(events).toEqual(expect.arrayContaining(['variant_saved', 'variant_removed']));
  });

  it('rejects a wrong format, a duplicate version and unknown media', async () => {
    expect((await call('u-creator', 'POST', `${ws}/content/c6/variants`, { ...reel, platform: 'youtube' })).status).toBe(400);
    await call('u-creator', 'POST', `${ws}/content/c6/variants`, reel);
    expect((await call('u-creator', 'POST', `${ws}/content/c6/variants`, reel)).status).toBe(409);
    expect((await call('u-creator', 'POST', `${ws}/content/c6/variants`, { ...reel, format: 'post', mediaIds: ['nope'] })).status).toBe(400);
  });

  it('locks versions once submitted (for the owner)', async () => {
    expect((await call('u-creator', 'POST', `${ws}/content/c3/variants`, reel)).status).toBe(403);
  });
});

describe('content workflow', () => {
  it('needs a platform version before submission', async () => {
    const res = await call('u-creator', 'PATCH', `${ws}/content/c6/status`, { status: 'submitted' });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/platform version/);
  });

  it('runs submit -> request changes -> resubmit -> approve with notifications', async () => {
    await call('u-creator', 'POST', `${ws}/content/c6/variants`, { platform: 'facebook', format: 'post', caption: 'Festive offer soon' });
    expect((await call('u-creator', 'PATCH', `${ws}/content/c6/status`, { status: 'submitted' })).status).toBe(200);
    // c6 has no reviewer set, so managers are notified
    const mgr = (await call('u-manager', 'GET', `${ws}/notifications`)).body.notifications[0];
    expect(mgr).toMatchObject({ kind: 'content_submitted', contentId: 'c6', taskId: null });

    expect((await call('u-creator', 'PATCH', `${ws}/content/c6/status`, { status: 'approved' })).status).toBe(403);
    expect((await call('u-manager', 'PATCH', `${ws}/content/c6/status`, { status: 'needs_revision' })).status).toBe(400);
    const back = await call('u-manager', 'PATCH', `${ws}/content/c6/status`, { status: 'needs_revision', note: 'Add the offer dates' });
    expect(back.body.content).toMatchObject({ status: 'needs_revision', revisionCount: 1 });
    expect((await call('u-creator', 'GET', `${ws}/notifications`)).body.notifications[0].message).toContain('Add the offer dates');

    await call('u-creator', 'PATCH', `${ws}/content/c6/status`, { status: 'submitted' });
    expect((await call('u-manager', 'PATCH', `${ws}/content/c6/status`, { status: 'approved' })).status).toBe(200);
    expect((await call('u-creator', 'GET', `${ws}/notifications`)).body.notifications[0]).toMatchObject({ kind: 'content_approved', contentId: 'c6' });
  });

  it('schedules only with a future time and a clean preview, by the publishing team', async () => {
    // c3 (carousel, 5 images) is submitted; approve it, then schedule
    await call('u-manager', 'PATCH', `${ws}/content/c3/status`, { status: 'approved' });
    expect((await call('u-creator', 'PATCH', `${ws}/content/c3/status`, { status: 'scheduled' })).status).toBe(403);
    expect((await call('u-exec', 'PATCH', `${ws}/content/c3/status`, { status: 'scheduled' })).body.content.status).toBe('scheduled');
  });

  it('refuses to schedule while the preview has errors', async () => {
    const created = await call('u-manager', 'POST', `${ws}/content`, { title: 'Reel without video', publishAt: inDays(2) });
    const id = created.body.content.id;
    await call('u-manager', 'POST', `${ws}/content/${id}/variants`, { platform: 'instagram', format: 'reel', caption: 'Hi' });
    await call('u-manager', 'PATCH', `${ws}/content/${id}/status`, { status: 'submitted' });
    await call('u-admin', 'PATCH', `${ws}/content/${id}/status`, { status: 'approved' });
    const res = await call('u-exec', 'PATCH', `${ws}/content/${id}/status`, { status: 'scheduled' });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Fix the errors/);
  });

  it('refuses to schedule without a future publish time', async () => {
    await call('u-exec', 'PATCH', `${ws}/content/c2/schedule`, { publishAt: inDays(-1) });
    const res = await call('u-exec', 'PATCH', `${ws}/content/c2/status`, { status: 'scheduled' });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/past/);
  });

  it('marks scheduled content as published (manual confirmation) and freezes it', async () => {
    const res = await call('u-exec', 'PATCH', `${ws}/content/c1/status`, { status: 'published', publishedUrl: 'https://www.instagram.com/p/sample' });
    expect(res.body.content).toMatchObject({ status: 'published', publishedUrl: 'https://www.instagram.com/p/sample' });
    expect((await call('u-exec', 'PATCH', `${ws}/content/c1/status`, { status: 'scheduled' })).status).toBe(403);
    expect((await call('u-exec', 'PATCH', `${ws}/content/c1/status`, { status: 'published', publishedUrl: 'javascript:alert(1)' })).status).toBe(400);
  });

  it('reopens approved content for revision: managers only, with a note, owner notified, no tasks', async () => {
    const tasksBefore = (await call('u-manager', 'GET', `${ws}/tasks`)).body.tasks.length;
    const ownerNotes = async () => (await call('u-creator', 'GET', `${ws}/notifications`)).body.notifications;
    const notesBefore = (await ownerNotes()).length;
    const auditBefore = store.auditLog.length;

    // Never straight to production, for anyone.
    for (const user of ['u-admin', 'u-manager', 'u-creator']) {
      expect((await call(user, 'PATCH', `${ws}/content/c2/status`, { status: 'in_production' })).status).toBe(403);
    }
    // Managers only; a note is required.
    expect((await call('u-creator', 'PATCH', `${ws}/content/c2/status`, { status: 'needs_revision', note: 'x' })).status).toBe(403);
    expect((await call('u-exec', 'PATCH', `${ws}/content/c2/status`, { status: 'needs_revision', note: 'x' })).status).toBe(403);
    expect((await call('u-manager', 'PATCH', `${ws}/content/c2/status`, { status: 'needs_revision' })).status).toBe(400);
    expect((await call('u-manager', 'GET', `${ws}/content/c2`)).body.content.status).toBe('approved');

    const res = await call('u-manager', 'PATCH', `${ws}/content/c2/status`, { status: 'needs_revision', note: 'Use the new monsoon photo' });
    expect(res.status).toBe(200);
    expect(res.body.content).toMatchObject({ status: 'needs_revision', revisionCount: 1 });

    const detail = (await call('u-manager', 'GET', `${ws}/content/c2`)).body;
    expect(detail.activity.at(-1)).toMatchObject({ event: 'status_changed', fromStatus: 'approved', toStatus: 'needs_revision', comment: 'Use the new monsoon photo' });
    expect(detail.activity.some((a: { toStatus: string | null }) => a.toStatus === 'in_production')).toBe(false);
    expect((await call('u-manager', 'GET', `${ws}/tasks`)).body.tasks.length).toBe(tasksBefore);
    const notes = await ownerNotes();
    expect(notes.length).toBe(notesBefore + 1);
    expect(notes[0]).toMatchObject({ kind: 'content_revision_requested', contentId: 'c2' });
    expect(notes[0].message).toContain('Use the new monsoon photo');
    expect(store.auditLog.slice(auditBefore)).toEqual([
      expect.objectContaining({ action: 'content.status_changed', entityId: 'c2', detail: { from: 'approved', to: 'needs_revision' } }),
    ]);
  });

  it('notifies a different owner exactly once per reopen; nobody else; never the person acting', async () => {
    const all = ['u-admin', 'u-manager', 'u-creator', 'u-designer', 'u-editor', 'u-exec', 'u-viewer'];
    const revisionNotes = async () => {
      const out: Record<string, Array<{ message: string; actorId: string }>> = {};
      for (const u of all) {
        out[u] = (await call(u, 'GET', `${ws}/notifications`)).body.notifications.filter(
          (n: { kind: string; contentId: string }) => n.kind === 'content_revision_requested' && n.contentId === 'c2',
        );
      }
      return out;
    };
    const tasksBefore = (await call('u-manager', 'GET', `${ws}/tasks`)).body.tasks.length;
    const reopen = (note: string) => call('u-manager', 'PATCH', `${ws}/content/c2/status`, { status: 'needs_revision', note });
    const move = (user: string, status: string) => call(user, 'PATCH', `${ws}/content/c2/status`, { status });

    expect((await reopen('First: new photo')).status).toBe(200);
    let notes = await revisionNotes();
    expect(notes['u-creator']).toHaveLength(1);
    expect(notes['u-creator']![0]!.message).toContain('"Monsoon-proof windows"');
    expect(notes['u-creator']![0]!.message).toContain('First: new photo');
    expect(notes['u-creator']![0]!.actorId).toBe('u-manager');
    for (const u of all.filter((x) => x !== 'u-creator')) expect(notes[u]).toEqual([]);

    // Round trip back to Approved, then reopen again: a second, separate notification.
    expect((await move('u-creator', 'submitted')).status).toBe(200);
    expect((await move('u-manager', 'approved')).status).toBe(200);
    expect((await reopen('Second: shorter caption')).status).toBe(200);
    notes = await revisionNotes();
    expect(notes['u-creator']).toHaveLength(2);
    expect(notes['u-creator']![0]!.message).toContain('Second: shorter caption');
    expect(notes['u-creator']![1]!.message).toContain('First: new photo');
    for (const u of all.filter((x) => x !== 'u-creator')) expect(notes[u]).toEqual([]);

    const detail = (await call('u-manager', 'GET', `${ws}/content/c2`)).body;
    expect(detail.content).toMatchObject({ status: 'needs_revision', revisionCount: 2 });
    expect(detail.activity.filter((a: { toStatus: string | null }) => a.toStatus === 'needs_revision').map((a: { comment: string }) => a.comment))
      .toEqual(['First: new photo', 'Second: shorter caption']);
    expect(store.auditLog.filter((a) => a.entityId === 'c2' && (a.detail as { to?: string })?.to === 'needs_revision')).toHaveLength(2);
    expect((await call('u-manager', 'GET', `${ws}/tasks`)).body.tasks.length).toBe(tasksBefore);
  });

  it("doesn't notify the owner about their own reopen, but keeps the note, count and audit", async () => {
    const own = (await call('u-manager', 'POST', `${ws}/content`, { title: 'Manager-owned short' })).body.content;
    await call('u-manager', 'POST', `${ws}/content/${own.id}/variants`, { platform: 'youtube', format: 'short', title: 'Rain test', caption: 'x' });
    for (const status of ['submitted', 'approved']) expect((await call('u-manager', 'PATCH', `${ws}/content/${own.id}/status`, { status })).status).toBe(200);
    const countFor = async (u: string) => (await call(u, 'GET', `${ws}/notifications`)).body.notifications.filter((n: { contentId: string; kind: string }) => n.contentId === own.id && n.kind === 'content_revision_requested').length;
    const auditBefore = store.auditLog.length;
    expect((await call('u-manager', 'PATCH', `${ws}/content/${own.id}/status`, { status: 'needs_revision', note: 'Note to self' })).status).toBe(200);
    for (const u of ['u-admin', 'u-manager', 'u-creator', 'u-exec']) expect(await countFor(u)).toBe(0);
    const detail = (await call('u-manager', 'GET', `${ws}/content/${own.id}`)).body;
    expect(detail.content).toMatchObject({ status: 'needs_revision', revisionCount: 1, ownerId: 'u-manager' });
    expect(detail.activity.at(-1)).toMatchObject({ fromStatus: 'approved', toStatus: 'needs_revision', comment: 'Note to self' });
    expect(store.auditLog.slice(auditBefore)).toEqual([expect.objectContaining({ action: 'content.status_changed', detail: { from: 'approved', to: 'needs_revision' } })]);
  });

  it('keeps AI drafts out of reopened content (Draft-only rule)', async () => {
    await call('u-manager', 'PATCH', `${ws}/content/c2/status`, { status: 'needs_revision', note: 'Rework the caption' });
    const g = (await call('u-creator', 'POST', `${ws}/ai/drafts`, { feature: 'caption', language: 'en', topic: 'Monsoon', variations: 1 })).body.generation;
    const res = await call('u-creator', 'POST', `${ws}/ai/generations/${g.id}/apply`, {
      variationIndex: 0, contentHash: g.review[0].hash, target: 'existing_content', contentId: 'c2',
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('content_not_draft');
  });
});

describe('duplicate and delete', () => {
  it('duplicates content as a fresh draft with its versions', async () => {
    const res = await call('u-creator', 'POST', `${ws}/content/c1/duplicate`);
    expect(res.status).toBe(201);
    expect(res.body.content).toMatchObject({ title: 'Copy of Every home has a story - Reel', status: 'draft', ownerId: 'u-creator', publishAt: null });
    expect(res.body.content.variants).toHaveLength(3);
    const detail = await call('u-creator', 'GET', `${ws}/content/${res.body.content.id}`);
    expect(detail.body.activity[0]).toMatchObject({ event: 'duplicated', detail: { from: 'c1' } });
    expect((await call('u-designer', 'POST', `${ws}/content/c1/duplicate`)).status).toBe(403);
  });

  it('lets the owner delete a draft, and managers delete anything', async () => {
    expect((await call('u-creator', 'DELETE', `${ws}/content/c3`)).status).toBe(403);
    expect((await call('u-creator', 'DELETE', `${ws}/content/c6`)).status).toBe(204);
    expect((await call('u-manager', 'DELETE', `${ws}/content/c3`)).status).toBe(204);
    // its production task stays, unlinked
    expect((await call('u-manager', 'GET', `${ws}/tasks/t2`)).body.task.contentId).toBeNull();
    expect((await call('u-manager', 'GET', `${ws}/content/c3`)).status).toBe(404);
  });
});

describe('content detail', () => {
  it('returns versions, media with previews, history and linked tasks', async () => {
    const { body } = await call('u-manager', 'GET', `${ws}/content/c3`);
    expect(body.variants[0]).toMatchObject({ platform: 'instagram', format: 'carousel' });
    expect(body.media).toHaveLength(5);
    expect(body.media[0].previewUrl).toMatch(/^\/api\/files\//);
    expect(body.tasks.map((t: { id: string }) => t.id)).toEqual(['t2']);
    expect(body.mediaHidden).toBe(false);
  });

  it('only shows linked tasks the person may see', async () => {
    expect((await call('u-designer', 'GET', `${ws}/content/c3`)).body.tasks.map((t: { id: string }) => t.id)).toEqual(['t2']);
    expect((await call('u-editor', 'GET', `${ws}/content/c3`)).body.tasks).toEqual([]);
  });

  it('hides library files from viewers', async () => {
    const { body } = await call('u-viewer', 'GET', `${ws}/content/c3`);
    expect(body).toMatchObject({ mediaHidden: true, media: [], tasks: [] });
  });
});

describe('production tasks from content', () => {
  it('creates a task linked to content and records it on the content', async () => {
    const res = await call('u-manager', 'POST', `${ws}/tasks`, { title: 'Edit Diwali teaser', assigneeId: 'u-editor', contentId: 'c6' });
    expect(res.body.task.contentId).toBe('c6');
    const detail = await call('u-manager', 'GET', `${ws}/content/c6`);
    expect(detail.body.content.taskCount).toBe(1);
    expect(detail.body.activity.at(-1)).toMatchObject({ event: 'task_created', detail: { title: 'Edit Diwali teaser' } });
    expect((await call('u-manager', 'GET', `${ws}/tasks?contentId=c6`)).body.tasks).toHaveLength(1);
  });

  it('refuses a content link from another workspace', async () => {
    expect((await call('u-manager', 'POST', `${ws}/tasks`, { title: 'x', contentId: 'c9' })).status).toBe(400);
  });
});

describe('media library', () => {
  it('lists media for working members, not viewers', async () => {
    const { body } = await call('u-designer', 'GET', `${ws}/media`);
    expect(body.media.length).toBe(9);
    expect((await call('u-viewer', 'GET', `${ws}/media`)).status).toBe(403);
  });

  it('filters by type, tag and search, and reports usage', async () => {
    expect((await call('u-designer', 'GET', `${ws}/media?kind=video`)).body.media).toHaveLength(2);
    expect((await call('u-designer', 'GET', `${ws}/media?tag=carousel`)).body.media).toHaveLength(5);
    const reel = (await call('u-designer', 'GET', `${ws}/media?q=rain`)).body.media[0];
    expect(reel).toMatchObject({ id: 'md-reel', usageCount: 4, previewUrl: null });
  });

  it('uploads an image with its measured size and serves a preview', async () => {
    const png = samplePng(90, 160, [10, 20, 30]);
    const res = await upload('u-designer', { name: 'story.png', type: 'image/png', data: png }, { width: '90', height: '160' });
    expect(res.statusCode).toBe(201);
    const media = res.json().media;
    expect(media).toMatchObject({ kind: 'image', width: 90, height: 160, sizeBytes: png.length, uploadedBy: 'u-designer' });
    const preview = await app.inject({ method: 'GET', url: media.previewUrl });
    expect(preview.statusCode).toBe(200);
    expect(preview.headers['content-type']).toBe('image/png');
    // previews may be reused for a few minutes; downloads are single-use
    expect((await app.inject({ method: 'GET', url: media.previewUrl })).statusCode).toBe(200);
    const dl = await call('u-designer', 'GET', `${ws}/media/${media.id}/url`);
    expect((await app.inject({ method: 'GET', url: dl.body.url })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: dl.body.url })).statusCode).toBe(404);
  });

  it('refuses unsafe types, oversized files and viewers', async () => {
    expect((await upload('u-designer', { name: 'x.svg', type: 'image/svg+xml', data: '<svg/>' })).statusCode).toBe(415);
    expect((await upload('u-designer', { name: 'big.mp4', type: 'video/mp4', data: Buffer.alloc(50 * 1024 * 1024 + 10) })).statusCode).toBe(413);
    expect((await upload('u-viewer', { name: 'x.png', type: 'image/png', data: 'x' })).statusCode).toBe(403);
    expect((await upload('u-designer', { name: 'x.png', type: 'image/png', data: 'x' }, { width: 'huge' })).statusCode).toBe(400);
  });

  it('lets the uploader or a manager edit details', async () => {
    const ok = await call('u-designer', 'PATCH', `${ws}/media/md-slide1`, { rightsNotes: 'Shot by our team, 2026', tags: ['carousel', 'styles'] });
    expect(ok.body.media).toMatchObject({ rightsNotes: 'Shot by our team, 2026', tags: ['carousel', 'styles'] });
    expect((await call('u-editor', 'PATCH', `${ws}/media/md-slide1`, { name: 'x' })).status).toBe(403);
    expect((await call('u-manager', 'PATCH', `${ws}/media/md-slide1`, { altText: 'Casement window' })).status).toBe(200);
  });

  it('blocks deleting media that content still uses', async () => {
    const res = await call('u-designer', 'DELETE', `${ws}/media/md-slide1`);
    expect(res.status).toBe(409);
    expect(res.body.usedBy).toEqual(['5 window styles for Kerala homes']);
  });

  it('deletes unused media and explains sample entries without files', async () => {
    const up = (await upload('u-designer', { name: 'spare.png', type: 'image/png', data: samplePng(10, 10, [1, 2, 3]) })).json().media;
    expect((await call('u-editor', 'DELETE', `${ws}/media/${up.id}`)).status).toBe(403);
    expect((await call('u-designer', 'DELETE', `${ws}/media/${up.id}`)).status).toBe(204);
    const sample = await call('u-editor', 'GET', `${ws}/media/md-reel/url`);
    expect(sample.status).toBe(404);
    expect(sample.body.message).toMatch(/sample entry/);
  });
});

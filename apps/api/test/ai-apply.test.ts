import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server.ts';
import { loadEnv } from '../src/env.ts';
import { createDemoStore, type DemoStore } from '../src/lib/demo-store.ts';
import { InMemoryRateLimiter } from '../src/ai/rate-limiter.ts';
import { draftErrorFrom } from '../src/lib/supabase-ai.ts';
import { AiDraftError } from '../src/lib/types.ts';

const ws = '/api/workspaces/ws-simplex';
let app: FastifyInstance;
let store: DemoStore;

async function start() {
  store = createDemoStore();
  app = await buildServer(loadEnv({ NODE_ENV: 'test', DEMO_MODE: 'true' }), store, { rateLimiter: new InMemoryRateLimiter(1000) });
}
afterEach(async () => app?.close());

type Method = 'GET' | 'POST' | 'PATCH';
async function call(user: string, method: Method, url: string, payload?: unknown) {
  const res = await app.inject({ method, url, headers: { 'x-demo-user': user }, payload: payload as never });
  return { status: res.statusCode, body: res.body ? res.json() : null };
}

interface Review { index: number; hash: string; flags: Array<{ id: string }>; payload: Record<string, unknown>; blocked: boolean }
interface Gen { id: string; review: Review[]; output: { variations: Array<Record<string, unknown>> }; acknowledgements: unknown[] }

const gen = async (user = 'u-creator', body: object = { feature: 'caption', language: 'en', topic: 'Monsoon', variations: 2 }): Promise<Gen> =>
  (await call(user, 'POST', `${ws}/ai/drafts`, body)).body.generation;
const reload = async (g: Gen, user = 'u-creator'): Promise<Gen> => (await call(user, 'GET', `${ws}/ai/generations/${g.id}`)).body.generation;
const ack = (g: Gen, i: number, user = 'u-creator', ids?: string[], hash?: string) =>
  call(user, 'POST', `${ws}/ai/generations/${g.id}/acknowledge`, {
    variationIndex: i, contentHash: hash ?? g.review[i]!.hash, flagIds: ids ?? g.review[i]!.flags.map((f) => f.id),
  });
const apply = (g: Gen, i: number, extra: object = {}, user = 'u-creator') =>
  call(user, 'POST', `${ws}/ai/generations/${g.id}/apply`, { variationIndex: i, contentHash: g.review[i]!.hash, target: 'new_content', ...extra });
const notificationCount = async () => {
  let n = 0;
  for (const userId of ['u-admin', 'u-manager', 'u-creator', 'u-designer', 'u-editor', 'u-exec', 'u-viewer']) {
    n += (await store.notifications('ws-simplex', { userId, role: 'viewer' })).length;
  }
  return n;
};

/** Demo caption variation 1 carries a "free" flag; variation 0 has none. */
describe('acknowledging claim flags', () => {
  it('records an acknowledgement tied to the variation and its current text', async () => {
    await start();
    const g = await gen();
    expect(g.review[1]!.flags.length).toBeGreaterThan(0);
    const res = await ack(g, 1);
    expect(res.status).toBe(200);
    expect(res.body.generation.acknowledgements).toEqual([
      expect.objectContaining({ variationIndex: 1, contentHash: g.review[1]!.hash, acknowledgedBy: 'u-creator' }),
    ]);
    expect(store.auditLog.some((a) => a.action === 'ai_generation.flags_acknowledged')).toBe(true);
  });

  it('refuses old hashes and partial or extra flag lists', async () => {
    await start();
    const g = await gen();
    expect((await ack(g, 1, 'u-creator', undefined, 'f'.repeat(64))).body.error).toBe('stale_content');
    expect((await ack(g, 1, 'u-creator', [])).body.error).toBe('flags_mismatch');
    expect((await ack(g, 1, 'u-creator', [...g.review[1]!.flags.map((f) => f.id), 'price:9'])).body.error).toBe('flags_mismatch');
    expect((await call('u-creator', 'POST', `${ws}/ai/generations/${g.id}/acknowledge`, { variationIndex: 7, contentHash: g.review[1]!.hash, flagIds: [] })).status).toBe(404);
    expect((await ack(g, 1, 'u-exec')).status).toBe(404);
    expect((await ack(g, 1, 'u-designer')).status).toBe(403);
  });

  it('resets every acknowledgement of a draft when its text is edited', async () => {
    await start();
    const g = await gen();
    await ack(g, 0);
    await ack(g, 1);
    expect((await reload(g)).acknowledgements).toHaveLength(2);
    const edited = structuredClone(g.output);
    edited.variations[0]!.body = 'A different body.';
    await call('u-creator', 'PATCH', `${ws}/ai/generations/${g.id}`, { output: edited });
    expect((await reload(g)).acknowledgements).toHaveLength(0);
  });

  it("keeps the parent's acknowledgements when a draft is regenerated; the child starts fresh", async () => {
    await start();
    const parent = await gen();
    await ack(parent, 1);
    const child: Gen = (await call('u-creator', 'POST', `${ws}/ai/generations/${parent.id}/regenerate`, { feedback: 'Warmer' })).body.generation;
    expect((await reload(parent)).acknowledgements).toHaveLength(1);
    expect(child.acknowledgements).toEqual([]);
    expect((await apply(child, 1)).body.error).toBe('acknowledgement_required');
    expect((await apply(parent, 1)).status).toBe(201);
  });
});

describe('Use in Content Studio', () => {
  it('creates a Draft from the stored text only, with the AI marker, and nothing else', async () => {
    await start();
    const g = await gen();
    const before = await notificationCount();
    await ack(g, 1);
    const res = await apply(g, 1, { title: 'Monsoon caption', campaignId: 'cmp-monsoon' });
    expect(res.status).toBe(201);
    const detail = (await call('u-creator', 'GET', `${ws}/content/${res.body.contentId}`)).body;
    expect(detail.content).toMatchObject({
      title: 'Monsoon caption', status: 'draft', ownerId: 'u-creator', reviewerId: null, publishAt: null, dueAt: null,
      campaignId: 'cmp-monsoon', aiGenerationId: g.id,
    });
    const v = detail.variants[0];
    const { kind: _k, brief: _b, ...text } = g.review[1]!.payload;
    expect(v).toMatchObject({ id: res.body.variantId, aiGenerationId: g.id, ...text, mediaIds: [] });
    expect(await notificationCount()).toBe(before);
    expect(res.body.generation).toMatchObject({
      status: 'applied', appliedBy: 'u-creator', appliedVariation: 1, appliedHash: g.review[1]!.hash,
      appliedRefs: { contentId: res.body.contentId, variantId: res.body.variantId },
    });
  });

  it('creates a content item with a brief from an idea', async () => {
    await start();
    const g = await gen('u-creator', { feature: 'ideas', language: 'ml', topic: 'Monsoon', variations: 3 });
    const res = await apply(g, 0);
    expect(res.status).toBe(201);
    expect(res.body.variantId).toBeNull();
    const detail = (await call('u-creator', 'GET', `${ws}/content/${res.body.contentId}`)).body;
    expect(detail.content.brief).toContain('Suggested:');
    expect(detail.content).toMatchObject({ status: 'draft', aiGenerationId: g.id });
    // Brief-only: no platform version and no media are attached automatically.
    expect(detail.variants).toEqual([]);
    expect(detail.media).toEqual([]);
    expect(g.review[0]!.payload).toMatchObject({ kind: 'idea', platform: expect.any(String), format: expect.any(String) });
    const other = await gen('u-creator', { feature: 'ideas', language: 'en', topic: 'x', variations: 3 });
    expect((await apply(other, 0, { target: 'existing_content', contentId: 'c6' })).body.error).toBe('invalid_target');
  });

  it.each([
    ['client-supplied caption', { caption: 'Buy now at ₹1' }],
    ['client-supplied variant', { variant: { platform: 'instagram', format: 'post', caption: 'x' } }],
    ['a published status', { status: 'published' }],
    ['a schedule', { scheduledAt: '2027-01-01T10:00:00Z', publishAt: '2027-01-01T10:00:00Z' }],
    ['an assignee', { assigneeId: 'u-designer', ownerId: 'u-manager' }],
    ['a different platform', { platform: 'youtube', format: 'short' }],
  ])('rejects a tampered payload: %s', async (_label, extra) => {
    await start();
    const g = await gen();
    const res = await apply(g, 0, extra);
    expect(res.status).toBe(400);
    expect((await reload(g)).review).toEqual(g.review);
    expect(store.aiGenerations[0]!.status).toBe('draft');
  });

  it('refuses a made-up or out-of-date hash and a missing variation', async () => {
    await start();
    const g = await gen();
    expect((await apply(g, 0, { contentHash: 'a'.repeat(64) })).body.error).toBe('stale_content');
    expect((await apply(g, 0, { contentHash: g.review[1]!.hash })).body.error).toBe('stale_content');
    expect((await call('u-creator', 'POST', `${ws}/ai/generations/${g.id}/apply`, { variationIndex: 5, contentHash: g.review[0]!.hash, target: 'new_content' })).status).toBe(404);
  });

  it('refuses text changed after the acknowledgement (edit between review and apply)', async () => {
    await start();
    const g = await gen();
    await ack(g, 1);
    const edited = structuredClone(g.output);
    edited.variations[1]!.body = 'Now just ₹999!';
    const after: Gen = (await call('u-creator', 'PATCH', `${ws}/ai/generations/${g.id}`, { output: edited })).body.generation;
    expect((await apply(g, 1)).body.error).toBe('stale_content');
    expect((await apply(after, 1)).body.error).toBe('acknowledgement_required');
    await ack(after, 1);
    const ok = await apply(after, 1);
    expect(ok.status).toBe(201);
    const detail = (await call('u-creator', 'GET', `${ws}/content/${ok.body.contentId}`)).body;
    expect(detail.variants[0].caption).toContain('Now just ₹999!');
  });

  it('applies a generation only once, even with concurrent requests', async () => {
    await start();
    const g = await gen();
    const contentBefore = (await call('u-manager', 'GET', `${ws}/content`)).body.content.length;
    const results = await Promise.all(Array.from({ length: 5 }, () => apply(g, 0)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409).every((r) => r.body.error === 'already_applied')).toBe(true);
    expect((await call('u-manager', 'GET', `${ws}/content`)).body.content.length).toBe(contentBefore + 1);
    expect((await apply(g, 1, {})).body.error).toBe('already_applied');
  });

  it('never applies the old text when an edit and an apply race', async () => {
    await start();
    const g = await gen();
    const edited = structuredClone(g.output);
    edited.variations[0]!.hook = 'Edited hook';
    const [edit, used] = await Promise.all([
      call('u-creator', 'PATCH', `${ws}/ai/generations/${g.id}`, { output: edited }),
      apply(g, 0),
    ]);
    const content = used.status === 201 ? (await call('u-creator', 'GET', `${ws}/content/${used.body.contentId}`)).body : null;
    if (used.status === 201) {
      // Apply won: it wrote the reviewed text, and the edit was refused afterwards.
      expect(content.variants[0].caption).toBe(g.review[0]!.payload.caption);
      expect(edit.status).toBe(409);
    } else {
      expect(used.body.error).toBe('stale_content');
    }
  });

  it('refuses blocked variations', async () => {
    await start();
    const g = await gen('u-creator', { feature: 'youtube_description', language: 'en', topic: 'x' });
    const long = structuredClone(g.output);
    long.variations[0]!.title = 'T'.repeat(120);
    const after: Gen = (await call('u-creator', 'PATCH', `${ws}/ai/generations/${g.id}`, { output: long })).body.generation;
    expect((await apply(after, 0)).body.error).toBe('apply_blocked');
  });
});

describe('who can use a draft, and where', () => {
  it('lets the Social Media Executive generate and copy, but not create content', async () => {
    await start();
    const g = await gen('u-exec');
    const res = await apply(g, 0, {}, 'u-exec');
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/copy AI drafts but not create content/);
  });

  it("lets a manager use a team member's draft after their own acknowledgement", async () => {
    await start();
    const g = await gen();
    await ack(g, 1);
    expect((await apply(g, 1, {}, 'u-manager')).body.error).toBe('acknowledgement_required');
    await ack(g, 1, 'u-manager');
    expect((await apply(g, 1, {}, 'u-manager')).status).toBe(201);
  });

  it("hides other people's drafts from non-managers", async () => {
    await start();
    const g = await gen();
    expect((await apply(g, 0, {}, 'u-exec')).status).toBe(404);
    expect((await apply(g, 0, {}, 'u-designer')).status).toBe(403);
    expect((await call('u-creator', 'POST', `/api/workspaces/ws-fable/ai/generations/${g.id}/apply`, { variationIndex: 0, contentHash: g.review[0]!.hash, target: 'new_content' })).status).toBe(404);
  });

  it('adds to existing content only when it is a Draft the person can edit, in this workspace', async () => {
    await start();
    const g = await gen();
    const to = (contentId: string, extra: object = {}) => apply(g, 0, { target: 'existing_content', contentId, ...extra });
    expect((await to('c5')).body.error).toBe('content_not_draft');
    expect((await to('c7')).body.error).toBe('content_not_draft');
    expect((await to('c3')).body.error).toBe('content_not_draft');
    expect((await to('c9')).status).toBe(404);
    expect((await to('c6', { title: 'x' })).status).toBe(400);
    const ok = await to('c6');
    expect(ok.status).toBe(201);
    const detail = (await call('u-creator', 'GET', `${ws}/content/c6`)).body;
    expect(detail.content).toMatchObject({ status: 'draft', aiGenerationId: null });
    expect(detail.variants.find((v: { id: string }) => v.id === ok.body.variantId)).toMatchObject({ aiGenerationId: g.id, platform: 'instagram', format: 'post' });
  });

  it('needs confirmation to replace an existing platform version', async () => {
    await start();
    const first = await gen();
    await apply(first, 0, { target: 'existing_content', contentId: 'c6' });
    const second = await gen();
    expect((await apply(second, 0, { target: 'existing_content', contentId: 'c6' })).body.error).toBe('variant_exists');
    const res = await apply(second, 0, { target: 'existing_content', contentId: 'c6', replaceExisting: true });
    expect(res.status).toBe(201);
    const v = (await call('u-creator', 'GET', `${ws}/content/c6`)).body.variants.find((x: { id: string }) => x.id === res.body.variantId);
    expect(v.aiGenerationId).toBe(second.id);
  });

  it("refuses someone else's draft content for a non-manager", async () => {
    await start();
    const own = (await call('u-manager', 'POST', `${ws}/content`, { title: "Manager's draft" })).body.content;
    const g = await gen();
    expect((await apply(g, 0, { target: 'existing_content', contentId: own.id })).status).toBe(403);
  });
});

describe('database refusals map to the same responses', () => {
  it('turns coded and constraint errors into draft errors', () => {
    const coded = draftErrorFrom({ message: 'MOS:stale_content:This draft changed', code: 'P0001' });
    expect(coded).toBeInstanceOf(AiDraftError);
    expect(coded).toMatchObject({ code: 'stale_content', status: 409 });
    expect(draftErrorFrom({ message: 'duplicate key value violates unique constraint', code: '23505' })).toMatchObject({ code: 'already_applied' });
    expect(draftErrorFrom({ message: 'no', code: '42501' })).toMatchObject({ statusCode: 403 });
    expect(draftErrorFrom({ message: 'Generation not found', code: 'P0002' })).toMatchObject({ statusCode: 404 });
    expect(draftErrorFrom({ message: 'MOS:unknown_code:x' })).not.toBeInstanceOf(AiDraftError);
  });
});

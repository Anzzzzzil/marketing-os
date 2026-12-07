import { beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { addDays, localDate, periodFor } from '@mos/shared';
import { buildServer } from '../src/server.ts';
import { loadEnv } from '../src/env.ts';
import { createDemoStore, type DemoStore } from '../src/lib/demo-store.ts';

let app: FastifyInstance;
let store: DemoStore;

beforeEach(async () => {
  store = createDemoStore();
  app = await buildServer(loadEnv({ NODE_ENV: 'test', DEMO_MODE: 'true' }), store);
});

const ws = '/api/workspaces/ws-simplex';
const TZ = 'Asia/Kolkata';
const today = () => localDate(Date.now(), TZ);
const month = () => periodFor('month', today());
const week = () => periodFor('week', today());

async function call(user: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) {
  const res = await app.inject({ method, url, headers: { 'x-demo-user': user }, payload: payload as never });
  const json = res.headers['content-type']?.toString().includes('json');
  return { status: res.statusCode, body: res.body && json ? res.json() : null, raw: res };
}

type T = { id: string; scope: string; evaluation: { actual: number | null; origin: string; status: string } };
const ids = (list: Array<{ id: string }>) => list.map((x) => x.id).sort();

const companyTarget = (p: Record<string, unknown> = {}) => ({
  scope: 'company', metricKey: 'reels_published', displayName: 'Reels this month', periodType: 'month',
  startDate: month().start, endDate: month().end, targetValue: 12, ...p,
});

describe('listing targets', () => {
  const SHARED = ['tg1', 'tg2', 'tg3', 'tg4', 'tg5', 'tg6', 'tg7'];

  it('shows managers every target with actual vs target', async () => {
    const { status, body } = await call('u-manager', 'GET', `${ws}/targets`);
    expect(status).toBe(200);
    expect(ids(body.targets)).toEqual([...SHARED, 'tg8', 'tg9', 'tg10'].sort());
    expect(body.timezone).toBe(TZ);
    const growth = body.targets.find((t: T) => t.id === 'tg3') as T;
    expect(growth.evaluation.origin).toBe('manual');
    const reels = body.targets.find((t: T) => t.id === 'tg1') as T;
    expect(reels.evaluation.origin).toBe('calculated');
    expect(typeof reels.evaluation.actual).toBe('number');
  });

  it("keeps personal targets private to the person and managers", async () => {
    expect(ids((await call('u-designer', 'GET', `${ws}/targets`)).body.targets)).toEqual([...SHARED, 'tg8'].sort());
    expect(ids((await call('u-editor', 'GET', `${ws}/targets`)).body.targets)).toEqual([...SHARED, 'tg9'].sort());
    expect(ids((await call('u-viewer', 'GET', `${ws}/targets`)).body.targets)).toEqual([...SHARED].sort());
    expect((await call('u-designer', 'GET', `${ws}/targets/tg9`)).status).toBe(404);
    expect((await call('u-viewer', 'GET', `${ws}/targets/tg10`)).status).toBe(404);
  });

  it('filters by scope and time', async () => {
    const platform = (await call('u-manager', 'GET', `${ws}/targets?scope=platform`)).body.targets;
    expect(ids(platform)).toEqual(['tg3', 'tg4', 'tg5']);
    const current = (await call('u-manager', 'GET', `${ws}/targets?when=current`)).body.targets;
    expect(current.length).toBe(10);
    expect((await call('u-manager', 'GET', `${ws}/targets?when=ended`)).body.targets).toHaveLength(0);
    expect((await call('u-manager', 'GET', `${ws}/targets?scope=everyone`)).status).toBe(400);
  });

  it('refuses outsiders', async () => {
    expect((await call('u-creator', 'GET', '/api/workspaces/ws-fable/targets')).status).toBe(404);
  });
});

describe('target detail', () => {
  it('returns the values behind a manual target and who may record more', async () => {
    const exec = (await call('u-exec', 'GET', `${ws}/targets/tg3`)).body;
    expect(exec.entries.length).toBeGreaterThan(0);
    expect(exec.entries.every((e: { metricKey: string; platform: string }) => e.metricKey === 'followers_gained' && e.platform === 'instagram')).toBe(true);
    expect(exec.canRecord).toBe(true);
    expect(exec.canManage).toBe(false);
    expect((await call('u-designer', 'GET', `${ws}/targets/tg3`)).body.canRecord).toBe(false);
    expect((await call('u-manager', 'GET', `${ws}/targets/tg3`)).body.canManage).toBe(true);
    expect((await call('u-manager', 'GET', `${ws}/targets/tg1`)).body).toMatchObject({ entries: [], canRecord: false });
  });

  it('compares with the previous period', async () => {
    const { target } = (await call('u-manager', 'GET', `${ws}/targets/tg6`)).body;
    expect(target.evaluation.previous.start).toBeDefined();
    expect(target.evaluation.trend.length).toBeGreaterThan(0);
  });
});

describe('creating and changing targets', () => {
  it('lets managers create targets; unit, source and definition come from the catalogue', async () => {
    const { status, body } = await call('u-manager', 'POST', `${ws}/targets`, companyTarget({ unit: 'bananas', source: 'manual' }));
    expect(status).toBe(201);
    expect(body.target).toMatchObject({ unit: 'reels', source: 'calculated', createdBy: 'u-manager' });
    expect(body.target.calculation).toMatch(/Instagram and Facebook reels/);
    expect(store.auditLog.some((a) => a.action === 'target.created' && a.entityId === body.target.id)).toBe(true);
  });

  it('refuses everyone else', async () => {
    for (const user of ['u-designer', 'u-exec', 'u-creator', 'u-viewer']) {
      expect((await call(user, 'POST', `${ws}/targets`, companyTarget())).status).toBe(403);
    }
  });

  it('validates scope, people and period', async () => {
    const bad = async (p: Record<string, unknown>) => (await call('u-manager', 'POST', `${ws}/targets`, companyTarget(p)));
    expect((await bad({ scope: 'platform', platform: 'youtube' })).body.message).toMatch(/isn't available for that platform/);
    expect((await bad({ scope: 'employee', employeeId: 'u-viewer' })).body.message).toMatch(/view-only/);
    expect((await bad({ scope: 'employee', employeeId: 'u-nobody' })).body.message).toMatch(/belong to this workspace/);
    expect((await bad({ ownerId: 'u-viewer' })).status).toBe(400);
    expect((await bad({ startDate: addDays(month().start, 1) })).body.message).toMatch(/monthly period runs/);
    expect((await bad({ targetValue: -3 })).status).toBe(400);
    expect((await bad({ metricKey: 'vibes' })).status).toBe(400);
  });

  it('lets managers edit the numbers but not what is measured', async () => {
    expect((await call('u-manager', 'PATCH', `${ws}/targets/tg1`, { targetValue: 20, notes: 'Raised after Diwali' })).body.target)
      .toMatchObject({ targetValue: 20, notes: 'Raised after Diwali', metricKey: 'reels_published' });
    expect((await call('u-manager', 'PATCH', `${ws}/targets/tg1`, { metricKey: 'leads' })).status).toBe(400);
    expect((await call('u-manager', 'PATCH', `${ws}/targets/tg1`, { startDate: addDays(month().start, 3) })).status).toBe(400);
    expect((await call('u-manager', 'PATCH', `${ws}/targets/tg1`, { periodType: 'custom', startDate: addDays(month().start, 3) })).status).toBe(200);
    expect((await call('u-designer', 'PATCH', `${ws}/targets/tg8`, { targetValue: 1 })).status).toBe(403);
  });

  it('copies a target into the next period', async () => {
    const { status, body } = await call('u-manager', 'POST', `${ws}/targets/tg10/next-period`);
    expect(status).toBe(201);
    const next = periodFor('week', addDays(week().end, 1));
    expect(body.target).toMatchObject({ metricKey: 'replies_sent', employeeId: 'u-exec', startDate: next.start, endDate: next.end });
    expect((await call('u-manager', 'GET', `${ws}/targets?when=upcoming`)).body.targets.map((t: T) => t.id)).toContain(body.target.id);
  });

  it('deletes targets', async () => {
    expect((await call('u-exec', 'DELETE', `${ws}/targets/tg4`)).status).toBe(403);
    expect((await call('u-manager', 'DELETE', `${ws}/targets/tg4`)).status).toBe(204);
    expect((await call('u-manager', 'GET', `${ws}/targets/tg4`)).status).toBe(404);
  });
});

describe('calculated actuals', () => {
  it('counts a design when its task is completed', async () => {
    const before = (await call('u-designer', 'GET', `${ws}/targets/tg8`)).body.target.evaluation.actual;
    await call('u-manager', 'PATCH', `${ws}/tasks/t2/status`, { status: 'approved' });
    await call('u-manager', 'PATCH', `${ws}/tasks/t2/status`, { status: 'completed' });
    const after = (await call('u-designer', 'GET', `${ws}/targets/tg8`)).body.target.evaluation;
    expect(after.actual).toBe(before + 1);
    expect(after.lastUpdated).not.toBeNull();
  });

  it('counts published platform versions', async () => {
    const created = await call('u-manager', 'POST', `${ws}/targets`, companyTarget({
      metricKey: 'content_published', displayName: 'Last 7 days', periodType: 'custom', startDate: addDays(today(), -6), endDate: today(),
    }));
    const c7 = (await call('u-manager', 'GET', `${ws}/content/c7`)).body.content;
    const ev = (await call('u-manager', 'GET', `${ws}/targets/${created.body.target.id}`)).body.target.evaluation;
    expect(ev.actual).toBe(c7.variants.length);
    expect(ev.actual).toBeGreaterThan(0);
  });

  it("hides whose task it was from people who can't see it", async () => {
    const window = { from: new Date(Date.now() - 30 * 86_400_000).toISOString(), to: new Date(Date.now() + 86_400_000).toISOString() };
    const asDesigner = await store.metricFacts('ws-simplex', window, { userId: 'u-designer', role: 'graphic_designer' });
    const asManager = await store.metricFacts('ws-simplex', window, { userId: 'u-manager', role: 'marketing_manager' });
    const report = (f: typeof asDesigner) => f.completedTasks.find((t) => t.platform === 'internal');
    expect(report(asManager)).toMatchObject({ taskId: 't8', assigneeId: 'u-exec' });
    expect(report(asDesigner)).toMatchObject({ taskId: null, assigneeId: null });
  });
});

describe('manual metric values', () => {
  const reach = (p: Record<string, unknown> = {}) => ({
    metricKey: 'reach', scope: 'platform', platform: 'instagram', periodStart: week().start, periodEnd: today(), value: 5000, note: 'From Instagram insights', ...p,
  });

  it('lets the executive record platform figures, which move the target', async () => {
    const before = (await call('u-manager', 'GET', `${ws}/targets/tg4`)).body.target.evaluation.actual ?? 0;
    const { status, body } = await call('u-exec', 'POST', `${ws}/metric-entries`, reach({ recordedBy: 'u-manager' }));
    expect(status).toBe(201);
    expect(body.entry).toMatchObject({ recordedBy: 'u-exec', value: 5000 });
    expect((await call('u-manager', 'GET', `${ws}/targets/tg4`)).body.target.evaluation.actual).toBe(before + 5000);
    expect(store.auditLog.some((a) => a.action === 'metric_entry.recorded')).toBe(true);
  });

  it('limits who can record what', async () => {
    expect((await call('u-designer', 'POST', `${ws}/metric-entries`, reach())).status).toBe(403);
    expect((await call('u-viewer', 'POST', `${ws}/metric-entries`, reach())).status).toBe(403);
    const own = { metricKey: 'replies_sent', scope: 'employee', employeeId: 'u-designer', periodStart: today(), periodEnd: today(), value: 4 };
    expect((await call('u-designer', 'POST', `${ws}/metric-entries`, own)).status).toBe(201);
    expect((await call('u-designer', 'POST', `${ws}/metric-entries`, { ...own, employeeId: 'u-exec' })).status).toBe(403);
    expect((await call('u-exec', 'POST', `${ws}/metric-entries`, { ...own })).status).toBe(403);
    expect((await call('u-manager', 'POST', `${ws}/metric-entries`, { ...own, employeeId: 'u-viewer' })).status).toBe(400);
  });

  it('refuses values for calculated metrics and impossible numbers', async () => {
    expect((await call('u-exec', 'POST', `${ws}/metric-entries`, reach({ metricKey: 'reels_published' }))).body.message).toMatch(/calculated automatically/);
    expect((await call('u-exec', 'POST', `${ws}/metric-entries`, reach({ value: -1 }))).status).toBe(400);
    expect((await call('u-exec', 'POST', `${ws}/metric-entries`, reach({ periodEnd: addDays(week().start, -1) }))).status).toBe(400);
  });

  it('keeps personal values private', async () => {
    const own = { metricKey: 'replies_sent', scope: 'employee', employeeId: 'u-designer', periodStart: today(), periodEnd: today(), value: 4 };
    const { body } = await call('u-designer', 'POST', `${ws}/metric-entries`, own);
    expect((await call('u-editor', 'GET', `${ws}/metric-entries`)).body.entries.map((e: { id: string }) => e.id)).not.toContain(body.entry.id);
    expect((await call('u-manager', 'GET', `${ws}/metric-entries?employeeId=u-designer`)).body.entries).toHaveLength(1);
  });

  it('lets the recorder or a manager remove a value', async () => {
    const mine = (await call('u-exec', 'POST', `${ws}/metric-entries`, reach())).body.entry;
    expect((await call('u-designer', 'DELETE', `${ws}/metric-entries/${mine.id}`)).status).toBe(403);
    expect((await call('u-exec', 'DELETE', `${ws}/metric-entries/${mine.id}`)).status).toBe(204);
    const other = (await call('u-exec', 'POST', `${ws}/metric-entries`, reach())).body.entry;
    expect((await call('u-manager', 'DELETE', `${ws}/metric-entries/${other.id}`)).status).toBe(204);
    expect((await call('u-manager', 'DELETE', `${ws}/metric-entries/${other.id}`)).status).toBe(404);
  });
});

describe('reports', () => {
  it('gives managers the full monthly report', async () => {
    const { status, body } = await call('u-manager', 'GET', `${ws}/reports?type=month`);
    expect(status).toBe(200);
    const r = body.report;
    expect(r.period).toMatchObject({ type: 'month', start: month().start, end: month().end });
    expect(r.targets.map((t: { id: string }) => t.id)).toEqual(expect.arrayContaining(['tg1', 'tg8', 'tg10']));
    expect(r.team.people.length).toBeGreaterThan(1);
    expect(r.team.people.map((p: { name: string }) => p.name)).toContain('Sneha Thomas');
    expect(r.definitions.map((d: { key: string }) => d.key)).toEqual(expect.arrayContaining(['content_published', 'reels_published', 'reach']));
    expect(r.manualMetrics.length).toBeGreaterThan(0);
    expect(r.missingData.join(' ')).toMatch(/Demo mode/);
    expect(r.missingData.join(' ')).toMatch(/No social accounts are connected/);
    expect(r.demo).toBe(true);
  });

  it('gives viewers totals only and no personal targets', async () => {
    const r = (await call('u-viewer', 'GET', `${ws}/reports`)).body.report;
    expect(r.team.people).toBeNull();
    expect(r.team.totals.open).toBeGreaterThan(0);
    expect(r.targets.every((t: { id: string }) => !['tg8', 'tg9', 'tg10'].includes(t.id))).toBe(true);
    expect(r.manualMetrics.every((m: { metricKey: string }) => m.metricKey !== 'replies_sent')).toBe(true);
    expect(r.missingData.join(' ')).toMatch(/only shown to managers/);
  });

  it('is not available to team members', async () => {
    expect((await call('u-designer', 'GET', `${ws}/reports`)).status).toBe(403);
    expect((await call('u-exec', 'GET', `${ws}/reports/export?format=csv`)).status).toBe(403);
  });

  it('supports weekly reports and checks the date', async () => {
    const r = (await call('u-manager', 'GET', `${ws}/reports?type=week&date=2026-12-10`)).body.report;
    expect(r.period).toMatchObject({ start: '2026-12-07', end: '2026-12-13', previousStart: '2026-11-30', previousEnd: '2026-12-06' });
    expect((await call('u-manager', 'GET', `${ws}/reports?date=2026-13-01`)).status).toBe(400);
  });

  it('exports CSV with definitions and missing-data notes, safe for spreadsheets', async () => {
    await call('u-manager', 'POST', `${ws}/targets`, companyTarget({ displayName: '=HYPERLINK("http://x","y")' }));
    const res = (await call('u-manager', 'GET', `${ws}/reports/export?type=month&format=csv`)).raw;
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="marketing-report-simplex-windows-doors-\d{4}-\d{2}\.csv"/);
    const csv = res.body;
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    for (const section of ['TARGETS', 'CONTENT PUBLISHED', 'TEAM', 'MANUALLY ENTERED METRICS', 'MISSING DATA AND NOTES', 'METRIC DEFINITIONS', 'DEMO DATA']) {
      expect(csv).toContain(section);
    }
    expect(csv).toContain(`"'=HYPERLINK(""http://x"",""y"")"`);
    expect(store.auditLog.some((a) => a.action === 'report.exported' && a.detail?.format === 'csv')).toBe(true);
  });

  it('exports a PDF', async () => {
    const res = (await call('u-viewer', 'GET', `${ws}/reports/export?type=week&format=pdf`)).raw;
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect(res.rawPayload.length).toBeGreaterThan(2000);
    expect((await call('u-manager', 'GET', `${ws}/reports/export?format=docx`)).status).toBe(400);
  });
});

describe('task deliverable type', () => {
  it('is set by managers and protected from others', async () => {
    const { body } = await call('u-manager', 'POST', `${ws}/tasks`, { title: 'Diwali poster', assigneeId: 'u-designer', deliverable: 'design' });
    expect(body.task.deliverable).toBe('design');
    expect((await call('u-manager', 'POST', `${ws}/tasks`, { title: 'x', deliverable: 'poem' })).status).toBe(400);
    expect((await call('u-designer', 'PATCH', `${ws}/tasks/${body.task.id}`, { deliverable: 'script' })).status).toBe(403);
    expect((await call('u-manager', 'PATCH', `${ws}/tasks/${body.task.id}`, { deliverable: 'script' })).body.task.deliverable).toBe('script');
  });
});

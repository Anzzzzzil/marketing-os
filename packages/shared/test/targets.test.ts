import { describe, expect, it } from 'vitest';
import {
  METRICS,
  METRIC_CATEGORIES,
  MetricEntryCreateSchema,
  TargetCreateSchema,
  TargetUpdateSchema,
  addDays,
  canRecordEntry,
  canSeeScoped,
  checkMergedTarget,
  computeProgress,
  daysBetween,
  evaluateTarget,
  factsWindow,
  formatMetric,
  localDate,
  metricByKey,
  periodFor,
  periodWindow,
  previousPeriod,
  zonedMidnight,
  type MetricEntry,
  type MetricFacts,
  type Target,
} from '../src/index.ts';

const TZ = 'Asia/Kolkata';

function target(p: Partial<Target>): Target {
  return {
    id: 'tg', workspaceId: 'w', scope: 'company', platform: null, employeeId: null, metricKey: 'content_published',
    displayName: 'T', unit: 'posts', source: 'calculated', calculation: '', periodType: 'month', startDate: '2026-12-01', endDate: '2026-12-31',
    baseline: null, targetValue: 10, ownerId: null, notes: '', createdBy: null, createdAt: '', updatedAt: '', ...p,
  };
}

function entry(p: Partial<MetricEntry>): MetricEntry {
  return {
    id: Math.random().toString(36), workspaceId: 'w', metricKey: 'reach', scope: 'platform', platform: 'instagram', employeeId: null,
    periodStart: '2026-12-01', periodEnd: '2026-12-07', value: 100, note: '', recordedBy: 'u', createdAt: '2026-12-07T10:00:00Z', ...p,
  };
}

const facts = (p: Partial<MetricFacts>): MetricFacts => ({ published: [], completedTasks: [], ...p });
const pub = (at: string, platform: 'instagram' | 'facebook' | 'youtube' = 'instagram', format = 'reel', ownerId: string | null = 'u1') =>
  ({ contentId: at, platform, format: format as never, ownerId, at });

describe('metric catalogue', () => {
  it('has unique keys and covers all five target types', () => {
    expect(new Set(METRICS.map((m) => m.key)).size).toBe(METRICS.length);
    for (const c of METRIC_CATEGORIES) expect(METRICS.some((m) => m.category === c)).toBe(true);
  });

  it('gives every metric a definition, a unit and a consistent source', () => {
    for (const m of METRICS) {
      expect(m.definition.length).toBeGreaterThan(20);
      expect(m.unit).not.toBe('');
      if (m.origin === 'calculated') expect(m.calc).toBeDefined();
      else expect(m.futureSource, m.key).toBeTruthy();
    }
  });

  it('marks service metrics as lower-is-better', () => {
    expect(metricByKey('first_response_time')!.direction).toBe('decrease');
    expect(metricByKey('unanswered_backlog')!.direction).toBe('decrease');
  });
});

describe('dates and periods', () => {
  it('adds and counts days across month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
    expect(daysBetween('2026-12-01', '2026-12-31')).toBe(31);
  });

  it('finds Monday-start weeks, months and quarters', () => {
    expect(periodFor('week', '2026-12-07')).toEqual({ start: '2026-12-07', end: '2026-12-13' }); // a Monday
    expect(periodFor('week', '2026-12-13')).toEqual({ start: '2026-12-07', end: '2026-12-13' }); // a Sunday
    expect(periodFor('month', '2026-02-14')).toEqual({ start: '2026-02-01', end: '2026-02-28' });
    expect(periodFor('quarter', '2026-11-20')).toEqual({ start: '2026-10-01', end: '2026-12-31' });
  });

  it('finds the previous comparable period', () => {
    expect(previousPeriod('month', '2026-03-01', '2026-03-31')).toEqual({ start: '2026-02-01', end: '2026-02-28' });
    expect(previousPeriod('quarter', '2026-01-01', '2026-03-31')).toEqual({ start: '2025-10-01', end: '2025-12-31' });
    expect(previousPeriod('week', '2026-12-07', '2026-12-13')).toEqual({ start: '2026-11-30', end: '2026-12-06' });
    expect(previousPeriod('custom', '2026-12-10', '2026-12-19')).toEqual({ start: '2026-11-30', end: '2026-12-09' });
  });

  it('starts days at local midnight in the workspace time zone', () => {
    expect(new Date(zonedMidnight('2027-01-01', TZ)).toISOString()).toBe('2026-12-31T18:30:00.000Z');
    expect(new Date(zonedMidnight('2026-07-01', 'Europe/London')).toISOString()).toBe('2026-06-30T23:00:00.000Z');
    expect(localDate('2026-12-31T19:00:00Z', TZ)).toBe('2027-01-01');
    const w = periodWindow('2026-12-01', '2026-12-31', TZ);
    expect(new Date(w.to).toISOString()).toBe('2026-12-31T18:30:00.000Z');
  });
});

describe('progress', () => {
  const inc = { direction: 'increase' as const, aggregation: 'sum' as const };
  const level = { direction: 'increase' as const, aggregation: 'latest' as const };
  const dec = { direction: 'decrease' as const, aggregation: 'average' as const };

  it('is actual / target for counts and sums, and can pass 100', () => {
    expect(computeProgress(inc, 5, 10, null)).toBe(50);
    expect(computeProgress(inc, 15, 10, null)).toBe(150);
    expect(computeProgress(inc, null, 10, null)).toBeNull();
  });

  it('measures levels from the baseline when one is set', () => {
    expect(computeProgress(level, 10_640, 11_000, 10_000)).toBe(64);
    expect(computeProgress(level, 9_500, 11_000, 10_000)).toBe(0);
  });

  it('rewards lower values for lower-is-better metrics', () => {
    expect(computeProgress(dec, 2, 2, null)).toBe(100);
    expect(computeProgress(dec, 4, 2, null)).toBe(50);
    expect(computeProgress(dec, 4, 2, 6)).toBe(50); // closed 2 of the 4-hour gap
  });
});

describe('evaluateTarget', () => {
  const mid = Date.parse('2026-12-16T06:30:00Z'); // noon IST on 16 Dec, about half-way through December

  it('counts published versions by format and platform, in local time', () => {
    const f = facts({
      published: [
        pub('2026-12-02T10:00:00Z', 'instagram', 'reel'),
        pub('2026-12-03T10:00:00Z', 'facebook', 'reel'),
        pub('2026-12-04T10:00:00Z', 'instagram', 'post'),
        pub('2026-12-31T19:00:00Z', 'instagram', 'reel'), // 1 Jan 00:30 IST - January, not December
        pub('2026-11-30T19:00:00Z', 'instagram', 'reel'), // 1 Dec 00:30 IST - counts
      ],
    });
    const reels = target({ metricKey: 'reels_published', unit: 'reels' });
    const late = Date.parse('2027-01-02T00:00:00Z');
    expect(evaluateTarget(reels, { facts: f, entries: [] }, TZ, late).actual).toBe(3);
    const igReels = target({ metricKey: 'reels_published', scope: 'platform', platform: 'instagram' });
    expect(evaluateTarget(igReels, { facts: f, entries: [] }, TZ, late).actual).toBe(2);
    const all = target({ metricKey: 'content_published' });
    expect(evaluateTarget(all, { facts: f, entries: [] }, TZ, late).actual).toBe(4);
  });

  it('does not count content scheduled for later in the period', () => {
    const f = facts({ published: [pub('2026-12-01T10:00:00Z'), pub('2026-12-20T10:00:00Z')] });
    expect(evaluateTarget(target({}), { facts: f, entries: [] }, TZ, mid).actual).toBe(1);
  });

  it('paces counts against time elapsed', () => {
    const f = (n: number) => facts({ published: Array.from({ length: n }, (_, i) => pub(`2026-12-0${(i % 9) + 1}T10:00:00Z`)) });
    const t = target({ targetValue: 10 });
    const onTrack = evaluateTarget(t, { facts: f(5), entries: [] }, TZ, mid);
    expect(onTrack.expected).toBeGreaterThan(45);
    expect(onTrack.expected).toBeLessThan(55);
    expect(onTrack.status).toBe('on_track');
    expect(evaluateTarget(t, { facts: f(3), entries: [] }, TZ, mid).status).toBe('at_risk');
    expect(evaluateTarget(t, { facts: f(1), entries: [] }, TZ, mid).status).toBe('behind');
    expect(evaluateTarget(t, { facts: f(9), entries: [] }, TZ, mid).status).toBe('on_track');
    expect(evaluateTarget(target({ targetValue: 3 }), { facts: f(3), entries: [] }, TZ, mid).status).toBe('achieved');
  });

  it('reports missed and upcoming periods', () => {
    const f = facts({ published: [pub('2026-12-02T10:00:00Z')] });
    const after = Date.parse('2027-01-05T00:00:00Z');
    expect(evaluateTarget(target({}), { facts: f, entries: [] }, TZ, after).status).toBe('missed');
    const future = evaluateTarget(target({ startDate: '2027-01-01', endDate: '2027-01-31' }), { facts: f, entries: [] }, TZ, mid);
    expect(future.status).toBe('upcoming');
    expect(future.actual).toBeNull();
  });

  it('compares with the previous period', () => {
    const f = facts({ published: [pub('2026-11-10T10:00:00Z'), pub('2026-11-12T10:00:00Z'), pub('2026-12-02T10:00:00Z')] });
    const ev = evaluateTarget(target({}), { facts: f, entries: [] }, TZ, mid);
    expect(ev.previous).toMatchObject({ start: '2026-11-01', end: '2026-11-30', actual: 2 });
    expect(ev.change).toBe(-1);
  });

  it('builds a cumulative daily trend up to today', () => {
    const f = facts({ published: [pub('2026-12-02T10:00:00Z'), pub('2026-12-05T10:00:00Z')] });
    const ev = evaluateTarget(target({}), { facts: f, entries: [] }, TZ, mid);
    expect(ev.trend[0]).toEqual({ date: '2026-12-01', value: 0 });
    expect(ev.trend.find((p) => p.date === '2026-12-04')!.value).toBe(1);
    expect(ev.trend.at(-1)).toEqual({ date: '2026-12-16', value: 2 });
  });

  it('filters employee targets to the person', () => {
    const f = facts({
      published: [pub('2026-12-02T10:00:00Z', 'instagram', 'reel', 'u1'), pub('2026-12-03T10:00:00Z', 'instagram', 'reel', 'u2')],
      completedTasks: [
        { taskId: 'a', assigneeId: 'u1', platform: 'instagram', deliverable: 'design', completedAt: '2026-12-02T10:00:00Z', dueAt: null, submittedAt: null },
        { taskId: 'b', assigneeId: 'u2', platform: 'instagram', deliverable: 'design', completedAt: '2026-12-02T10:00:00Z', dueAt: null, submittedAt: null },
        { taskId: 'c', assigneeId: 'u1', platform: 'internal', deliverable: 'script', completedAt: '2026-12-02T10:00:00Z', dueAt: null, submittedAt: null },
      ],
    });
    const me = { scope: 'employee' as const, employeeId: 'u1' };
    expect(evaluateTarget(target({ ...me, metricKey: 'reels_published' }), { facts: f, entries: [] }, TZ, mid).actual).toBe(1);
    expect(evaluateTarget(target({ ...me, metricKey: 'designs_completed' }), { facts: f, entries: [] }, TZ, mid).actual).toBe(1);
    expect(evaluateTarget(target({ ...me, metricKey: 'tasks_completed' }), { facts: f, entries: [] }, TZ, mid).actual).toBe(2);
    expect(evaluateTarget(target({ metricKey: 'designs_completed' }), { facts: f, entries: [] }, TZ, mid).actual).toBe(2);
  });

  it('calculates the on-time rate from first submission vs due date', () => {
    const task = (submittedAt: string | null, dueAt: string | null) => ({
      taskId: Math.random().toString(), assigneeId: 'u1', platform: 'internal', deliverable: null,
      completedAt: '2026-12-05T10:00:00Z', dueAt, submittedAt,
    });
    const f = facts({
      completedTasks: [
        task('2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z'),
        task('2026-12-03T00:00:00Z', '2026-12-02T00:00:00Z'),
        task('2026-12-01T00:00:00Z', '2026-12-04T00:00:00Z'),
        task(null, null),
      ],
    });
    const ev = evaluateTarget(target({ metricKey: 'on_time_completion_rate', unit: '%', targetValue: 90 }), { facts: f, entries: [] }, TZ, mid);
    expect(ev.actual).toBe(66.7);
    expect(ev.expected).toBeNull();
    expect(ev.status).toBe('behind');
    const none = evaluateTarget(target({ metricKey: 'on_time_completion_rate', targetValue: 90 }), { facts: facts({}), entries: [] }, TZ, mid);
    expect(none.status).toBe('no_data');
  });

  it('adds up, averages or takes the latest manual entry as the metric defines', () => {
    const reach = target({ metricKey: 'reach', scope: 'platform', platform: 'instagram', targetValue: 1000 });
    const entries = [
      entry({ periodStart: '2026-12-01', periodEnd: '2026-12-07', value: 300 }),
      entry({ periodStart: '2026-12-08', periodEnd: '2026-12-14', value: 250 }),
      entry({ platform: 'facebook', value: 999 }), // other platform
      entry({ periodStart: '2026-11-24', periodEnd: '2026-11-30', value: 400 }), // previous month
    ];
    const ev = evaluateTarget(reach, { facts: facts({}), entries }, TZ, mid);
    expect(ev).toMatchObject({ actual: 550, progress: 55, dataPoints: 2, origin: 'manual' });
    expect(ev.previous.actual).toBe(400);

    const total = target({ metricKey: 'followers_total', scope: 'platform', platform: 'instagram', baseline: 10_000, targetValue: 11_000 });
    const totals = [
      entry({ metricKey: 'followers_total', periodStart: '2026-12-01', periodEnd: '2026-12-01', value: 10_100 }),
      entry({ metricKey: 'followers_total', periodStart: '2026-12-14', periodEnd: '2026-12-14', value: 10_640 }),
    ];
    expect(evaluateTarget(total, { facts: facts({}), entries: totals }, TZ, mid)).toMatchObject({ actual: 10_640, progress: 64 });

    const frt = target({ metricKey: 'first_response_time', scope: 'company', targetValue: 2 });
    const times = [
      entry({ metricKey: 'first_response_time', scope: 'company', platform: null, value: 3 }),
      entry({ metricKey: 'first_response_time', scope: 'company', platform: null, periodEnd: '2026-12-14', value: 5 }),
    ];
    expect(evaluateTarget(frt, { facts: facts({}), entries: times }, TZ, mid)).toMatchObject({ actual: 4, progress: 50, status: 'behind' });
  });

  it('says when a manual target has no entries', () => {
    const ev = evaluateTarget(target({ metricKey: 'leads', targetValue: 20 }), { facts: facts({}), entries: [] }, TZ, mid);
    expect(ev.status).toBe('no_data');
    expect(ev.note).toMatch(/No values have been entered/);
  });

  it('covers current and previous periods when fetching facts', () => {
    const w = factsWindow([target({}), target({ periodType: 'week', startDate: '2026-12-07', endDate: '2026-12-13' })], TZ)!;
    expect(w.from).toBe('2026-10-31T18:30:00.000Z');
    expect(w.to).toBe('2026-12-31T18:30:00.000Z');
  });
});

describe('schemas', () => {
  const base = {
    scope: 'company', metricKey: 'reels_published', displayName: 'Reels this month', periodType: 'month',
    startDate: '2026-12-01', endDate: '2026-12-31', targetValue: 16,
  };

  it('accepts a valid company target and fills defaults', () => {
    expect(TargetCreateSchema.parse(base)).toMatchObject({ platform: null, employeeId: null, baseline: null, notes: '' });
  });

  it('checks scope, platform and person', () => {
    expect(TargetCreateSchema.safeParse({ ...base, scope: 'platform' }).success).toBe(false);
    expect(TargetCreateSchema.safeParse({ ...base, scope: 'platform', platform: 'youtube' }).success).toBe(false);
    expect(TargetCreateSchema.safeParse({ ...base, scope: 'platform', platform: 'instagram' }).success).toBe(true);
    expect(TargetCreateSchema.safeParse({ ...base, platform: 'instagram' }).success).toBe(false);
    expect(TargetCreateSchema.safeParse({ ...base, scope: 'employee' }).success).toBe(false);
    expect(TargetCreateSchema.safeParse({ ...base, scope: 'employee', employeeId: 'u1' }).success).toBe(true);
    expect(TargetCreateSchema.safeParse({ ...base, metricKey: 'reach', scope: 'employee', employeeId: 'u1' }).success).toBe(false);
    expect(TargetCreateSchema.safeParse({ ...base, metricKey: 'made_up' }).success).toBe(false);
  });

  it('checks the period', () => {
    expect(TargetCreateSchema.safeParse({ ...base, startDate: '2026-12-02' }).success).toBe(false);
    expect(TargetCreateSchema.safeParse({ ...base, periodType: 'custom', startDate: '2026-12-02', endDate: '2026-12-20' }).success).toBe(true);
    expect(TargetCreateSchema.safeParse({ ...base, periodType: 'custom', startDate: '2026-12-20', endDate: '2026-12-02' }).success).toBe(false);
    expect(TargetCreateSchema.safeParse({ ...base, periodType: 'custom', startDate: '2026-01-01', endDate: '2027-06-01' }).success).toBe(false);
    expect(TargetCreateSchema.safeParse({ ...base, endDate: '2026-02-30' }).success).toBe(false);
  });

  it('checks values', () => {
    expect(TargetCreateSchema.safeParse({ ...base, targetValue: 0 }).success).toBe(false);
    expect(TargetCreateSchema.safeParse({ ...base, metricKey: 'on_time_completion_rate', targetValue: 120 }).success).toBe(false);
    expect(TargetUpdateSchema.safeParse({}).success).toBe(false);
  });

  it('re-checks a target after an edit', () => {
    const t = target({ metricKey: 'reels_published' });
    expect(checkMergedTarget(t)).toBeNull();
    expect(checkMergedTarget({ ...t, startDate: '2026-12-05' })).toMatch(/monthly period runs/);
  });

  it('only accepts manual entries for manual metrics', () => {
    const e = { metricKey: 'reach', scope: 'platform', platform: 'instagram', periodStart: '2026-12-01', periodEnd: '2026-12-07', value: 1200 };
    expect(MetricEntryCreateSchema.safeParse(e).success).toBe(true);
    expect(MetricEntryCreateSchema.safeParse({ ...e, metricKey: 'reels_published' }).success).toBe(false);
    expect(MetricEntryCreateSchema.safeParse({ ...e, value: -1 }).success).toBe(false);
    expect(MetricEntryCreateSchema.safeParse({ ...e, periodEnd: '2026-11-01' }).success).toBe(false);
    expect(MetricEntryCreateSchema.safeParse({ ...e, metricKey: 'engagement_rate', value: 140 }).success).toBe(false);
  });
});

describe('visibility and recording rules', () => {
  const personal = { scope: 'employee' as const, employeeId: 'u-designer' };
  const company = { scope: 'company' as const, employeeId: null };

  it('keeps personal targets private to the person and managers', () => {
    expect(canSeeScoped(personal, 'u-designer', 'graphic_designer')).toBe(true);
    expect(canSeeScoped(personal, 'u-editor', 'video_editor')).toBe(false);
    expect(canSeeScoped(personal, 'u-viewer', 'viewer')).toBe(false);
    expect(canSeeScoped(personal, 'u-manager', 'marketing_manager')).toBe(true);
    expect(canSeeScoped(company, 'u-viewer', 'viewer')).toBe(true);
  });

  it('limits who can record values', () => {
    expect(canRecordEntry(company, 'u-exec', 'social_media_executive')).toBe(true);
    expect(canRecordEntry(company, 'u-designer', 'graphic_designer')).toBe(false);
    expect(canRecordEntry(personal, 'u-designer', 'graphic_designer')).toBe(true);
    expect(canRecordEntry(personal, 'u-exec', 'social_media_executive')).toBe(false);
    expect(canRecordEntry(company, 'u-viewer', 'viewer')).toBe(false);
    expect(canRecordEntry(personal, 'u-manager', 'marketing_manager')).toBe(true);
  });
});

describe('formatMetric', () => {
  it('formats with units', () => {
    expect(formatMetric(12, 'reels')).toBe('12 reels');
    expect(formatMetric(84.5, '%')).toBe('84.5%');
    expect(formatMetric(null, 'reels')).toBe('No data');
    expect(formatMetric(48200, 'accounts')).toBe('48,200 accounts');
    expect(formatMetric(1, 'posts')).toBe('1 post');
    expect(formatMetric(1, 'replies')).toBe('1 reply');
    expect(formatMetric(1, 'hours')).toBe('1 hour');
    expect(formatMetric(1, 'Shorts')).toBe('1 Short');
  });
});

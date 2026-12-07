/**
 * Targets and manual metrics (Phase 4): record shapes, request schemas,
 * period and time-zone helpers, and the evaluation engine that turns
 * stored data into actual-vs-target, progress, status, trend and a
 * previous-period comparison. Pure functions - used by the API (both
 * stores) and the web app, and tested on their own.
 */
import { z } from 'zod';
import { can, type Role } from './roles.ts';
import { CONTENT_PLATFORMS, type ContentFormat, type ContentPlatform } from './platform-rules.ts';
import {
  METRIC_KEYS,
  TASK_DELIVERABLES,
  metricByKey,
  type MetricDefinition,
  type MetricOrigin,
  type TargetScope,
  type TaskDeliverable,
} from './metric-catalog.ts';

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------
export const TARGET_SCOPES = ['company', 'platform', 'employee'] as const;
export const TARGET_SCOPE_LABELS: Record<TargetScope, string> = {
  company: 'Company',
  platform: 'Platform',
  employee: 'Employee',
};

export const PERIOD_TYPES = ['week', 'month', 'quarter', 'custom'] as const;
export type PeriodType = (typeof PERIOD_TYPES)[number];
export const PERIOD_TYPE_LABELS: Record<PeriodType, string> = {
  week: 'Weekly',
  month: 'Monthly',
  quarter: 'Quarterly',
  custom: 'Custom dates',
};

export interface Target {
  id: string;
  workspaceId: string;
  scope: TargetScope;
  platform: ContentPlatform | null;
  employeeId: string | null;
  metricKey: string;
  displayName: string;
  unit: string;
  /** Where the actual value comes from, copied from the catalogue when the target is made. */
  source: MetricOrigin;
  /** The calculation definition, copied from the catalogue when the target is made. */
  calculation: string;
  periodType: PeriodType;
  /** Calendar dates (YYYY-MM-DD) in the workspace time zone, both inclusive. */
  startDate: string;
  endDate: string;
  baseline: number | null;
  targetValue: number;
  ownerId: string | null;
  notes: string;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A manually entered value for one metric, at one scope, over a date range. */
export interface MetricEntry {
  id: string;
  workspaceId: string;
  metricKey: string;
  scope: TargetScope;
  platform: ContentPlatform | null;
  employeeId: string | null;
  /** Inclusive dates. For a level such as total followers use the same date twice. */
  periodStart: string;
  periodEnd: string;
  value: number;
  note: string;
  recordedBy: string | null;
  createdAt: string;
}

/**
 * Minimal facts the calculated metrics are counted from. Identities are
 * masked (null) by the store for people the caller may not see.
 */
export interface MetricFacts {
  published: Array<{ contentId: string; platform: ContentPlatform; format: ContentFormat; ownerId: string | null; at: string }>;
  completedTasks: Array<{
    /** Null when the caller may not see the task. */
    taskId: string | null;
    assigneeId: string | null;
    platform: string;
    deliverable: TaskDeliverable | null;
    completedAt: string;
    dueAt: string | null;
    submittedAt: string | null;
  }>;
}

export const EMPTY_FACTS: MetricFacts = { published: [], completedTasks: [] };

// ---------------------------------------------------------------------------
// Dates and time zones
// ---------------------------------------------------------------------------
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parts(date: string): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number);
  return [y!, m!, d!];
}

/** Add days to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = parts(date);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Inclusive number of days between two dates. */
export function daysBetween(start: string, end: string): number {
  const [y1, m1, d1] = parts(start);
  const [y2, m2, d2] = parts(end);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000) + 1;
}

export function isValidDate(date: string): boolean {
  if (!DATE_RE.test(date)) return false;
  const [y, m, d] = parts(date);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Offset of a time zone from UTC at an instant, in milliseconds. */
function zoneOffset(instant: number, timeZone: string): number {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const p: Record<string, number> = {};
  for (const part of fmt.formatToParts(new Date(instant))) if (part.type !== 'literal') p[part.type] = Number(part.value);
  const asUtc = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/** The UTC instant at which a calendar date starts in a time zone. */
export function zonedMidnight(date: string, timeZone: string): number {
  const [y, m, d] = parts(date);
  const guess = Date.UTC(y, m - 1, d);
  let t = guess - zoneOffset(guess, timeZone);
  const second = zoneOffset(t, timeZone);
  if (guess - second !== t) t = guess - second;
  return t;
}

/** The calendar date (YYYY-MM-DD) of an instant in a time zone. */
export function localDate(instant: string | number | Date, timeZone: string): string {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return fmt.format(new Date(instant));
}

/** Half-open UTC window [from, to) covering the inclusive dates in a time zone. */
export function periodWindow(start: string, end: string, timeZone: string): { from: number; to: number } {
  return { from: zonedMidnight(start, timeZone), to: zonedMidnight(addDays(end, 1), timeZone) };
}

/** Monday-start week, calendar month or calendar quarter containing a date. */
export function periodFor(type: Exclude<PeriodType, 'custom'>, date: string): { start: string; end: string } {
  const [y, m, d] = parts(date);
  if (type === 'week') {
    const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; // Monday = 0
    const start = addDays(date, -dow);
    return { start, end: addDays(start, 6) };
  }
  const firstMonth = type === 'month' ? m : Math.floor((m - 1) / 3) * 3 + 1;
  const months = type === 'month' ? 1 : 3;
  const start = new Date(Date.UTC(y, firstMonth - 1, 1)).toISOString().slice(0, 10);
  const end = new Date(Date.UTC(y, firstMonth - 1 + months, 0)).toISOString().slice(0, 10);
  return { start, end };
}

/** The comparable period just before this one. */
export function previousPeriod(type: PeriodType, start: string, end: string): { start: string; end: string } {
  if (type === 'month' || type === 'quarter') return periodFor(type, addDays(start, -1));
  const length = daysBetween(start, end);
  return { start: addDays(start, -length), end: addDays(start, -1) };
}

export function formatPeriod(start: string, end: string): string {
  const fmt = (d: string, withYear: boolean) =>
    new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', {
      day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC',
    });
  if (start === end) return fmt(start, true);
  return `${fmt(start, start.slice(0, 4) !== end.slice(0, 4))} - ${fmt(end, true)}`;
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------
export const TARGET_STATUSES = ['upcoming', 'no_data', 'on_track', 'at_risk', 'behind', 'achieved', 'missed'] as const;
export type TargetStatus = (typeof TARGET_STATUSES)[number];
export const TARGET_STATUS_LABELS: Record<TargetStatus, string> = {
  upcoming: 'Not started',
  no_data: 'No data yet',
  on_track: 'On track',
  at_risk: 'At risk',
  behind: 'Behind',
  achieved: 'Achieved',
  missed: 'Missed',
};

/** Shown in the UI so nobody has to guess how the status is decided. */
export const STATUS_RULES =
  'Progress = actual / target. For "lower is better" metrics, progress = target / actual (or, with a baseline, how much of the gap ' +
  'from baseline to target has closed). For levels with a baseline, progress = (actual - baseline) / (target - baseline). ' +
  'Paced metrics (counts and sums) are compared with the share of the period that has passed: within 10 points = On track, ' +
  'within 25 = At risk, otherwise Behind. Other metrics: 75% or more = At risk, less = Behind. 100% = Achieved. ' +
  'A finished period below 100% is Missed. Targets are never combined into one score.';

/** How manual entries are placed in periods. */
export const ENTRY_RULE =
  'A manual entry counts in the period that contains its end date. Record values for whole weeks or months to keep periods clean.';

export interface TrendPoint {
  date: string;
  value: number | null;
}

export interface TargetEvaluation {
  actual: number | null;
  /** 0 or more; can exceed 100. Null when there is no data. */
  progress: number | null;
  /** Share of the period elapsed (0-100) for paced metrics, else null. */
  expected: number | null;
  status: TargetStatus;
  origin: MetricOrigin;
  previous: { start: string; end: string; actual: number | null };
  /** actual - previous.actual, when both exist. */
  change: number | null;
  trend: TrendPoint[];
  /** Number of facts or entries behind the actual. */
  dataPoints: number;
  /** Latest fact or entry time, for the "last updated" label. */
  lastUpdated: string | null;
  /** Why there is no value, when there isn't one. */
  note: string | null;
}

export interface EvaluatedTarget extends Target {
  evaluation: TargetEvaluation;
}

type Scoped = Pick<Target, 'scope' | 'platform' | 'employeeId' | 'metricKey'>;

const round = (n: number, dp = 2) => Math.round(n * 10 ** dp) / 10 ** dp;

/** Whether a manual entry belongs to a target's metric and scope. */
export function entryMatches(entry: Scoped, target: Scoped): boolean {
  return (
    entry.metricKey === target.metricKey &&
    entry.scope === target.scope &&
    (entry.platform ?? null) === (target.platform ?? null) &&
    (entry.employeeId ?? null) === (target.employeeId ?? null)
  );
}

interface Sample {
  at: number;
  value: number;
  /** For rates: 1 when the event counts toward the numerator. */
  hit?: number;
  stamp: string;
}

function factSamples(def: MetricDefinition, target: Scoped, facts: MetricFacts): Sample[] {
  const calc = def.calc!;
  if (calc.kind === 'published') {
    return facts.published
      .filter(
        (f) =>
          (!calc.formats || calc.formats.includes(f.format)) &&
          (target.scope !== 'platform' || f.platform === target.platform) &&
          (target.scope !== 'employee' || f.ownerId === target.employeeId) &&
          (target.scope !== 'company' || def.platforms.includes(f.platform)),
      )
      .map((f) => ({ at: Date.parse(f.at), value: 1, stamp: f.at }));
  }
  const tasks = facts.completedTasks.filter(
    (t) =>
      (target.scope !== 'platform' || t.platform === target.platform) &&
      (target.scope !== 'employee' || t.assigneeId === target.employeeId),
  );
  if (calc.kind === 'tasks_completed') {
    return tasks
      .filter((t) => !calc.deliverables || (t.deliverable !== null && calc.deliverables.includes(t.deliverable)))
      .map((t) => ({ at: Date.parse(t.completedAt), value: 1, stamp: t.completedAt }));
  }
  return tasks
    .filter((t) => t.dueAt && t.submittedAt)
    .map((t) => ({ at: Date.parse(t.completedAt), value: 1, hit: Date.parse(t.submittedAt!) <= Date.parse(t.dueAt!) ? 1 : 0, stamp: t.completedAt }));
}

function entrySamples(target: Scoped, entries: readonly MetricEntry[], timeZone: string): Sample[] {
  return entries
    .filter((e) => entryMatches(e, target))
    .map((e) => ({
      // An entry counts on the last day it covers.
      at: zonedMidnight(e.periodEnd, timeZone),
      value: e.value,
      stamp: e.createdAt,
    }));
}

function aggregate(def: MetricDefinition, samples: Sample[]): number | null {
  if (samples.length === 0) return def.aggregation === 'count' ? 0 : null;
  switch (def.aggregation) {
    case 'count':
    case 'sum':
      return round(samples.reduce((s, x) => s + x.value, 0));
    case 'rate':
      return round((samples.reduce((s, x) => s + (x.hit ?? 0), 0) / samples.length) * 100, 1);
    case 'latest':
      return [...samples].sort((a, b) => a.at - b.at || a.stamp.localeCompare(b.stamp)).at(-1)!.value;
    case 'average':
      return round(samples.reduce((s, x) => s + x.value, 0) / samples.length);
  }
}

/** Progress toward the target as a percentage (not capped). */
export function computeProgress(
  def: Pick<MetricDefinition, 'direction' | 'aggregation'>,
  actual: number | null,
  targetValue: number,
  baseline: number | null,
): number | null {
  if (actual === null || targetValue <= 0) return null;
  if (def.direction === 'decrease') {
    if (baseline !== null && baseline > targetValue) {
      return Math.max(0, Math.round(((baseline - actual) / (baseline - targetValue)) * 100));
    }
    if (actual <= targetValue) return 100;
    return Math.round((targetValue / actual) * 100);
  }
  if (def.aggregation === 'latest' && baseline !== null && targetValue > baseline) {
    return Math.max(0, Math.round(((actual - baseline) / (targetValue - baseline)) * 100));
  }
  return Math.max(0, Math.round((actual / targetValue) * 100));
}

function isPaced(def: MetricDefinition, baseline: number | null): boolean {
  if (def.direction !== 'increase') return false;
  return def.aggregation === 'count' || def.aggregation === 'sum' || (def.aggregation === 'latest' && baseline !== null);
}

/**
 * Evaluate one target. `facts` must cover both this period and the
 * previous one; `entries` may contain any entries (they are filtered).
 */
export function evaluateTarget(
  target: Target,
  data: { facts: MetricFacts; entries: readonly MetricEntry[] },
  timeZone: string,
  now: number = Date.now(),
): TargetEvaluation {
  const def = metricByKey(target.metricKey);
  const prevDates = previousPeriod(target.periodType, target.startDate, target.endDate);
  const empty: TargetEvaluation = {
    actual: null, progress: null, expected: null, status: 'no_data', origin: 'manual',
    previous: { ...prevDates, actual: null }, change: null, trend: [], dataPoints: 0, lastUpdated: null,
    note: 'This metric is no longer in the catalogue.',
  };
  if (!def) return empty;

  const all = def.origin === 'calculated' ? factSamples(def, target, data.facts) : entrySamples(target, data.entries, timeZone);
  const cur = periodWindow(target.startDate, target.endDate, timeZone);
  const prev = periodWindow(prevDates.start, prevDates.end, timeZone);
  const inCur = all.filter((s) => s.at >= cur.from && s.at < cur.to && (def.origin === 'manual' || s.at <= now));
  const inPrev = all.filter((s) => s.at >= prev.from && s.at < prev.to);

  const started = now >= cur.from;
  const ended = now >= cur.to;
  const actual = started ? aggregate(def, inCur) : null;
  const previousActual = aggregate(def, inPrev);
  const progress = computeProgress(def, actual, target.targetValue, target.baseline);

  const paced = isPaced(def, target.baseline);
  const expected = paced && started ? Math.min(100, Math.round(((Math.min(now, cur.to) - cur.from) / (cur.to - cur.from)) * 100)) : null;

  let status: TargetStatus;
  if (!started) status = 'upcoming';
  else if (actual === null || progress === null) status = 'no_data';
  else if (progress >= 100) status = 'achieved';
  else if (ended) status = 'missed';
  else if (expected !== null) status = progress >= expected - 10 ? 'on_track' : progress >= expected - 25 ? 'at_risk' : 'behind';
  else status = progress >= 75 ? 'at_risk' : 'behind';

  // Trend: one point per day (or per week for long periods) up to today.
  const days = daysBetween(target.startDate, target.endDate);
  const step = days > 45 ? 7 : 1;
  const trend: TrendPoint[] = [];
  if (started) {
    const today = localDate(now, timeZone);
    for (let d = target.startDate; d <= target.endDate; d = addDays(d, step)) {
      const bucketEnd = addDays(d, step - 1) < target.endDate ? addDays(d, step - 1) : target.endDate;
      const upTo = zonedMidnight(addDays(bucketEnd, 1), timeZone);
      const value = aggregate(def, inCur.filter((s) => s.at < upTo));
      trend.push({ date: bucketEnd, value: def.aggregation === 'count' || value !== null ? value : null });
      if (bucketEnd >= today) break;
    }
  }

  const stamps = inCur.map((s) => s.stamp).sort();
  let note: string | null = null;
  if (!started) note = 'The period has not started yet.';
  else if (inCur.length === 0) {
    note = def.origin === 'manual'
      ? 'No values have been entered for this period yet.'
      : def.aggregation === 'rate'
        ? 'No completed tasks with a due date in this period yet.'
        : null;
  }

  return {
    actual,
    progress,
    expected,
    status,
    origin: def.origin,
    previous: { ...prevDates, actual: previousActual },
    change: actual !== null && previousActual !== null ? round(actual - previousActual) : null,
    trend,
    dataPoints: inCur.length,
    lastUpdated: stamps.at(-1) ?? null,
    note,
  };
}

/** The window of facts needed to evaluate a set of targets (current + previous periods). */
export function factsWindow(targets: readonly Pick<Target, 'periodType' | 'startDate' | 'endDate'>[], timeZone: string) {
  if (targets.length === 0) return null;
  let from = Infinity;
  let to = -Infinity;
  for (const t of targets) {
    const p = previousPeriod(t.periodType, t.startDate, t.endDate);
    from = Math.min(from, zonedMidnight(p.start, timeZone));
    to = Math.max(to, zonedMidnight(addDays(t.endDate, 1), timeZone));
  }
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
}

// ---------------------------------------------------------------------------
// Permissions
// ---------------------------------------------------------------------------
/** Roles that may record company- and platform-level figures. */
export function canRecordShared(role: Role): boolean {
  return can(role, 'metrics:record');
}

/** Who may see a target or entry: personal targets stay private to the person and managers. */
export function canSeeScoped(item: Pick<Target, 'scope' | 'employeeId'>, userId: string, role: Role): boolean {
  return item.scope !== 'employee' || item.employeeId === userId || can(role, 'targets:manage');
}

export function canRecordEntry(item: Pick<Target, 'scope' | 'employeeId'>, userId: string, role: Role): boolean {
  if (role === 'viewer') return false;
  if (can(role, 'targets:manage')) return true;
  if (item.scope === 'employee') return item.employeeId === userId;
  return canRecordShared(role);
}

// ---------------------------------------------------------------------------
// Request schemas
// ---------------------------------------------------------------------------
const id = z.string().min(1).max(64);
const dateStr = z.string().refine(isValidDate, 'Use a valid date (YYYY-MM-DD).');
const amount = z.number().finite().min(0, 'Use zero or more.').max(1e12);

interface ScopeShape {
  scope: TargetScope;
  platform: ContentPlatform | null;
  employeeId: string | null;
  metricKey: string;
}

function checkScope(v: ScopeShape, ctx: z.RefinementCtx) {
  const def = metricByKey(v.metricKey);
  if (!def) {
    ctx.addIssue({ code: 'custom', path: ['metricKey'], message: 'Pick a metric from the list.' });
    return;
  }
  if (!def.scopes.includes(v.scope)) {
    ctx.addIssue({ code: 'custom', path: ['scope'], message: `${def.label} can't be set at ${v.scope} level.` });
  }
  if (v.scope === 'platform') {
    if (!v.platform) ctx.addIssue({ code: 'custom', path: ['platform'], message: 'Pick a platform.' });
    else if (!def.platforms.includes(v.platform)) {
      ctx.addIssue({ code: 'custom', path: ['platform'], message: `${def.label} isn't available for that platform.` });
    }
  } else if (v.platform) {
    ctx.addIssue({ code: 'custom', path: ['platform'], message: 'Only platform targets have a platform.' });
  }
  if (v.scope === 'employee' && !v.employeeId) {
    ctx.addIssue({ code: 'custom', path: ['employeeId'], message: 'Pick the team member.' });
  }
  if (v.scope !== 'employee' && v.employeeId) {
    ctx.addIssue({ code: 'custom', path: ['employeeId'], message: 'Only employee targets have a team member.' });
  }
}

const displayNameField = z.string().trim().min(1, 'Give the target a name.').max(120);
const periodTypeField = z.enum(PERIOD_TYPES);
const targetValueField = z.number().finite().positive('The target must be more than zero.').max(1e12);

const TargetFields = z.object({
  scope: z.enum(TARGET_SCOPES),
  platform: z.enum(CONTENT_PLATFORMS).nullable().default(null),
  employeeId: id.nullable().default(null),
  metricKey: z.string().refine((k) => METRIC_KEYS.includes(k), 'Pick a metric from the list.'),
  displayName: displayNameField,
  periodType: periodTypeField,
  startDate: dateStr,
  endDate: dateStr,
  baseline: amount.nullable().default(null),
  targetValue: targetValueField,
  ownerId: id.nullable().default(null),
  notes: z.string().trim().max(2000).default(''),
});

function checkPeriod(v: { startDate: string; endDate: string; periodType: PeriodType }, ctx: z.RefinementCtx) {
  if (!isValidDate(v.startDate) || !isValidDate(v.endDate)) return;
  if (v.endDate < v.startDate) {
    ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'The end date must be on or after the start date.' });
    return;
  }
  if (daysBetween(v.startDate, v.endDate) > 366) {
    ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'A target period can be at most one year.' });
  }
  if (v.periodType !== 'custom') {
    const p = periodFor(v.periodType, v.startDate);
    if (p.start !== v.startDate || p.end !== v.endDate) {
      ctx.addIssue({
        code: 'custom', path: ['startDate'],
        message: `A ${PERIOD_TYPE_LABELS[v.periodType].toLowerCase()} period runs ${formatPeriod(p.start, p.end)}. Use those dates or pick "Custom dates".`,
      });
    }
  }
}

export const TargetCreateSchema = TargetFields.superRefine((v, ctx) => {
  checkScope(v, ctx);
  checkPeriod(v, ctx);
  const def = metricByKey(v.metricKey);
  if (def?.unit === '%' && v.targetValue > 100) {
    ctx.addIssue({ code: 'custom', path: ['targetValue'], message: 'A percentage target can be at most 100.' });
  }
});
export type TargetCreateInput = z.infer<typeof TargetCreateSchema>;

/** Edits keep the metric and scope fixed - make a new target to measure something else. */
export const TargetUpdateSchema = z
  .object({
    displayName: displayNameField,
    periodType: periodTypeField,
    startDate: dateStr,
    endDate: dateStr,
    baseline: amount.nullable(),
    targetValue: targetValueField,
    ownerId: id.nullable(),
    notes: z.string().trim().max(2000),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update.' });
export type TargetUpdateInput = z.infer<typeof TargetUpdateSchema>;

/** Validate an update merged onto the stored target. */
export function checkMergedTarget(merged: Target): string | null {
  const res = TargetCreateSchema.safeParse({
    scope: merged.scope, platform: merged.platform, employeeId: merged.employeeId, metricKey: merged.metricKey,
    displayName: merged.displayName, periodType: merged.periodType, startDate: merged.startDate, endDate: merged.endDate,
    baseline: merged.baseline, targetValue: merged.targetValue, ownerId: merged.ownerId, notes: merged.notes,
  });
  return res.success ? null : (res.error.issues[0]?.message ?? 'Invalid target.');
}

export const MetricEntryCreateSchema = z
  .object({
    metricKey: z.string().refine((k) => METRIC_KEYS.includes(k), 'Pick a metric from the list.'),
    scope: z.enum(TARGET_SCOPES),
    platform: z.enum(CONTENT_PLATFORMS).nullable().default(null),
    employeeId: id.nullable().default(null),
    periodStart: dateStr,
    periodEnd: dateStr,
    value: amount,
    note: z.string().trim().max(500).default(''),
  })
  .superRefine((v, ctx) => {
    checkScope(v, ctx);
    const def = metricByKey(v.metricKey);
    if (def && def.origin !== 'manual') {
      ctx.addIssue({ code: 'custom', path: ['metricKey'], message: `${def.label} is calculated automatically and can't be entered by hand.` });
    }
    if (def?.unit === '%' && v.value > 100) ctx.addIssue({ code: 'custom', path: ['value'], message: 'A percentage can be at most 100.' });
    if (isValidDate(v.periodStart) && isValidDate(v.periodEnd)) {
      if (v.periodEnd < v.periodStart) {
        ctx.addIssue({ code: 'custom', path: ['periodEnd'], message: 'The end date must be on or after the start date.' });
      } else if (daysBetween(v.periodStart, v.periodEnd) > 366) {
        ctx.addIssue({ code: 'custom', path: ['periodEnd'], message: 'An entry can cover at most one year.' });
      }
    }
  });
export type MetricEntryCreateInput = z.infer<typeof MetricEntryCreateSchema>;

export const TargetListQuerySchema = z.object({
  scope: z.enum(TARGET_SCOPES).optional(),
  when: z.enum(['current', 'upcoming', 'ended', 'all']).default('all'),
  employeeId: id.optional(),
});

export const EntryListQuerySchema = z.object({
  metricKey: z.string().max(64).optional(),
  scope: z.enum(TARGET_SCOPES).optional(),
  platform: z.enum(CONTENT_PLATFORMS).optional(),
  employeeId: id.optional(),
  from: dateStr.optional(),
  to: dateStr.optional(),
});

export const DeliverableSchema = z.enum(TASK_DELIVERABLES).nullable();

/** Human label for a target's scope, e.g. "Instagram" or "Company". */
export function scopeLabel(t: Pick<Target, 'scope' | 'platform'>, employeeName?: string): string {
  if (t.scope === 'platform' && t.platform) return t.platform === 'youtube' ? 'YouTube' : t.platform[0]!.toUpperCase() + t.platform.slice(1);
  if (t.scope === 'employee') return employeeName ?? 'Team member';
  return 'Company';
}

/** Format a metric value with its unit, e.g. "12 reels", "84%", "3.5 hours". */
export function formatMetric(value: number | null, unit: string): string {
  if (value === null) return 'No data';
  const n = Number.isInteger(value) ? value.toLocaleString('en-IN') : value.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  if (unit === '%') return `${n}%`;
  return `${n} ${value === 1 ? singular(unit) : unit}`;
}

/** "posts" -> "post", "replies" -> "reply", for a value of exactly 1. */
export function singular(unit: string): string {
  if (/ies$/.test(unit)) return unit.replace(/ies$/, 'y');
  if (/[^s]s$/.test(unit)) return unit.slice(0, -1);
  return unit;
}

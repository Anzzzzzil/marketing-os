/**
 * Builds target evaluations and the weekly / monthly report from stored data.
 * Shared by both stores: the demo store and Supabase only supply rows; all
 * calculations live in @mos/shared so the web app shows the same numbers.
 */
import {
  CONTENT_FORMAT_LABELS,
  EMPTY_FACTS,
  METRICS,
  AGGREGATION_LABELS,
  METRIC_ORIGIN_LABELS,
  CONTENT_PLATFORM_LABELS,
  can,
  canSeeScoped,
  evaluateTarget,
  factsWindow,
  formatPeriod,
  localDate,
  metricByKey,
  periodFor,
  periodWindow,
  previousPeriod,
  scopeLabel,
  type EvaluatedTarget,
  type MarketingReport,
  type Member,
  type MetricEntry,
  type ReportManualMetric,
  type ReportTeamRow,
  type ReportType,
  type Target,
} from '@mos/shared';
import type { DataStore } from './types.ts';
import type { WorkspaceContext } from '../auth/guard.ts';

const isoOf = (ms: number) => new Date(ms).toISOString();

/** Evaluate targets with exactly the facts and values the caller may see. */
export async function evaluateTargets(store: DataStore, ctx: WorkspaceContext, targets: Target[]): Promise<EvaluatedTarget[]> {
  if (targets.length === 0) return [];
  const calculated = targets.filter((t) => metricByKey(t.metricKey)?.origin === 'calculated');
  const window = factsWindow(calculated, ctx.timezone);
  const facts = window ? await store.metricFacts(ctx.workspaceId, window, ctx) : EMPTY_FACTS;
  const needsEntries = targets.some((t) => metricByKey(t.metricKey)?.origin === 'manual');
  const entries = needsEntries
    ? (await store.listEntries(ctx.workspaceId, ctx)).filter((e) => canSeeScoped(e, ctx.userId, ctx.role))
    : [];
  const now = Date.now();
  return targets.map((t) => ({ ...t, evaluation: evaluateTarget(t, { facts, entries }, ctx.timezone, now) }));
}

export function visibleTargets(targets: Target[], ctx: WorkspaceContext): Target[] {
  return targets.filter((t) => canSeeScoped(t, ctx.userId, ctx.role));
}

function memberName(members: Member[], id: string | null): string {
  if (!id) return 'Unassigned';
  return members.find((m) => m.userId === id)?.name ?? 'Former member';
}

function teamRow(rows: Array<Omit<ReportTeamRow, 'onTimeRate'>>): ReportTeamRow {
  const sum = (k: keyof Omit<ReportTeamRow, 'onTimeRate'>) => rows.reduce((s, r) => s + r[k], 0);
  const withDue = sum('withDue');
  const onTime = sum('onTime');
  return {
    completed: sum('completed'),
    withDue,
    onTime,
    onTimeRate: withDue ? Math.round((onTime / withDue) * 100) : null,
    revisions: sum('revisions'),
    open: sum('open'),
    overdue: sum('overdue'),
  };
}

export async function buildReport(
  store: DataStore,
  ctx: WorkspaceContext,
  query: { type: ReportType; date?: string },
  opts: { demoMode: boolean },
): Promise<MarketingReport> {
  const tz = ctx.timezone;
  const now = Date.now();
  const date = query.date ?? localDate(now, tz);
  const p = periodFor(query.type, date);
  const prev = previousPeriod(query.type, p.start, p.end);
  const cur = periodWindow(p.start, p.end, tz);
  const prevW = periodWindow(prev.start, prev.end, tz);
  const window = { from: isoOf(prevW.from), to: isoOf(cur.to) };
  const seesPeople = can(ctx.role, 'tasks:view_all');

  const [allTargets, allEntries, members, facts, team] = await Promise.all([
    store.listTargets(ctx.workspaceId, ctx),
    store.listEntries(ctx.workspaceId, ctx),
    store.members(ctx.workspaceId, ctx),
    store.metricFacts(ctx.workspaceId, window, ctx),
    store.teamReport(ctx.workspaceId, { from: isoOf(cur.from), to: isoOf(cur.to) }, ctx),
  ]);
  const entries = allEntries.filter((e) => canSeeScoped(e, ctx.userId, ctx.role));

  // --- Targets whose period overlaps the report period ------------------------
  const overlapping = visibleTargets(allTargets, ctx)
    .filter((t) => t.startDate <= p.end && t.endDate >= p.start)
    .sort((a, b) => a.scope.localeCompare(b.scope) || a.displayName.localeCompare(b.displayName));
  const evaluated = await evaluateTargets(store, ctx, overlapping);
  const targets = evaluated.map((t) => {
    const def = metricByKey(t.metricKey);
    return {
      id: t.id,
      displayName: t.displayName,
      scopeLabel: scopeLabel(t, memberName(members, t.employeeId)),
      metricKey: t.metricKey,
      metricLabel: def?.label ?? t.metricKey,
      category: def?.category ?? 'output',
      unit: t.unit,
      source: t.evaluation.origin,
      startDate: t.startDate,
      endDate: t.endDate,
      targetValue: t.targetValue,
      baseline: t.baseline,
      actual: t.evaluation.actual,
      progress: t.evaluation.progress,
      status: t.evaluation.status,
      previousActual: t.evaluation.previous.actual,
      note: t.evaluation.note,
    };
  });

  // --- Content published, by platform and format -------------------------------
  const published = facts.published.filter((f) => Date.parse(f.at) <= now);
  const inCur = published.filter((f) => Date.parse(f.at) >= cur.from && Date.parse(f.at) < cur.to);
  const inPrev = published.filter((f) => Date.parse(f.at) >= prevW.from && Date.parse(f.at) < prevW.to);
  const formats = new Map<string, { platform: (typeof published)[number]['platform']; format: (typeof published)[number]['format']; count: number; previous: number }>();
  for (const [list, key] of [[inCur, 'count'], [inPrev, 'previous']] as const) {
    for (const f of list) {
      const id = `${f.platform}:${f.format}`;
      const row = formats.get(id) ?? { platform: f.platform, format: f.format, count: 0, previous: 0 };
      row[key] += 1;
      formats.set(id, row);
    }
  }

  // --- Team (per person for managers only) --------------------------------------
  const totals = teamRow(team);
  const people = seesPeople
    ? team
        .map((r) => ({ ...teamRow([r]), userId: r.userId, name: memberName(members, r.userId) }))
        .sort((a, b) => a.name.localeCompare(b.name))
    : null;

  // --- Manual metrics recorded for this period or the previous one --------------
  const groups = new Map<string, MetricEntry>();
  for (const e of entries) {
    if (e.periodEnd < prev.start || e.periodEnd > p.end) continue;
    groups.set(`${e.metricKey}|${e.scope}|${e.platform ?? ''}|${e.employeeId ?? ''}`, e);
  }
  const manualMetrics: ReportManualMetric[] = [...groups.values()]
    .map((e) => {
      const def = metricByKey(e.metricKey)!;
      const probe: Target = {
        id: 'probe', workspaceId: ctx.workspaceId, scope: e.scope, platform: e.platform, employeeId: e.employeeId,
        metricKey: e.metricKey, displayName: def.label, unit: def.unit, source: 'manual', calculation: '',
        periodType: query.type, startDate: p.start, endDate: p.end, baseline: null, targetValue: 1,
        ownerId: null, notes: '', createdBy: null, createdAt: '', updatedAt: '',
      };
      const ev = evaluateTarget(probe, { facts: EMPTY_FACTS, entries }, tz, now);
      return {
        metricKey: e.metricKey,
        label: def.label,
        scopeLabel: scopeLabel(e, memberName(members, e.employeeId)),
        unit: def.unit,
        value: ev.actual,
        previous: ev.previous.actual,
        entries: ev.dataPoints,
        method: AGGREGATION_LABELS[def.aggregation],
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label) || a.scopeLabel.localeCompare(b.scopeLabel));

  // --- Definitions for every metric that appears ------------------------------
  const used = new Set<string>(['content_published', 'on_time_completion_rate', ...targets.map((t) => t.metricKey), ...manualMetrics.map((m) => m.metricKey)]);
  const definitions = METRICS.filter((m) => used.has(m.key)).map((m) => ({
    key: m.key, label: m.label, unit: m.unit, source: METRIC_ORIGIN_LABELS[m.origin], definition: m.definition,
  }));

  // --- Missing-data notes -------------------------------------------------------
  const missingData: string[] = [];
  if (opts.demoMode) missingData.push('Demo mode: every figure in this report is sample data, not real results.');
  missingData.push(
    'No social accounts are connected yet (Phase 6), so no figures come live from Instagram, Facebook or YouTube. ' +
      'Audience, engagement and business figures appear only where someone entered them manually.',
  );
  missingData.push('Comment and reply figures are entered manually until the Social Inbox is connected (Phase 7).');
  for (const t of targets) {
    if (t.status === 'no_data') missingData.push(`${t.displayName} (${t.scopeLabel}): no data for its period yet.`);
  }
  if (targets.length === 0) missingData.push('No targets overlap this period.');
  missingData.push('Open and overdue task counts are as of when the report was generated, not the end of the period.');
  missingData.push(
    'Targets are reported on their own periods, which may differ from the report period. ' +
      'Manual values count in the period that contains their end date.',
  );
  if (!seesPeople) missingData.push('The per-person team breakdown is only shown to managers.');

  return {
    workspace: { id: ctx.workspaceId, name: ctx.workspaceName, timezone: tz },
    period: {
      type: query.type,
      start: p.start,
      end: p.end,
      label: `${query.type === 'week' ? 'Week' : 'Month'} of ${formatPeriod(p.start, p.end)}`,
      previousStart: prev.start,
      previousEnd: prev.end,
    },
    generatedAt: new Date(now).toISOString(),
    generatedBy: memberName(members, ctx.userId),
    demo: opts.demoMode,
    targets,
    content: {
      published: inCur.length,
      previousPublished: inPrev.length,
      byFormat: [...formats.values()].sort(
        (a, b) => a.platform.localeCompare(b.platform) || a.format.localeCompare(b.format),
      ),
    },
    team: { totals, people },
    manualMetrics,
    definitions,
    missingData,
  };
}

/** Labels used by the exports. */
export const formatLabel = (platform: keyof typeof CONTENT_PLATFORM_LABELS, format: keyof typeof CONTENT_FORMAT_LABELS) =>
  `${CONTENT_PLATFORM_LABELS[platform]} ${CONTENT_FORMAT_LABELS[format].toLowerCase()}`;

/**
 * Supabase implementation of targets and reporting (Phase 4). Every query
 * runs as the signed-in user, so the row-level security, triggers and
 * protected functions in supabase/migrations apply on top of the API's checks.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MetricEntry, MetricFacts, Target } from '@mos/shared';
import type { Actor, DataStore, TeamReportRow } from './types.ts';

type Row = Record<string, unknown>;
type TargetStore = Pick<
  DataStore,
  | 'listTargets' | 'getTarget' | 'createTarget' | 'updateTarget' | 'deleteTarget'
  | 'listEntries' | 'getEntry' | 'createEntry' | 'deleteEntry' | 'metricFacts' | 'teamReport'
>;

const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const iso = (v: unknown) => (v === null || v === undefined ? null : new Date(String(v)).toISOString());

const TARGET_COLUMNS =
  'id, workspace_id, scope, platform, employee_id, metric_key, display_name, unit, source, calculation, period_type, start_date, end_date, baseline, target_value, owner_id, notes, created_by, created_at, updated_at';
const ENTRY_COLUMNS =
  'id, workspace_id, metric_key, scope, platform, employee_id, period_start, period_end, value, note, recorded_by, created_at';

function toTarget(r: Row): Target {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    scope: r.scope as Target['scope'],
    platform: str(r.platform) as Target['platform'],
    employeeId: str(r.employee_id),
    metricKey: String(r.metric_key),
    displayName: String(r.display_name),
    unit: String(r.unit),
    source: (r.source === 'manual' ? 'manual' : 'calculated') as Target['source'],
    calculation: String(r.calculation ?? ''),
    periodType: r.period_type as Target['periodType'],
    startDate: String(r.start_date).slice(0, 10),
    endDate: String(r.end_date).slice(0, 10),
    baseline: num(r.baseline),
    targetValue: Number(r.target_value),
    ownerId: str(r.owner_id),
    notes: String(r.notes ?? ''),
    createdBy: str(r.created_by),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function toEntry(r: Row): MetricEntry {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    metricKey: String(r.metric_key),
    scope: r.scope as MetricEntry['scope'],
    platform: str(r.platform) as MetricEntry['platform'],
    employeeId: str(r.employee_id),
    periodStart: String(r.period_start).slice(0, 10),
    periodEnd: String(r.period_end).slice(0, 10),
    value: Number(r.value),
    note: String(r.note ?? ''),
    recordedBy: str(r.recorded_by),
    createdAt: String(r.created_at),
  };
}

export function createSupabaseTargets(db: (actor: Actor) => SupabaseClient): TargetStore {
  const must = <T>(res: { data: T | null; error: { message: string; code?: string } | null }): T => {
    if (res.error) throw Object.assign(new Error(res.error.message), { dbCode: res.error.code });
    return res.data as T;
  };

  return {
    async listTargets(workspaceId, actor) {
      const rows = must(
        await db(actor).from('targets').select(TARGET_COLUMNS).eq('workspace_id', workspaceId)
          .order('start_date', { ascending: false }).limit(500),
      );
      return (rows as Row[]).map(toTarget);
    },

    async getTarget(workspaceId, id, actor) {
      const row = must(await db(actor).from('targets').select(TARGET_COLUMNS).eq('workspace_id', workspaceId).eq('id', id).maybeSingle());
      return row ? toTarget(row as Row) : null;
    },

    async createTarget(workspaceId, input, actor) {
      const row = must(
        await db(actor)
          .from('targets')
          .insert({
            workspace_id: workspaceId,
            scope: input.scope,
            platform: input.platform,
            employee_id: input.employeeId,
            metric_key: input.metricKey,
            display_name: input.displayName,
            unit: input.unit,
            source: input.source,
            calculation: input.calculation,
            period_type: input.periodType,
            start_date: input.startDate,
            end_date: input.endDate,
            baseline: input.baseline,
            target_value: input.targetValue,
            owner_id: input.ownerId,
            notes: input.notes,
          })
          .select(TARGET_COLUMNS)
          .single(),
      );
      return toTarget(row as unknown as Row);
    },

    async updateTarget(target, patch, actor) {
      const cols: Row = {};
      if (patch.displayName !== undefined) cols.display_name = patch.displayName;
      if (patch.periodType !== undefined) cols.period_type = patch.periodType;
      if (patch.startDate !== undefined) cols.start_date = patch.startDate;
      if (patch.endDate !== undefined) cols.end_date = patch.endDate;
      if (patch.baseline !== undefined) cols.baseline = patch.baseline;
      if (patch.targetValue !== undefined) cols.target_value = patch.targetValue;
      if (patch.ownerId !== undefined) cols.owner_id = patch.ownerId;
      if (patch.notes !== undefined) cols.notes = patch.notes;
      const row = must(await db(actor).from('targets').update(cols).eq('id', target.id).select(TARGET_COLUMNS).single());
      return toTarget(row as unknown as Row);
    },

    async deleteTarget(target, actor) {
      must(await db(actor).from('targets').delete().eq('id', target.id));
    },

    async listEntries(workspaceId, actor) {
      const rows = must(
        await db(actor).from('metric_entries').select(ENTRY_COLUMNS).eq('workspace_id', workspaceId)
          .order('period_end', { ascending: false }).limit(5000),
      );
      return (rows as Row[]).map(toEntry);
    },

    async getEntry(workspaceId, id, actor) {
      const row = must(await db(actor).from('metric_entries').select(ENTRY_COLUMNS).eq('workspace_id', workspaceId).eq('id', id).maybeSingle());
      return row ? toEntry(row as Row) : null;
    },

    async createEntry(workspaceId, input, actor) {
      const row = must(
        await db(actor)
          .from('metric_entries')
          .insert({
            workspace_id: workspaceId,
            metric_key: input.metricKey,
            scope: input.scope,
            platform: input.platform,
            employee_id: input.employeeId,
            period_start: input.periodStart,
            period_end: input.periodEnd,
            value: input.value,
            note: input.note,
          })
          .select(ENTRY_COLUMNS)
          .single(),
      );
      return toEntry(row as unknown as Row);
    },

    async deleteEntry(entry, actor) {
      must(await db(actor).from('metric_entries').delete().eq('id', entry.id));
    },

    async metricFacts(workspaceId, window, actor) {
      const data = must(await db(actor).rpc('metric_facts', { p_workspace: workspaceId, p_from: window.from, p_to: window.to })) as {
        published?: Row[];
        completedTasks?: Row[];
      } | null;
      const facts: MetricFacts = {
        published: (data?.published ?? []).map((p) => ({
          contentId: String(p.contentId),
          platform: p.platform as MetricFacts['published'][number]['platform'],
          format: p.format as MetricFacts['published'][number]['format'],
          ownerId: str(p.ownerId),
          at: iso(p.at)!,
        })),
        completedTasks: (data?.completedTasks ?? []).map((t) => ({
          taskId: str(t.taskId),
          assigneeId: str(t.assigneeId),
          platform: String(t.platform),
          deliverable: str(t.deliverable) as MetricFacts['completedTasks'][number]['deliverable'],
          completedAt: iso(t.completedAt)!,
          dueAt: iso(t.dueAt),
          submittedAt: iso(t.submittedAt),
        })),
      };
      return facts;
    },

    async teamReport(workspaceId, window, actor) {
      const rows = must(await db(actor).rpc('team_report', { p_workspace: workspaceId, p_from: window.from, p_to: window.to })) as Row[] | null;
      return (rows ?? []).map(
        (r): TeamReportRow => ({
          userId: str(r.user_id),
          completed: Number(r.completed ?? 0),
          withDue: Number(r.with_due ?? 0),
          onTime: Number(r.on_time ?? 0),
          revisions: Number(r.revisions ?? 0),
          open: Number(r.open ?? 0),
          overdue: Number(r.overdue ?? 0),
        }),
      );
    },
  };
}

/**
 * Demo-mode targets and manual metric values (Phase 4). Sample data only:
 * every seeded target and value is labelled "(sample)". The rules match
 * supabase/migrations/20261209000001_targets_reporting.sql.
 */
import { randomUUID } from 'node:crypto';
import {
  DEMO_MEMBERSHIPS,
  DEMO_WORKSPACES,
  addDays,
  can,
  canSeeScoped,
  localDate,
  metricByKey,
  periodFor,
  type ContentItem,
  type MetricEntry,
  type MetricFacts,
  type Target,
  type Task,
  type TaskActivity,
} from '@mos/shared';
import type { Actor, DataStore, NewTarget, TeamReportRow } from './types.ts';

type TargetStore = Pick<
  DataStore,
  | 'listTargets' | 'getTarget' | 'createTarget' | 'updateTarget' | 'deleteTarget'
  | 'listEntries' | 'getEntry' | 'createEntry' | 'deleteEntry' | 'metricFacts' | 'teamReport'
>;

interface Ctx {
  tasks: () => Task[];
  activity: () => TaskActivity[];
  content: (workspaceId: string) => Promise<ContentItem[]>;
}

const MANAGERS = new Set(['super_admin', 'marketing_manager']);
const isManager = (workspaceId: string, userId: string) =>
  DEMO_MEMBERSHIPS.some((m) => m.workspaceId === workspaceId && m.userId === userId && MANAGERS.has(m.role));

function seed(): { targets: Target[]; entries: MetricEntry[] } {
  const tz = DEMO_WORKSPACES[0]!.timezone;
  const today = localDate(Date.now(), tz);
  const month = periodFor('month', today);
  const week = periodFor('week', today);
  const created = new Date(Date.now() - 10 * 86_400_000).toISOString();

  const t = (p: Partial<Target> & Pick<Target, 'id' | 'metricKey' | 'displayName' | 'targetValue'>): Target => {
    const def = metricByKey(p.metricKey)!;
    return {
      workspaceId: 'ws-simplex', scope: 'company', platform: null, employeeId: null, unit: def.unit, source: def.origin,
      calculation: def.definition, periodType: 'month', startDate: month.start, endDate: month.end, baseline: null,
      ownerId: 'u-manager', notes: '', createdBy: 'u-manager', createdAt: created, updatedAt: created, ...p,
    };
  };

  const targets: Target[] = [
    t({ id: 'tg1', metricKey: 'reels_published', displayName: 'Reels published this month (sample)', targetValue: 16 }),
    t({ id: 'tg2', metricKey: 'content_published', displayName: 'Content published this month (sample)', targetValue: 30 }),
    t({ id: 'tg3', scope: 'platform', platform: 'instagram', metricKey: 'followers_gained', displayName: 'Instagram follower growth (sample)', targetValue: 1000, ownerId: 'u-exec' }),
    t({ id: 'tg4', scope: 'platform', platform: 'instagram', metricKey: 'reach', displayName: 'Instagram reach (sample)', targetValue: 60000, ownerId: 'u-exec' }),
    t({ id: 'tg5', scope: 'platform', platform: 'youtube', metricKey: 'youtube_shorts_published', displayName: 'YouTube Shorts this month (sample)', targetValue: 8 }),
    t({ id: 'tg6', metricKey: 'first_response_time', displayName: 'First reply within 2 hours (sample)', targetValue: 2, baseline: 6, ownerId: 'u-exec',
      notes: 'Baseline is last quarter\'s average (sample).' }),
    t({ id: 'tg7', metricKey: 'leads', displayName: 'Leads from social (sample)', targetValue: 40,
      notes: 'No lead tracking is connected yet - enter leads you can trace to a source.' }),
    t({ id: 'tg8', scope: 'employee', employeeId: 'u-designer', metricKey: 'designs_completed', displayName: 'Designs completed (sample)', targetValue: 10 }),
    t({ id: 'tg9', scope: 'employee', employeeId: 'u-editor', metricKey: 'videos_edited', displayName: 'Video edits completed (sample)', targetValue: 6 }),
    t({ id: 'tg10', scope: 'employee', employeeId: 'u-exec', metricKey: 'replies_sent', displayName: 'Replies sent this week (sample)', targetValue: 120,
      periodType: 'week', startDate: week.start, endDate: week.end }),
    t({ id: 'tg11', workspaceId: 'ws-fable', metricKey: 'content_published', displayName: 'Posts this month (sample)', targetValue: 12, ownerId: 'u-admin', createdBy: 'u-admin' }),
  ];

  const entries: MetricEntry[] = [];
  const add = (p: Partial<MetricEntry> & Pick<MetricEntry, 'metricKey' | 'periodStart' | 'periodEnd' | 'value'>, recordedBy = 'u-exec') =>
    entries.push({
      id: randomUUID(), workspaceId: 'ws-simplex', scope: 'platform', platform: 'instagram', employeeId: null,
      note: 'Sample value', recordedBy, createdAt: new Date(Date.parse(`${p.periodEnd}T12:00:00Z`)).toISOString(), ...p,
    });

  // Six weeks of weekly figures, ending yesterday, so this period and the last both have data.
  const yesterday = addDays(today, -1);
  const followers = [240, 210, 265, 190, 230, 205];
  const reach = [14200, 12800, 15600, 11900, 13400, 12100];
  const frt = [2.6, 3.1, 3.4, 3.9, 4.2, 4.8];
  for (let k = 0; k < 6; k++) {
    const end = addDays(yesterday, -7 * k);
    const start = addDays(end, -6);
    add({ metricKey: 'followers_gained', periodStart: start, periodEnd: end, value: followers[k]! });
    add({ metricKey: 'reach', periodStart: start, periodEnd: end, value: reach[k]! });
    add({ metricKey: 'first_response_time', scope: 'company', platform: null, periodStart: start, periodEnd: end, value: frt[k]! });
  }
  // Replies the executive logged for herself, one entry per day so far this week.
  for (let d = week.start; d < today; d = addDays(d, 1)) {
    add({ metricKey: 'replies_sent', scope: 'employee', platform: null, employeeId: 'u-exec', periodStart: d, periodEnd: d, value: 18 });
  }
  return { targets, entries };
}

export function createDemoTargets(ctx: Ctx): TargetStore {
  const { targets, entries } = seed();
  const now = () => new Date().toISOString();
  const visible = <T extends Pick<Target, 'scope' | 'employeeId' | 'workspaceId'>>(row: T, actor: Actor) =>
    canSeeScoped(row, actor.userId, actor.role);

  return {
    async listTargets(workspaceId, actor) {
      return targets.filter((x) => x.workspaceId === workspaceId && visible(x, actor)).map((x) => ({ ...x }));
    },

    async getTarget(workspaceId, id, actor) {
      const x = targets.find((r) => r.id === id && r.workspaceId === workspaceId);
      return x && visible(x, actor) ? { ...x } : null;
    },

    async createTarget(workspaceId, input: NewTarget, actor) {
      const at = now();
      const row: Target = { ...input, id: `tg-${randomUUID().slice(0, 8)}`, workspaceId, createdBy: actor.userId, createdAt: at, updatedAt: at };
      targets.push(row);
      return { ...row };
    },

    async updateTarget(target, patch) {
      const row = targets.find((r) => r.id === target.id)!;
      Object.assign(row, patch, { updatedAt: now() });
      return { ...row };
    },

    async deleteTarget(target) {
      const i = targets.findIndex((r) => r.id === target.id);
      if (i >= 0) targets.splice(i, 1);
    },

    async listEntries(workspaceId, actor) {
      return entries.filter((e) => e.workspaceId === workspaceId && visible(e, actor)).map((e) => ({ ...e }));
    },

    async getEntry(workspaceId, id, actor) {
      const e = entries.find((r) => r.id === id && r.workspaceId === workspaceId);
      return e && visible(e, actor) ? { ...e } : null;
    },

    async createEntry(workspaceId, input, actor) {
      const row: MetricEntry = { ...input, id: randomUUID(), workspaceId, recordedBy: actor.userId, createdAt: now() };
      entries.push(row);
      return { ...row };
    },

    async deleteEntry(entry) {
      const i = entries.findIndex((r) => r.id === entry.id);
      if (i >= 0) entries.splice(i, 1);
    },

    async metricFacts(workspaceId, window, actor) {
      const from = Date.parse(window.from);
      const to = Date.parse(window.to);
      const inWindow = (iso: string | null) => !!iso && Date.parse(iso) >= from && Date.parse(iso) < to;
      const seesAll = isManager(workspaceId, actor.userId);
      const facts: MetricFacts = { published: [], completedTasks: [] };
      for (const item of await ctx.content(workspaceId)) {
        if (item.status !== 'published' || !inWindow(item.publishAt)) continue;
        for (const v of item.variants) {
          facts.published.push({ contentId: item.id, platform: v.platform, format: v.format, ownerId: item.ownerId, at: item.publishAt! });
        }
      }
      for (const task of ctx.tasks()) {
        if (task.workspaceId !== workspaceId || task.status !== 'completed' || !inWindow(task.completedAt)) continue;
        const shown = seesAll || task.assigneeId === actor.userId;
        facts.completedTasks.push({
          taskId: shown ? task.id : null, assigneeId: shown ? task.assigneeId : null, platform: task.platform,
          deliverable: task.deliverable, completedAt: task.completedAt!, dueAt: task.dueAt, submittedAt: task.submittedAt,
        });
      }
      return facts;
    },

    async teamReport(workspaceId, window, actor) {
      const from = Date.parse(window.from);
      const to = Date.parse(window.to);
      const inWindow = (iso: string | null) => !!iso && Date.parse(iso) >= from && Date.parse(iso) < to;
      const seesAll = can(actor.role, 'tasks:view_all');
      const rows = new Map<string | null, TeamReportRow>();
      const row = (userId: string | null) => {
        const key = seesAll ? userId : null;
        let r = rows.get(key);
        if (!r) rows.set(key, (r = { userId: key, completed: 0, withDue: 0, onTime: 0, revisions: 0, open: 0, overdue: 0 }));
        return r;
      };
      const tasks = ctx.tasks().filter((t) => t.workspaceId === workspaceId);
      const nowMs = Date.now();
      for (const t of tasks) {
        const r = row(t.assigneeId);
        if (t.status === 'completed' && inWindow(t.completedAt)) {
          r.completed += 1;
          if (t.dueAt && t.submittedAt) {
            r.withDue += 1;
            if (Date.parse(t.submittedAt) <= Date.parse(t.dueAt)) r.onTime += 1;
          }
        }
        if (t.status !== 'completed') r.open += 1;
        if (['assigned', 'in_progress', 'needs_revision', 'blocked'].includes(t.status) && t.dueAt && Date.parse(t.dueAt) < nowMs) r.overdue += 1;
      }
      for (const a of ctx.activity()) {
        if (a.event !== 'status_changed' || a.toStatus !== 'needs_revision' || !inWindow(a.createdAt)) continue;
        const t = tasks.find((x) => x.id === a.taskId);
        if (t) row(t.assigneeId).revisions += 1;
      }
      return [...rows.values()];
    },
  };
}

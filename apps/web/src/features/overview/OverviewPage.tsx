import { useState } from 'react';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Info, OctagonAlert } from 'lucide-react';
import { TASK_STATUS_LABELS, TASK_STATUSES, targetProgress, type TaskStatus } from '@mos/shared';
import { useSession } from '../../lib/session';
import {
  ACTIVITY,
  ALERTS,
  DEMO_TASKS,
  TARGET_PULSE,
  UPCOMING_POSTS,
  kpisFor,
  userById,
  type Alert,
  type Kpi,
  type Platform,
} from '../../lib/demo-data';
import { formatDateTime, formatNumber, relativeDay } from '../../lib/format';
import { Avatar, Badge, Card, EmptyState, PageHeader, ProgressBar, SourceTag } from '../../components/ui';
import { cn } from '../../lib/cn';

const PLATFORM_LABEL: Record<Platform | 'internal', string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  youtube: 'YouTube',
  internal: 'Internal',
};

const STATUS_TONE: Record<TaskStatus, 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info'> = {
  assigned: 'neutral',
  in_progress: 'brand',
  submitted: 'info',
  needs_revision: 'warning',
  approved: 'success',
  completed: 'success',
  blocked: 'danger',
};

function KpiCard({ kpi }: { kpi: Kpi }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-xs font-medium text-slate-500" title={kpi.hint}>
        {kpi.label}
      </p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{formatNumber(kpi.value)}</p>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        {kpi.delta !== null ? (
          <span
            className={cn(
              'inline-flex items-center gap-0.5 text-xs font-medium',
              kpi.delta >= 0 ? 'text-emerald-600' : 'text-rose-600',
            )}
          >
            {kpi.delta >= 0 ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
            {Math.abs(kpi.delta)}% vs previous
          </span>
        ) : (
          <span className="text-xs text-slate-400">{kpi.value === null ? 'Not tracked yet' : 'No comparison'}</span>
        )}
        <SourceTag source={kpi.source} />
      </div>
    </div>
  );
}

const ALERT_ICON = { danger: OctagonAlert, warning: AlertTriangle, info: Info } as const;
const ALERT_STYLE = {
  danger: 'border-rose-200 bg-rose-50 text-rose-800',
  warning: 'border-amber-200 bg-amber-50 text-amber-900',
  info: 'border-sky-200 bg-sky-50 text-sky-800',
} as const;

function AlertRow({ alert }: { alert: Alert }) {
  const Icon = ALERT_ICON[alert.tone];
  return (
    <li className={cn('flex items-start gap-2 rounded-lg border px-3 py-2 text-sm', ALERT_STYLE[alert.tone])}>
      <Icon size={16} className="mt-0.5 shrink-0" aria-hidden />
      {alert.text}
    </li>
  );
}

export function OverviewPage() {
  const { workspace, user, can, dateRange } = useSession();
  // Captured once per mount so "overdue" stays stable across re-renders.
  const [now] = useState(() => Date.now());
  if (!workspace || !user) return null;

  const kpis = kpisFor(workspace.id, dateRange);
  const allTasks = DEMO_TASKS.filter((t) => t.workspaceId === workspace.id);
  // Members see only their own tasks; managers see the whole workspace.
  const tasks = can('tasks:view_all') ? allTasks : allTasks.filter((t) => t.assigneeId === user.id);
  const openTasks = tasks.filter((t) => t.status !== 'completed');
  const overdue = openTasks.filter((t) => new Date(t.dueAt).getTime() < now);
  const posts = UPCOMING_POSTS.filter((p) => p.workspaceId === workspace.id).sort((a, b) =>
    a.publishAt.localeCompare(b.publishAt),
  );
  const targets = TARGET_PULSE[workspace.id] ?? [];
  const alerts: Alert[] = (ALERTS[workspace.id] ?? []).filter((a) => !a.requires || can(a.requires));
  if (overdue.length > 0) {
    const n = overdue.length;
    const noun = n === 1 ? 'task' : 'tasks';
    alerts.unshift({
      id: 'overdue',
      tone: 'danger',
      text: can('tasks:view_all')
        ? `${n} ${noun} in this workspace ${n === 1 ? 'is' : 'are'} overdue.`
        : `You have ${n} overdue ${noun}.`,
    });
  }
  // The overdue KPI is counted from the same task list the page shows.
  const shownKpis = kpis.map((k) => (k.key === 'overdue' ? { ...k, value: overdue.length } : k));
  const activity = ACTIVITY[workspace.id] ?? [];

  const byStatus = TASK_STATUSES.map((s) => ({ status: s, count: tasks.filter((t) => t.status === s).length })).filter(
    (s) => s.count > 0,
  );

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title={`Good to see you, ${user.name.split(' ')[0]}`}
        description={`${workspace.name} · everything that needs attention today`}
      />

      <div
        role="note"
        className="mb-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900"
      >
        These figures are <strong>sample data</strong> for layout only. Live numbers appear once social accounts are
        connected (Phase 6) and analytics sync is built (Phase 8).
      </div>

      {alerts.length > 0 && (
        <ul className="mb-6 space-y-2" aria-label="Alerts">
          {alerts.map((a) => (
            <AlertRow key={a.id} alert={a} />
          ))}
        </ul>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {shownKpis.map((k) => (
          <KpiCard key={k.key} kpi={k} />
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card
          title={can('tasks:view_all') ? 'Team workload' : 'My tasks'}
          className="lg:col-span-2"
          action={
            <span className="text-xs text-slate-500">
              {openTasks.length} open · <span className="text-rose-600">{overdue.length} overdue</span>
            </span>
          }
        >
          {tasks.length === 0 ? (
            <EmptyState title="No tasks yet">Tasks you're assigned will show up here.</EmptyState>
          ) : (
            <>
              <div className="mb-4 flex flex-wrap gap-2">
                {byStatus.map((s) => (
                  <Badge key={s.status} tone={STATUS_TONE[s.status]}>
                    {TASK_STATUS_LABELS[s.status]} · {s.count}
                  </Badge>
                ))}
              </div>
              <ul className="divide-y divide-slate-100">
                {openTasks
                  .sort((a, b) => a.dueAt.localeCompare(b.dueAt))
                  .slice(0, 6)
                  .map((t) => {
                    const assignee = userById(t.assigneeId);
                    const late = new Date(t.dueAt).getTime() < now;
                    return (
                      <li key={t.id} className="flex flex-wrap items-center gap-3 py-2.5">
                        {assignee && <Avatar initials={assignee.initials} size="sm" />}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-slate-800">{t.title}</p>
                          <p className="text-xs text-slate-500">
                            {PLATFORM_LABEL[t.platform]} · {assignee?.name ?? 'Unassigned'}
                          </p>
                        </div>
                        <Badge tone={STATUS_TONE[t.status]}>{TASK_STATUS_LABELS[t.status]}</Badge>
                        <span className={cn('w-24 text-right text-xs', late ? 'font-medium text-rose-600' : 'text-slate-500')}>
                          {relativeDay(t.dueAt)}
                        </span>
                      </li>
                    );
                  })}
              </ul>
            </>
          )}
        </Card>

        <Card title="Target pulse" action={<SourceTag source="demo" />}>
          {targets.length === 0 ? (
            <EmptyState title="No targets set">Managers can set targets in Phase 4.</EmptyState>
          ) : (
            <ul className="space-y-4">
              {targets.map((t) => {
                const pct = targetProgress(t.actual, t.target);
                return (
                  <li key={t.label}>
                    <div className="mb-1 flex justify-between gap-2 text-sm">
                      <span className="text-slate-700">{t.label}</span>
                      <span className="shrink-0 tabular-nums text-slate-500">
                        {formatNumber(t.actual)} / {formatNumber(t.target)}
                        {t.unit === '%' ? '%' : ''}
                      </span>
                    </div>
                    <ProgressBar value={pct} label={`${t.label}: ${pct ?? 0}% of target`} />
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title="Upcoming content" className="lg:col-span-2">
          {posts.length === 0 ? (
            <EmptyState title="Nothing scheduled">Planned posts will appear here once the calendar is built.</EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100">
              {posts.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-3 py-2.5">
                  <Badge tone="neutral">{PLATFORM_LABEL[p.platform]}</Badge>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-800">{p.title}</p>
                    <p className="text-xs text-slate-500">
                      {p.format} · {formatDateTime(p.publishAt)}
                    </p>
                  </div>
                  <Badge tone={p.status === 'scheduled' ? 'success' : p.status === 'approved' ? 'brand' : 'info'}>
                    {p.status === 'submitted' ? 'Awaiting approval' : p.status[0]?.toUpperCase() + p.status.slice(1)}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Recent activity">
          {activity.length === 0 ? (
            <EmptyState title="No activity yet" />
          ) : (
            <ol className="space-y-3">
              {activity.map((a) => {
                const actor = userById(a.actorId);
                return (
                  <li key={a.id} className="flex gap-2.5 text-sm">
                    {actor && <Avatar initials={actor.initials} size="sm" />}
                    <div>
                      <p className="text-slate-700">
                        <span className="font-medium text-slate-900">{actor?.name ?? 'Someone'}</span> {a.text}
                      </p>
                      <p className="text-xs text-slate-400">{relativeDay(a.at)}</p>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </Card>
      </div>
    </div>
  );
}

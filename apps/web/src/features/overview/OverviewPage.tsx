import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Info, OctagonAlert } from 'lucide-react';
import {
  TASK_PLATFORM_LABELS,
  TASK_STATUS_LABELS,
  TASK_STATUSES,
  formatMetric,
  isOpen,
  isOverdue,
} from '@mos/shared';
import { useSession } from '../../lib/session';
import { useMembers, useTasks } from '../../lib/queries';
import { useContentList } from '../../lib/content-queries';
import { useTargets } from '../../lib/target-queries';
import { OriginTag, TargetProgress, TargetStatusBadge, useScopeLabel } from '../targets/target-ui';
import { ContentStatusBadge, PlatformChips } from '../content/content-ui';
import { errorMessage } from '../../lib/api';
import {
  ACTIVITY,
  ALERTS,
  kpisFor,
  userById,
  type Alert,
  type DateRange,
  type Kpi,
} from '../../lib/demo-data';
import { formatDateTime, formatNumber, relativeDay } from '../../lib/format';
import {
  Avatar,
  Badge,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  SourceTag,
  Spinner,
  compactSelectClass,
} from '../../components/ui';
import { cn } from '../../lib/cn';
import { STATUS_TONE, memberMap } from '../tasks/task-ui';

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
  const { workspace, user, can, dateRange, setDateRange, demoMode } = useSession();
  // Captured once per mount so "overdue" stays stable across re-renders.
  const [now] = useState(() => Date.now());
  const seesTasks = can('tasks:view_own') || can('tasks:view_all');
  // The API already limits members to their own tasks; managers get the whole workspace.
  const taskQuery = useTasks({}, { enabled: seesTasks });
  const members = useMembers();
  // Real content from the planner (sample data in demo mode, labelled as such).
  const [window14] = useState(() => ({ from: new Date().toISOString(), to: new Date(Date.now() + 14 * 86_400_000).toISOString() }));
  const upcoming = useContentList(window14);
  const byId = useMemo(() => memberMap(members.data), [members.data]);
  // Target pulse: current company and platform targets (personal targets stay on the Targets page).
  const pulse = useTargets('current', { enabled: can('targets:view') });
  const scopeOf = useScopeLabel(members.data);
  if (!workspace || !user) return null;

  const kpis = kpisFor(workspace.id, dateRange);
  const tasks = taskQuery.data ?? [];
  const openTasks = tasks.filter(isOpen);
  const overdue = openTasks.filter((t) => isOverdue(t, now));
  const awaitingReview = tasks.filter((t) => t.status === 'submitted');
  const targets = pickPulse(pulse.data?.targets ?? []);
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
  // Task counts come from the same task list the page shows. In demo mode the
  // tasks are sample data; with Supabase they are real and therefore calculated.
  const taskSource = demoMode ? 'demo' : 'calculated';
  const shownKpis: Kpi[] = kpis.map((k) => {
    if (!seesTasks || !taskQuery.data) return k;
    if (k.key === 'overdue') return { ...k, value: overdue.length, source: taskSource };
    if (k.key === 'pending') return { ...k, value: awaitingReview.length, source: taskSource };
    return k;
  });
  const activity = ACTIVITY[workspace.id] ?? [];

  const byStatus = TASK_STATUSES.map((s) => ({ status: s, count: tasks.filter((t) => t.status === s).length })).filter(
    (s) => s.count > 0,
  );

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title={`Good to see you, ${user.name.split(' ')[0]}`}
        description={`${workspace.name} · everything that needs attention today`}
        actions={
          // The top bar hides the date range on phones, so offer it here instead.
          <label className="sm:hidden">
            <span className="sr-only">Date range</span>
            <select
              className={compactSelectClass}
              value={dateRange}
              onChange={(e) => setDateRange(e.target.value as DateRange)}
            >
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
              <option value="90d">Last 90 days</option>
            </select>
          </label>
        }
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

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card
          title={can('tasks:view_all') ? 'Team workload' : 'My tasks'}
          className="lg:col-span-2"
          action={
            seesTasks && taskQuery.data ? (
              <span className="flex items-center gap-3 text-xs text-slate-500">
                <span>
                  {openTasks.length} open · <span className="text-rose-600">{overdue.length} overdue</span>
                </span>
                <Link to="/tasks" className="font-medium text-brand-700 hover:underline">
                  View all
                </Link>
              </span>
            ) : undefined
          }
        >
          {!seesTasks ? (
            <EmptyState title="Task details are for the working team">
              Your role can see dashboards and reports. Team tasks are visible to the people doing the work.
            </EmptyState>
          ) : taskQuery.isLoading ? (
            <Spinner label="Loading tasks…" />
          ) : taskQuery.error ? (
            <ErrorState message={errorMessage(taskQuery.error)} onRetry={() => void taskQuery.refetch()} />
          ) : tasks.length === 0 ? (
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
                {[...openTasks]
                  .sort((a, b) => (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999'))
                  .slice(0, 6)
                  .map((t) => {
                    const assignee = t.assigneeId ? byId.get(t.assigneeId) : undefined;
                    const late = isOverdue(t, now);
                    return (
                      <li key={t.id} className="flex flex-wrap items-center gap-3 py-2.5">
                        {assignee && <Avatar initials={assignee.initials} size="sm" />}
                        <div className="min-w-0 flex-1">
                          <Link to={`/tasks/${t.id}`} className="block truncate text-sm font-medium text-slate-800 hover:text-brand-700">
                            {t.title}
                          </Link>
                          <p className="text-xs text-slate-500">
                            {TASK_PLATFORM_LABELS[t.platform]} · {assignee?.name ?? 'Unassigned'}
                          </p>
                        </div>
                        <Badge tone={STATUS_TONE[t.status]}>{TASK_STATUS_LABELS[t.status]}</Badge>
                        <span className={cn('w-24 text-right text-xs', late ? 'font-medium text-rose-600' : 'text-slate-500')}>
                          {t.dueAt ? relativeDay(t.dueAt) : 'No due date'}
                        </span>
                      </li>
                    );
                  })}
              </ul>
            </>
          )}
        </Card>

        <Card
          title="Target pulse"
          action={
            <span className="flex items-center gap-2">
              {demoMode && <SourceTag source="demo" />}
              {can('targets:view') && (
                <Link to="/targets" className="text-xs font-medium text-brand-700 hover:underline">
                  All targets
                </Link>
              )}
            </span>
          }
        >
          {!can('targets:view') ? (
            <EmptyState title="Targets aren't shared with your role" />
          ) : pulse.isPending ? (
            <Spinner label="Loading targets…" />
          ) : pulse.isError ? (
            <ErrorState message={errorMessage(pulse.error)} onRetry={() => void pulse.refetch()} />
          ) : targets.length === 0 ? (
            <EmptyState title="No targets for this period">
              {can('targets:manage') ? (
                <Link to="/targets" className="font-medium text-brand-700 hover:underline">
                  Set company or platform targets
                </Link>
              ) : (
                'Managers set company and platform targets on the Targets page.'
              )}
            </EmptyState>
          ) : (
            <ul className="space-y-4">
              {targets.map((t) => (
                <li key={t.id}>
                  <div className="mb-1 flex items-start justify-between gap-2 text-sm">
                    <Link to={`/targets/${t.id}`} className="min-w-0 text-slate-700 hover:text-brand-700 hover:underline">
                      <span className="text-slate-400">{scopeOf(t)} · </span>
                      {t.displayName}
                    </Link>
                    <span className="shrink-0 tabular-nums text-slate-500">
                      {t.evaluation.actual === null ? 'No data' : formatMetric(t.evaluation.actual, t.unit).replace(/ \S+$/, '')} /{' '}
                      {formatMetric(t.targetValue, t.unit)}
                    </span>
                  </div>
                  <TargetProgress progress={t.evaluation.progress} expected={t.evaluation.expected} label={`${t.displayName}: progress`} />
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <TargetStatusBadge status={t.evaluation.status} />
                    <OriginTag origin={t.evaluation.origin} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card
          title="Upcoming content (next 14 days)"
          className="lg:col-span-2"
          action={
            <Link to="/calendar" className="text-xs font-medium text-brand-700 hover:underline">
              Open calendar
            </Link>
          }
        >
          {upcoming.isLoading ? (
            <Spinner label="Loading content…" />
          ) : upcoming.error ? (
            <ErrorState message={errorMessage(upcoming.error)} onRetry={() => void upcoming.refetch()} />
          ) : (upcoming.data ?? []).length === 0 ? (
            <EmptyState title="Nothing planned for the next two weeks">Plan posts in Content Studio and they'll show here.</EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100">
              {(upcoming.data ?? []).slice(0, 6).map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <Link to={`/studio/${c.id}`} className="block truncate text-sm font-medium text-slate-800 hover:text-brand-700">
                      {c.title}
                    </Link>
                    <p className="text-xs text-slate-500">{formatDateTime(c.publishAt!)}</p>
                  </div>
                  <PlatformChips item={c} compact />
                  <ContentStatusBadge status={c.status} />
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Recent activity" action={<SourceTag source="demo" />}>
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

/**
 * Target pulse: actual vs target for the company and each platform.
 * Up to three company targets, then one per platform, topped up to six.
 */
function pickPulse<T extends { scope: string; platform: string | null; id: string }>(all: T[]): T[] {
  const shared = all.filter((t) => t.scope !== 'employee');
  const picked = shared.filter((t) => t.scope === 'company').slice(0, 3);
  for (const p of ['instagram', 'facebook', 'youtube']) {
    const first = shared.find((t) => t.scope === 'platform' && t.platform === p);
    if (first) picked.push(first);
  }
  for (const t of shared) if (picked.length < 6 && !picked.includes(t)) picked.push(t);
  return picked;
}

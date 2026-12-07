import { Suspense, lazy, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Info, Plus, Target as TargetIcon, PenLine } from 'lucide-react';
import {
  CONTENT_PLATFORMS,
  CONTENT_PLATFORM_LABELS,
  METRIC_CATEGORY_LABELS,
  STATUS_RULES,
  formatMetric,
  formatPeriod,
  metricByKey,
  type EvaluatedTarget,
  type Member,
} from '@mos/shared';
import { useSession } from '../../lib/session';
import { useMembers } from '../../lib/queries';
import { useCreateTarget, useRecordValue, useTargets, type TargetWhen } from '../../lib/target-queries';
import { errorMessage } from '../../lib/api';
import { Button, Card, EmptyState, ErrorState, PageHeader, Spinner, compactSelectClass } from '../../components/ui';
import { cn } from '../../lib/cn';
import { ChangeLabel, OriginTag, Sparkline, TargetProgress, TargetStatusBadge } from './target-ui';
import { TargetFormDialog } from './TargetFormDialog';
import { RecordValueDialog } from './RecordValueDialog';

const ReportsView = lazy(() => import('./ReportsView').then((m) => ({ default: m.ReportsView })));

type Tab = 'targets' | 'reports';

export function TargetsPage() {
  const { can } = useSession();
  const [params, setParams] = useSearchParams();
  const canReports = can('reports:view');
  const canTargets = can('targets:view');
  const tab: Tab = (params.get('tab') === 'reports' && canReports) || !canTargets ? 'reports' : 'targets';
  const tabs = ([canTargets && 'targets', canReports && 'reports'].filter(Boolean) as Tab[]);

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title="Targets & Reports"
        description="Company, platform and personal goals with actual vs target - and weekly or monthly reports to share."
      />
      {tabs.length > 1 && (
        <div role="tablist" aria-label="Targets and reports" className="mb-4 inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
          {tabs.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => setParams(t === 'targets' ? {} : { tab: t }, { replace: true })}
              className={cn('rounded-md px-3 py-1.5 text-sm font-medium', tab === t ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-100')}
            >
              {t === 'targets' ? 'Targets' : 'Reports'}
            </button>
          ))}
        </div>
      )}
      {tab === 'targets' ? (
        <TargetsTab />
      ) : (
        <Suspense fallback={<Spinner label="Loading report…" />}>
          <ReportsView />
        </Suspense>
      )}
    </div>
  );
}

const WHEN_LABELS: Record<TargetWhen, string> = { current: 'Current', upcoming: 'Upcoming', ended: 'Ended', all: 'All periods' };

function TargetsTab() {
  const { can, user, role } = useSession();
  const [params, setParams] = useSearchParams();
  const when = (['current', 'upcoming', 'ended', 'all'] as const).find((w) => w === params.get('when')) ?? 'current';
  const list = useTargets(when);
  const members = useMembers();
  const create = useCreateTarget();
  const record = useRecordValue();
  const [creating, setCreating] = useState(false);
  const [recording, setRecording] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const canManage = can('targets:manage');
  const canRecordAny = !!role && role !== 'viewer';
  const targets = useMemo(() => list.data?.targets ?? [], [list.data]);
  const today = list.data?.today ?? new Date().toISOString().slice(0, 10);

  const groups = useMemo(() => {
    const out: Array<{ key: string; title: string; items: EvaluatedTarget[] }> = [];
    const company = targets.filter((t) => t.scope === 'company');
    if (company.length) out.push({ key: 'company', title: 'Company', items: company });
    for (const p of CONTENT_PLATFORMS) {
      const items = targets.filter((t) => t.scope === 'platform' && t.platform === p);
      if (items.length) out.push({ key: p, title: CONTENT_PLATFORM_LABELS[p], items });
    }
    const people = targets.filter((t) => t.scope === 'employee');
    if (people.length) out.push({ key: 'employee', title: canManage ? 'Team members' : 'My targets', items: people });
    return out;
  }, [targets, canManage]);

  const setWhen = (w: TargetWhen) => {
    const next = new URLSearchParams(params);
    if (w === 'current') next.delete('when');
    else next.set('when', w);
    setParams(next, { replace: true });
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <span>Show</span>
          <select aria-label="Which targets" className={compactSelectClass} value={when} onChange={(e) => setWhen(e.target.value as TargetWhen)}>
            {(Object.keys(WHEN_LABELS) as TargetWhen[]).map((w) => (
              <option key={w} value={w}>
                {WHEN_LABELS[w]}
              </option>
            ))}
          </select>
        </label>
        <div className="ml-auto flex flex-wrap gap-2">
          {canRecordAny && (
            <Button variant="secondary" onClick={() => setRecording(true)}>
              <PenLine size={16} aria-hidden /> Record a value
            </Button>
          )}
          {canManage && (
            <Button onClick={() => setCreating(true)}>
              <Plus size={16} aria-hidden /> New target
            </Button>
          )}
        </div>
      </div>
      {notice && (
        <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {notice}
        </p>
      )}

      <details className="mb-4 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
        <summary className="flex cursor-pointer items-center gap-2 font-medium text-slate-800">
          <Info size={15} aria-hidden /> How progress and status are worked out
        </summary>
        <p className="mt-2">{STATUS_RULES}</p>
        <p className="mt-2">
          <strong className="font-medium text-slate-800">Calculated</strong> values are counted from content and tasks in MARKETING OS.{' '}
          <strong className="font-medium text-slate-800">Entered manually</strong> values were typed in by the team - live figures from
          Instagram, Facebook and YouTube arrive once accounts are connected (Phase 6).
        </p>
      </details>

      {list.isPending ? (
        <Spinner label="Loading targets…" />
      ) : list.isError ? (
        <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
      ) : targets.length === 0 ? (
        <Card>
          <EmptyState icon={<TargetIcon size={28} />} title={when === 'current' ? 'No targets for this period' : `No ${WHEN_LABELS[when].toLowerCase()} targets`}>
            {canManage
              ? 'Set company, platform or personal targets - for example reels per month, follower growth or first-reply time.'
              : 'Your manager hasn\'t set any targets for this period yet.'}
            {canManage && (
              <div className="mt-3">
                <Button onClick={() => setCreating(true)}>
                  <Plus size={16} aria-hidden /> New target
                </Button>
              </div>
            )}
          </EmptyState>
        </Card>
      ) : (
        <div className="space-y-6">
          {groups.map((g) => (
            <section key={g.key} aria-labelledby={`grp-${g.key}`}>
              <h2 id={`grp-${g.key}`} className="mb-2 text-sm font-semibold text-slate-700">
                {g.title} <span className="font-normal text-slate-400">({g.items.length})</span>
              </h2>
              <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {g.items.map((t) => (
                  <li key={t.id} className="min-w-0">
                    <TargetCard target={t} members={members.data ?? []} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {creating && (
        <TargetFormDialog
          members={members.data ?? []}
          today={today}
          onClose={() => setCreating(false)}
          onSubmit={async (input) => {
            await create.mutateAsync(input);
            setNotice(`Target "${input.displayName}" created.`);
          }}
        />
      )}
      {recording && user && role && (
        <RecordValueDialog
          members={members.data ?? []}
          userId={user.id}
          role={role}
          today={today}
          onClose={() => setRecording(false)}
          onSubmit={async (input) => {
            await record.mutateAsync(input);
            setNotice(`Saved ${formatMetric(input.value, metricByKey(input.metricKey)?.unit ?? '')} for ${metricByKey(input.metricKey)?.label ?? 'the metric'}.`);
          }}
        />
      )}
    </>
  );
}

export function TargetCard({ target, members }: { target: EvaluatedTarget; members: Member[] }) {
  const ev = target.evaluation;
  const def = metricByKey(target.metricKey);
  const person = members.find((m) => m.userId === target.employeeId);
  return (
    <Link
      to={`/targets/${target.id}`}
      className="block h-full rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition-colors hover:border-brand-300 focus-visible:outline-2 focus-visible:outline-brand-600"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium text-slate-900">{target.displayName}</p>
          <p className="truncate text-xs text-slate-500">
            {person ? `${person.name} · ` : ''}
            {def ? METRIC_CATEGORY_LABELS[def.category] : 'Metric'} · {formatPeriod(target.startDate, target.endDate)}
          </p>
        </div>
        <TargetStatusBadge status={ev.status} />
      </div>
      <div className="mt-3 flex items-end justify-between gap-2">
        <p className="text-sm text-slate-600">
          <span className="text-xl font-semibold text-slate-900">{ev.actual === null ? '-' : formatMetric(ev.actual, target.unit).replace(/ \S+$/, '')}</span>
          <span className="ml-1">/ {formatMetric(target.targetValue, target.unit)}</span>
        </p>
        <span className="text-brand-600">
          <Sparkline points={ev.trend} target={target.targetValue} />
        </span>
      </div>
      <div className="mt-2">
        <TargetProgress progress={ev.progress} expected={ev.expected} label={`${target.displayName}: progress`} />
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-slate-500">{ev.progress === null ? (ev.note ?? 'No data yet') : `${ev.progress}% of target`}</span>
        <OriginTag origin={ev.origin} />
      </div>
      <div className="mt-1">
        <ChangeLabel change={ev.change} unit={target.unit} previous={ev.previous.actual} />
      </div>
    </Link>
  );
}

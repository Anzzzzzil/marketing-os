import {
  TARGET_STATUS_LABELS,
  formatMetric,
  scopeLabel,
  type MetricOrigin,
  type Member,
  type Target,
  type TargetStatus,
  type TrendPoint,
} from '@mos/shared';
import { Badge, SourceTag } from '../../components/ui';
import { cn } from '../../lib/cn';

const STATUS_TONE: Record<TargetStatus, Parameters<typeof Badge>[0]['tone']> = {
  upcoming: 'neutral',
  no_data: 'neutral',
  on_track: 'success',
  at_risk: 'warning',
  behind: 'danger',
  achieved: 'success',
  missed: 'danger',
};

export function TargetStatusBadge({ status }: { status: TargetStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{TARGET_STATUS_LABELS[status]}</Badge>;
}

/** Calculated vs entered manually - shown next to every value. */
export function OriginTag({ origin }: { origin: MetricOrigin }) {
  return <SourceTag source={origin === 'manual' ? 'manual' : 'calculated'} />;
}

export function useScopeLabel(members: Member[] | undefined) {
  return (t: Pick<Target, 'scope' | 'platform' | 'employeeId'>) =>
    scopeLabel(t, members?.find((m) => m.userId === t.employeeId)?.name);
}

/** Progress bar (capped at 100) with a marker for where the period's pace says it should be. */
export function TargetProgress({ progress, expected, label }: { progress: number | null; expected: number | null; label: string }) {
  const pct = Math.min(100, progress ?? 0);
  const tone = progress === null ? 'bg-slate-300' : progress >= 100 ? 'bg-emerald-500' : expected !== null && progress < expected - 25 ? 'bg-rose-500' : expected !== null && progress < expected - 10 ? 'bg-amber-500' : 'bg-brand-500';
  return (
    <div className="relative">
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress === null ? undefined : Math.min(progress, 100)}
        aria-valuetext={progress === null ? 'No data' : `${progress}% of target${expected !== null ? `, ${expected}% of the period has passed` : ''}`}
        className="h-2 w-full overflow-hidden rounded-full bg-slate-100"
      >
        <div className={cn('h-full rounded-full transition-all', tone)} style={{ width: `${pct}%` }} />
      </div>
      {expected !== null && expected > 0 && expected < 100 && (
        <span
          aria-hidden
          title={`${expected}% of the period has passed`}
          className="absolute -top-1 h-4 w-0.5 rounded bg-slate-500"
          style={{ left: `calc(${expected}% - 1px)` }}
        />
      )}
    </div>
  );
}

/** "+3 reels vs previous period" - or a plain note when there is nothing to compare. */
export function ChangeLabel({ change, unit, previous }: { change: number | null; unit: string; previous: number | null }) {
  if (previous === null) return <span className="text-xs text-slate-400">No data for the previous period</span>;
  if (change === null) return <span className="text-xs text-slate-500">Previous period: {formatMetric(previous, unit)}</span>;
  const sign = change > 0 ? '+' : change < 0 ? '−' : '±';
  return (
    <span className="text-xs text-slate-500">
      <span className="font-medium text-slate-700">
        {sign}
        {formatMetric(Math.abs(change), unit)}
      </span>{' '}
      vs previous period ({formatMetric(previous, unit)})
    </span>
  );
}

/** Small line chart of the trend so far; purely visual (values are listed elsewhere). */
export function Sparkline({ points, target, className }: { points: TrendPoint[]; target?: number; className?: string }) {
  const values = points.map((p) => p.value).filter((v): v is number => v !== null);
  if (values.length < 2) return null;
  const w = 120;
  const h = 32;
  const max = Math.max(...values, target ?? 0, 1);
  const min = Math.min(...values, 0);
  const x = (i: number) => (i / (points.length - 1)) * w;
  const y = (v: number) => h - 2 - ((v - min) / (max - min || 1)) * (h - 4);
  let d = '';
  points.forEach((p, i) => {
    if (p.value === null) return;
    d += `${d ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`;
  });
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={cn('h-8 w-28', className)} aria-hidden>
      <path d={d} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/** Larger chart for the target page: trend so far against the target line. */
export function TrendChart({ points, target, unit, direction }: { points: TrendPoint[]; target: number; unit: string; direction: 'increase' | 'decrease' }) {
  const known = points.filter((p): p is { date: string; value: number } => p.value !== null);
  if (known.length === 0) return <p className="py-6 text-center text-sm text-slate-500">No values yet for this period.</p>;
  const w = 600;
  const h = 180;
  const pad = { l: 8, r: 8, t: 12, b: 22 };
  const max = Math.max(...known.map((p) => p.value), target) * 1.1 || 1;
  const x = (i: number) => pad.l + (points.length === 1 ? (w - pad.l - pad.r) / 2 : (i / (points.length - 1)) * (w - pad.l - pad.r));
  const y = (v: number) => pad.t + (1 - v / max) * (h - pad.t - pad.b);
  let d = '';
  points.forEach((p, i) => {
    if (p.value !== null) d += `${d ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`;
  });
  const last = points.reduce((acc, p, i) => (p.value !== null ? i : acc), -1);
  const fmt = (dt: string) => new Date(`${dt}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return (
    <figure>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-44 w-full" role="img" aria-label={`Trend so far, latest ${formatMetric(points[last]?.value ?? null, unit)} against a target of ${formatMetric(target, unit)}`}>
        <line x1={pad.l} x2={w - pad.r} y1={y(target)} y2={y(target)} stroke="#94a3b8" strokeDasharray="4 4" />
        <text x={w - pad.r} y={y(target) - 4} textAnchor="end" className="fill-slate-500 text-[11px]">
          Target {formatMetric(target, unit)}
        </text>
        <path d={d} fill="none" stroke="#2563eb" strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" />
        {last >= 0 && <circle cx={x(last)} cy={y(points[last]!.value!)} r={3.5} fill="#2563eb" />}
        <text x={pad.l} y={h - 6} className="fill-slate-500 text-[11px]">
          {fmt(points[0]!.date)}
        </text>
        <text x={w - pad.r} y={h - 6} textAnchor="end" className="fill-slate-500 text-[11px]">
          {fmt(points[points.length - 1]!.date)}
        </text>
      </svg>
      <figcaption className="mt-1 text-xs text-slate-500">
        {direction === 'decrease' ? 'Lower is better. ' : ''}Dashed line: the target. Values are cumulative for counts and sums.
      </figcaption>
    </figure>
  );
}

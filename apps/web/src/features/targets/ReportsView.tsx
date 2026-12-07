import { useState } from 'react';
import { ChevronLeft, ChevronRight, Download, FileText } from 'lucide-react';
import {
  CONTENT_FORMAT_LABELS,
  CONTENT_PLATFORM_LABELS,
  METRIC_ORIGIN_LABELS,
  addDays,
  formatMetric,
  formatPeriod,
  localDate,
  periodFor,
  type MarketingReport,
  type ReportTeamRow,
  type ReportType,
} from '@mos/shared';
import { useSession } from '../../lib/session';
import { useDownloadReport, useReport } from '../../lib/target-queries';
import { errorMessage } from '../../lib/api';
import { Badge, Button, Card, ErrorState, Spinner } from '../../components/ui';
import { cn } from '../../lib/cn';
import { OriginTag, TargetStatusBadge } from './target-ui';

const pct = (n: number | null) => (n === null ? '-' : `${n}%`);
const change = (now: number, before: number) => {
  const d = now - before;
  return d === 0 ? 'same as before' : `${d > 0 ? '+' : '−'}${Math.abs(d)} vs previous`;
};

export function ReportsView() {
  const { workspace } = useSession();
  // Captured once per visit so the period doesn't shift during a render.
  const [today] = useState(() => localDate(Date.now(), workspace?.timezone ?? 'Asia/Kolkata'));
  const [type, setType] = useState<ReportType>('month');
  const [date, setDate] = useState(today);
  const report = useReport(type, date);
  const download = useDownloadReport();
  const [downloaded, setDownloaded] = useState<string | null>(null);
  const period = periodFor(type, date);
  const isCurrent = today >= period.start && today <= period.end;

  const move = (dir: -1 | 1) => setDate(dir < 0 ? addDays(period.start, -1) : addDays(period.end, 1));
  const get = async (format: 'csv' | 'pdf') => {
    setDownloaded(null);
    try {
      const name = await download.mutateAsync({ type, date, format });
      setDownloaded(`Downloaded ${name}.`);
    } catch {
      /* shown below */
    }
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Report period" className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
          {(['week', 'month'] as const).map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={type === t}
              onClick={() => setType(t)}
              className={cn('rounded-md px-3 py-1.5 text-sm font-medium', type === t ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-100')}
            >
              {t === 'week' ? 'Weekly' : 'Monthly'}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <Button variant="secondary" className="px-2" aria-label={`Previous ${type}`} onClick={() => move(-1)}>
            <ChevronLeft size={16} aria-hidden />
          </Button>
          <span className="min-w-40 px-2 text-center text-sm font-medium text-slate-800" aria-live="polite">
            {formatPeriod(period.start, period.end)}
          </span>
          <Button variant="secondary" className="px-2" aria-label={`Next ${type}`} onClick={() => move(1)}>
            <ChevronRight size={16} aria-hidden />
          </Button>
          {!isCurrent && (
            <Button variant="ghost" onClick={() => setDate(today)}>
              This {type}
            </Button>
          )}
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button variant="secondary" disabled={download.isPending || !report.data} onClick={() => void get('csv')}>
            <Download size={16} aria-hidden /> Download CSV
          </Button>
          <Button disabled={download.isPending || !report.data} onClick={() => void get('pdf')}>
            <FileText size={16} aria-hidden /> Download PDF
          </Button>
        </div>
      </div>
      {download.isError && (
        <p role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {errorMessage(download.error)}
        </p>
      )}
      {downloaded && (
        <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {downloaded}
        </p>
      )}

      {report.isPending ? (
        <Spinner label="Building report…" />
      ) : report.isError ? (
        <ErrorState message={errorMessage(report.error)} onRetry={() => void report.refetch()} />
      ) : (
        <ReportBody report={report.data} />
      )}
    </>
  );
}

function ReportBody({ report: r }: { report: MarketingReport }) {
  const statusCounts = r.targets.reduce<Record<string, number>>((acc, t) => ({ ...acc, [t.status]: (acc[t.status] ?? 0) + 1 }), {});
  return (
    <div className="space-y-6">
      {r.demo && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Demo mode: every figure in this report is sample data.
        </p>
      )}
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Summary">
        <Tile label="Content published" value={String(r.content.published)} hint={change(r.content.published, r.content.previousPublished)} />
        <Tile label="Tasks completed" value={String(r.team.totals.completed)} hint={`${r.team.totals.revisions} revision${r.team.totals.revisions === 1 ? '' : 's'} requested`} />
        <Tile label="On-time rate" value={pct(r.team.totals.onTimeRate)} hint={`${r.team.totals.onTime} of ${r.team.totals.withDue} with a due date`} />
        <Tile
          label="Targets"
          value={String(r.targets.length)}
          hint={r.targets.length ? `${statusCounts.achieved ?? 0} achieved · ${statusCounts.on_track ?? 0} on track · ${(statusCounts.at_risk ?? 0) + (statusCounts.behind ?? 0)} need attention` : 'None in this period'}
        />
      </ul>
      <p className="-mt-3 text-xs text-slate-500">
        Compared with {formatPeriod(r.period.previousStart, r.period.previousEnd)}. Counts are shown side by side - never combined into one score.
      </p>

      <Card title="Targets">
        {r.targets.length === 0 ? (
          <p className="text-sm text-slate-500">No targets overlap this period.</p>
        ) : (
          <div className="-mx-4 overflow-x-auto px-4">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="text-xs text-slate-500">
                <tr>
                  <th scope="col" className="py-2 pr-3 font-medium">Target</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Period</th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">Actual / target</th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">Progress</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Status</th>
                  <th scope="col" className="py-2 font-medium">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {r.targets.map((t) => (
                  <tr key={t.id}>
                    <td className="py-2 pr-3">
                      <p className="font-medium text-slate-900">{t.displayName}</p>
                      <p className="text-xs text-slate-500">{t.scopeLabel}</p>
                    </td>
                    <td className="py-2 pr-3 text-xs whitespace-nowrap text-slate-600">{formatPeriod(t.startDate, t.endDate)}</td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap">
                      {formatMetric(t.actual, t.unit)} <span className="text-slate-400">/ {formatMetric(t.targetValue, t.unit)}</span>
                    </td>
                    <td className="py-2 pr-3 text-right">{pct(t.progress)}</td>
                    <td className="py-2 pr-3"><TargetStatusBadge status={t.status} /></td>
                    <td className="py-2"><OriginTag origin={t.source} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card title="Content published" action={<Badge>Calculated</Badge>}>
          {r.content.byFormat.length === 0 ? (
            <p className="text-sm text-slate-500">Nothing was marked Published in this period or the one before.</p>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-slate-500">
                <tr>
                  <th scope="col" className="py-2 font-medium">Platform and format</th>
                  <th scope="col" className="py-2 text-right font-medium">This period</th>
                  <th scope="col" className="py-2 text-right font-medium">Previous</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {r.content.byFormat.map((f) => (
                  <tr key={`${f.platform}-${f.format}`}>
                    <td className="py-2">{CONTENT_PLATFORM_LABELS[f.platform]} {CONTENT_FORMAT_LABELS[f.format].toLowerCase()}</td>
                    <td className="py-2 text-right">{f.count}</td>
                    <td className="py-2 text-right text-slate-500">{f.previous}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <Card title="Team" action={<Badge>Calculated</Badge>}>
          <TeamTable people={r.team.people} totals={r.team.totals} />
          <p className="mt-2 text-xs text-slate-500">
            Separate measures listed by name, not a ranking. On time = first submitted by the due date. Open and overdue are as of now.
          </p>
        </Card>
      </div>

      <Card title="Manually entered metrics">
        {r.manualMetrics.length === 0 ? (
          <p className="text-sm text-slate-500">No values were entered for this period or the one before.</p>
        ) : (
          <div className="-mx-4 overflow-x-auto px-4">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="text-xs text-slate-500">
                <tr>
                  <th scope="col" className="py-2 pr-3 font-medium">Metric</th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">This period</th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">Previous</th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">Entries</th>
                  <th scope="col" className="py-2 font-medium">Method</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {r.manualMetrics.map((m) => (
                  <tr key={`${m.metricKey}-${m.scopeLabel}`}>
                    <td className="py-2 pr-3">
                      <p className="font-medium text-slate-900">{m.label}</p>
                      <p className="text-xs text-slate-500">{m.scopeLabel}</p>
                    </td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap">{formatMetric(m.value, m.unit)}</td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap text-slate-500">{formatMetric(m.previous, m.unit)}</td>
                    <td className="py-2 pr-3 text-right">{m.entries}</td>
                    <td className="py-2 text-xs text-slate-600">{m.method}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Missing data and notes">
        <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
          {r.missingData.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      </Card>

      <Card title="Metric definitions">
        <dl className="space-y-3 text-sm">
          {r.definitions.map((d) => (
            <div key={d.key}>
              <dt className="font-medium text-slate-900">
                {d.label} <span className="font-normal text-slate-500">({d.unit} · {d.source.toLowerCase()})</span>
              </dt>
              <dd className="text-slate-600">{d.definition}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <p className="text-xs text-slate-400">
        Generated {new Date(r.generatedAt).toLocaleString('en-GB', { timeZone: r.workspace.timezone })} ({r.workspace.timezone}) for {r.generatedBy}.{' '}
        {Object.values(METRIC_ORIGIN_LABELS).join(' and ')} values are labelled throughout.
      </p>
    </div>
  );
}

function Tile({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <li className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-slate-900">{value}</p>
      <p className="mt-1 text-xs text-slate-500">{hint}</p>
    </li>
  );
}

function TeamTable({ people, totals }: { people: Array<ReportTeamRow & { name: string; userId: string | null }> | null; totals: ReportTeamRow }) {
  const rows = [...(people ?? []).map((p) => ({ key: p.userId ?? 'unassigned', name: p.name, row: p as ReportTeamRow })), { key: 'all', name: 'Whole team', row: totals }];
  return (
    <div className="-mx-4 overflow-x-auto px-4">
      <table className="w-full min-w-[420px] text-left text-sm">
        <thead className="text-xs text-slate-500">
          <tr>
            <th scope="col" className="py-2 pr-2 font-medium">Person</th>
            <th scope="col" className="py-2 pr-2 text-right font-medium">Completed</th>
            <th scope="col" className="py-2 pr-2 text-right font-medium">On time</th>
            <th scope="col" className="py-2 pr-2 text-right font-medium">Revisions</th>
            <th scope="col" className="py-2 pr-2 text-right font-medium">Open</th>
            <th scope="col" className="py-2 text-right font-medium">Overdue</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map(({ key, name, row }) => (
            <tr key={key} className={key === 'all' ? 'font-medium' : undefined}>
              <td className="py-2 pr-2">{name}</td>
              <td className="py-2 pr-2 text-right">{row.completed}</td>
              <td className="py-2 pr-2 text-right">{pct(row.onTimeRate)}</td>
              <td className="py-2 pr-2 text-right">{row.revisions}</td>
              <td className="py-2 pr-2 text-right">{row.open}</td>
              <td className="py-2 text-right">{row.overdue}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {people === null && <p className="mt-2 text-xs text-slate-500">The per-person breakdown is only shown to managers.</p>}
    </div>
  );
}

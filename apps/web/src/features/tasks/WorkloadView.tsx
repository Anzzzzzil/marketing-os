import { useState } from 'react';
import { Info } from 'lucide-react';
import { ROLE_LABELS, type Member } from '@mos/shared';
import { Avatar, Card, EmptyState, ErrorState, Spinner, compactSelectClass } from '../../components/ui';
import { useWorkload } from '../../lib/queries';
import { errorMessage } from '../../lib/api';
import { cn } from '../../lib/cn';

const PERIODS = [7, 30, 90] as const;

/**
 * Per-person workload. Shows several separate measures side by side and
 * deliberately no combined score or ranking (blueprint section 6).
 */
export function WorkloadView({ members }: { members: Map<string, Member> }) {
  const [days, setDays] = useState<number>(30);
  const { data, isLoading, error, refetch } = useWorkload(days);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex max-w-2xl items-start gap-2 text-sm text-slate-600">
          <Info size={16} className="mt-0.5 shrink-0 text-slate-400" aria-hidden />
          Use this to balance work, not to rank people. Task counts don't reflect size or difficulty - check planned hours
          and context before drawing conclusions.
        </p>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          Completed in
          <select className={compactSelectClass} value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {PERIODS.map((d) => (
              <option key={d} value={d}>
                last {d} days
              </option>
            ))}
          </select>
        </label>
      </div>

      {isLoading && <Spinner />}
      {error && <ErrorState message={errorMessage(error)} onRetry={() => void refetch()} />}
      {data && data.rows.length === 0 && <EmptyState title="No team members yet" />}
      {data && data.rows.length > 0 && (
        <Card>
          {data.unassigned > 0 && (
            <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {data.unassigned} open {data.unassigned === 1 ? 'task has' : 'tasks have'} no assignee.
            </p>
          )}
          <div className="relative -mx-4 overflow-x-auto px-4">
            <table className="w-full min-w-[42rem] text-left text-sm">
              <thead className="text-xs text-slate-500">
                <tr>
                  <th scope="col" className="py-2 pr-3 font-medium">Team member</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Open</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Overdue</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">In review</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Blocked</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium" title="Planned hours on open tasks">Planned hrs</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Completed</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium" title="Completed tasks first submitted by the due date">On time</th>
                  <th scope="col" className="py-2 pl-2 text-right font-medium">Revisions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {data.rows.map((r) => {
                  const m = members.get(r.userId);
                  return (
                    <tr key={r.userId}>
                      <th scope="row" className="py-2.5 pr-3 text-left font-normal">
                        <span className="flex items-center gap-2">
                          {m && <Avatar initials={m.initials} size="sm" />}
                          <span>
                            <span className="block font-medium text-slate-800">{m?.name ?? 'Team member'}</span>
                            {m && <span className="block text-xs text-slate-500">{ROLE_LABELS[m.role]}</span>}
                          </span>
                        </span>
                      </th>
                      <td className="px-2 text-right">{r.open}</td>
                      <td className={cn('px-2 text-right', r.overdue > 0 && 'font-semibold text-rose-600')}>{r.overdue}</td>
                      <td className="px-2 text-right">{r.awaitingReview}</td>
                      <td className={cn('px-2 text-right', r.blocked > 0 && 'text-amber-700')}>{r.blocked}</td>
                      <td className="px-2 text-right">{r.plannedHoursOpen || '-'}</td>
                      <td className="px-2 text-right">{r.completed}</td>
                      <td className="px-2 text-right">{r.onTimeRate === null ? '-' : `${r.onTimeRate}%`}</td>
                      <td className="pl-2 text-right">{r.revisions}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-slate-500">
            On time = completed tasks whose first submission was on or before the due date. Revisions count every change
            request, including on open tasks. All values are calculated from tasks in this workspace.
          </p>
        </Card>
      )}
    </div>
  );
}

import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, CopyPlus, Pencil, PenLine, Trash2 } from 'lucide-react';
import {
  AGGREGATION_LABELS,
  METRIC_CATEGORY_LABELS,
  PERIOD_TYPE_LABELS,
  formatMetric,
  formatPeriod,
  localDate,
  metricByKey,
  type MetricEntry,
} from '@mos/shared';
import { useSession } from '../../lib/session';
import { useMembers } from '../../lib/queries';
import {
  useCopyTargetToNextPeriod,
  useDeleteTarget,
  useDeleteValue,
  useRecordValue,
  useTarget,
  useUpdateTarget,
} from '../../lib/target-queries';
import { errorMessage } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { Badge, Button, Card, EmptyState, ErrorState, Spinner } from '../../components/ui';
import { Modal } from '../../components/ui/Modal';
import { ChangeLabel, OriginTag, TargetProgress, TargetStatusBadge, TrendChart, useScopeLabel } from './target-ui';
import { TargetFormDialog } from './TargetFormDialog';
import { RecordValueDialog } from './RecordValueDialog';

export function TargetDetailPage() {
  const { targetId = '' } = useParams();
  const navigate = useNavigate();
  const { user, role, workspace } = useSession();
  const detail = useTarget(targetId);
  const members = useMembers();
  const update = useUpdateTarget(targetId);
  const copy = useCopyTargetToNextPeriod();
  const remove = useDeleteTarget();
  const record = useRecordValue();
  const removeValue = useDeleteValue();
  const scopeOf = useScopeLabel(members.data);
  const [editing, setEditing] = useState(false);
  const [recording, setRecording] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [today] = useState(() => localDate(Date.now(), workspace?.timezone ?? 'Asia/Kolkata'));

  if (detail.isPending) return <Spinner label="Loading target…" />;
  if (detail.isError) {
    return (
      <div className="mx-auto max-w-5xl">
        <BackLink />
        <ErrorState message={errorMessage(detail.error)} onRetry={() => void detail.refetch()} />
      </div>
    );
  }

  const { target, entries, canRecord, canManage } = detail.data;
  const ev = target.evaluation;
  const def = metricByKey(target.metricKey);
  const nameOf = (id: string | null) => members.data?.find((m) => m.userId === id)?.name ?? (id ? 'Former member' : 'No owner');
  const canRemoveValue = (e: MetricEntry) => canManage || (e.recordedBy === user?.id && role !== 'viewer');
  const inPeriod = entries.filter((e) => e.periodEnd >= target.startDate);
  const earlier = entries.filter((e) => e.periodEnd < target.startDate);

  async function act(fn: () => Promise<unknown>, message: string) {
    setActionError(null);
    try {
      await fn();
      setNotice(message);
    } catch (err) {
      setActionError(errorMessage(err));
    }
  }

  return (
    <div className="mx-auto max-w-5xl">
      <BackLink />
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-slate-900">{target.displayName}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-500">
            <TargetStatusBadge status={ev.status} />
            <Badge>{scopeOf(target)}</Badge>
            <OriginTag origin={ev.origin} />
            <span>
              {PERIOD_TYPE_LABELS[target.periodType]} · {formatPeriod(target.startDate, target.endDate)}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {canRecord && (
            <Button onClick={() => setRecording(true)}>
              <PenLine size={16} aria-hidden /> Record a value
            </Button>
          )}
          {canManage && (
            <>
              <Button variant="secondary" onClick={() => setEditing(true)}>
                <Pencil size={16} aria-hidden /> Edit
              </Button>
              <Button
                variant="secondary"
                disabled={copy.isPending}
                onClick={() =>
                  void act(async () => {
                    const next = await copy.mutateAsync(target.id);
                    navigate(`/targets/${next.id}`);
                  }, 'Copied to the next period.')
                }
              >
                <CopyPlus size={16} aria-hidden /> Copy to next period
              </Button>
              <Button variant="ghost" className="text-rose-700 hover:bg-rose-50" onClick={() => setConfirmDelete(true)}>
                <Trash2 size={16} aria-hidden /> Delete
              </Button>
            </>
          )}
        </div>
      </div>
      {notice && (
        <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {notice}
        </p>
      )}
      {actionError && (
        <p role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {actionError}
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <Card title="Actual vs target">
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <Stat label="Actual" value={formatMetric(ev.actual, target.unit)} />
              <Stat label="Target" value={formatMetric(target.targetValue, target.unit)} />
              <Stat label="Progress" value={ev.progress === null ? '-' : `${ev.progress}%`} />
              <Stat label="Baseline" value={target.baseline === null ? 'Not set' : formatMetric(target.baseline, target.unit)} />
            </dl>
            <div className="mt-4">
              <TargetProgress progress={ev.progress} expected={ev.expected} label={`${target.displayName}: progress`} />
              <p className="mt-2 text-xs text-slate-500">
                {ev.expected !== null ? `${ev.expected}% of the period has passed (the grey marker). ` : ''}
                {ev.note ?? ''}
              </p>
            </div>
            <div className="mt-3 border-t border-slate-100 pt-3">
              <ChangeLabel change={ev.change} unit={target.unit} previous={ev.previous.actual} />
              <p className="text-xs text-slate-400">Previous period: {formatPeriod(ev.previous.start, ev.previous.end)}</p>
            </div>
          </Card>

          <Card title="Trend this period">
            <TrendChart points={ev.trend} target={target.targetValue} unit={target.unit} direction={def?.direction ?? 'increase'} />
          </Card>

          {target.source === 'manual' && (
            <Card
              title="Values entered"
              action={canRecord ? (
                <Button variant="secondary" className="px-2 py-1 text-xs" onClick={() => setRecording(true)}>
                  <PenLine size={14} aria-hidden /> Add
                </Button>
              ) : undefined}
            >
              {entries.length === 0 ? (
                <EmptyState title="No values yet">
                  {canRecord ? 'Record the first value from your platform insights or records.' : 'Values appear here once the team records them.'}
                </EmptyState>
              ) : (
                <div className="space-y-4">
                  <EntryList title="This period" entries={inPeriod} unit={target.unit} nameOf={nameOf} canRemove={canRemoveValue}
                    onRemove={(e) => void act(() => removeValue.mutateAsync(e.id), 'Value removed.')} />
                  {earlier.length > 0 && (
                    <EntryList title="Previous period" entries={earlier} unit={target.unit} nameOf={nameOf} canRemove={canRemoveValue}
                      onRemove={(e) => void act(() => removeValue.mutateAsync(e.id), 'Value removed.')} />
                  )}
                </div>
              )}
            </Card>
          )}
        </div>

        <div className="min-w-0 space-y-6">
          <Card title="Definition">
            <dl className="space-y-3 text-sm">
              <Row label="Metric">{def ? `${def.label} (${METRIC_CATEGORY_LABELS[def.category]})` : target.metricKey}</Row>
              <Row label="How it's measured">{target.calculation || def?.definition}</Row>
              <Row label="Combining values">{def ? AGGREGATION_LABELS[def.aggregation] : '-'}</Row>
              <Row label="Direction">{def?.direction === 'decrease' ? 'Lower is better' : 'Higher is better'}</Row>
              <Row label="Source">
                {ev.origin === 'manual'
                  ? `Entered manually${def?.futureSource ? `. Later: ${def.futureSource}.` : '.'}`
                  : 'Calculated from content and tasks in MARKETING OS.'}
              </Row>
              <Row label="Last updated">{ev.lastUpdated ? formatDateTime(ev.lastUpdated) : 'No data yet'}</Row>
            </dl>
          </Card>
          <Card title="Details">
            <dl className="space-y-3 text-sm">
              <Row label="Level">{scopeOf(target)}</Row>
              <Row label="Owner">{nameOf(target.ownerId)}</Row>
              <Row label="Created by">{nameOf(target.createdBy)}</Row>
              {target.notes && <Row label="Notes">{target.notes}</Row>}
            </dl>
          </Card>
        </div>
      </div>

      {editing && (
        <TargetFormDialog
          target={target}
          members={members.data ?? []}
          today={today}
          onClose={() => setEditing(false)}
          onSubmit={async (input) => {
            await update.mutateAsync({
              displayName: input.displayName, periodType: input.periodType, startDate: input.startDate, endDate: input.endDate,
              baseline: input.baseline, targetValue: input.targetValue, ownerId: input.ownerId, notes: input.notes,
            });
            setNotice('Target updated.');
          }}
        />
      )}
      {recording && user && role && (
        <RecordValueDialog
          target={target}
          members={members.data ?? []}
          userId={user.id}
          role={role}
          today={today}
          onClose={() => setRecording(false)}
          onSubmit={async (input) => {
            await record.mutateAsync(input);
            setNotice(`Saved ${formatMetric(input.value, target.unit)}.`);
          }}
        />
      )}
      {confirmDelete && (
        <Modal
          title="Delete this target?"
          onClose={() => setConfirmDelete(false)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirmDelete(false)}>
                Keep it
              </Button>
              <Button
                className="bg-rose-600 hover:bg-rose-700"
                disabled={remove.isPending}
                onClick={async () => {
                  try {
                    await remove.mutateAsync(target.id);
                    navigate('/targets', { replace: true });
                  } catch (err) {
                    setConfirmDelete(false);
                    setActionError(errorMessage(err));
                  }
                }}
              >
                Delete target
              </Button>
            </>
          }
        >
          <p className="text-sm text-slate-600">
            "{target.displayName}" will be removed. Values the team entered are kept and still count toward other targets for the same metric.
          </p>
        </Modal>
      )}
    </div>
  );
}

function BackLink() {
  return (
    <Link to="/targets" className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
      <ArrowLeft size={16} aria-hidden /> Targets
    </Link>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="text-lg font-semibold text-slate-900">{value}</dd>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="text-slate-800">{children}</dd>
    </div>
  );
}

function EntryList({
  title,
  entries,
  unit,
  nameOf,
  canRemove,
  onRemove,
}: {
  title: string;
  entries: MetricEntry[];
  unit: string;
  nameOf: (id: string | null) => string;
  canRemove: (e: MetricEntry) => boolean;
  onRemove: (e: MetricEntry) => void;
}) {
  if (entries.length === 0) return null;
  return (
    <div>
      <h3 className="mb-1 text-xs font-medium tracking-wide text-slate-500 uppercase">{title}</h3>
      <ul className="divide-y divide-slate-100">
        {entries.map((e) => (
          <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <div className="min-w-0">
              <p className="font-medium text-slate-900">{formatMetric(e.value, unit)}</p>
              <p className="text-xs text-slate-500">
                {formatPeriod(e.periodStart, e.periodEnd)} · {nameOf(e.recordedBy)} · {formatDateTime(e.createdAt)}
                {e.note ? ` · ${e.note}` : ''}
              </p>
            </div>
            {canRemove(e) && (
              <Button variant="ghost" className="px-2 py-1 text-xs text-rose-700 hover:bg-rose-50" onClick={() => onRemove(e)} aria-label={`Remove value ${formatMetric(e.value, unit)} for ${formatPeriod(e.periodStart, e.periodEnd)}`}>
                <Trash2 size={14} aria-hidden /> Remove
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

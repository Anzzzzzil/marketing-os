import { useState, type FormEvent } from 'react';
import {
  CONTENT_PLATFORM_LABELS,
  ENTRY_RULE,
  METRICS,
  METRIC_CATEGORIES,
  METRIC_CATEGORY_LABELS,
  MetricEntryCreateSchema,
  addDays,
  canRecordEntry,
  metricByKey,
  periodFor,
  type ContentPlatform,
  type Member,
  type MetricEntryCreateInput,
  type Role,
  type Target,
  type TargetScope,
} from '@mos/shared';
import { Modal } from '../../components/ui/Modal';
import { Button, Field, inputClass } from '../../components/ui';
import { errorMessage } from '../../lib/api';

/**
 * Record a manually entered value. Opened from a target, the metric and
 * scope are fixed; opened on its own, the person picks what they're allowed to record.
 */
export function RecordValueDialog({
  target,
  members,
  userId,
  role,
  today,
  onClose,
  onSubmit,
}: {
  target?: Pick<Target, 'metricKey' | 'scope' | 'platform' | 'employeeId' | 'displayName' | 'startDate' | 'endDate'>;
  members: Member[];
  userId: string;
  role: Role;
  today: string;
  onClose: () => void;
  onSubmit: (input: MetricEntryCreateInput) => Promise<unknown>;
}) {
  const scopes: TargetScope[] = (['company', 'platform', 'employee'] as const).filter((s) =>
    canRecordEntry({ scope: s, employeeId: s === 'employee' ? userId : null }, userId, role),
  );
  const initialKey = target?.metricKey ?? '';
  const def0 = metricByKey(initialKey);
  const weekStart = periodFor('week', today).start;
  const defaultStart = (key: string) => (metricByKey(key)?.aggregation === 'latest' ? today : weekStart);
  const clamp = (d: string) => (target && d < target.startDate ? target.startDate : d);

  const [form, setForm] = useState({
    scope: (target?.scope ?? scopes[0] ?? 'employee') as TargetScope,
    platform: target?.platform ?? '',
    employeeId: target?.employeeId ?? (target ? '' : userId),
    metricKey: initialKey,
    periodStart: clamp(def0?.aggregation === 'latest' ? today : weekStart),
    periodEnd: target && target.endDate < today ? target.endDate : today,
    value: '',
    note: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  const def = metricByKey(form.metricKey);
  const canPickPerson = role === 'super_admin' || role === 'marketing_manager';
  const metrics = METRICS.filter(
    (m) =>
      m.origin === 'manual' &&
      m.scopes.includes(form.scope) &&
      (form.scope !== 'platform' || !form.platform || m.platforms.includes(form.platform as ContentPlatform)),
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = MetricEntryCreateSchema.safeParse({
      metricKey: form.metricKey,
      scope: form.scope,
      platform: form.scope === 'platform' ? form.platform || null : null,
      employeeId: form.scope === 'employee' ? form.employeeId || null : null,
      periodStart: form.periodStart,
      periodEnd: form.periodEnd,
      value: form.value.trim() === '' ? NaN : Number(form.value),
      note: form.note,
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const i of parsed.error.issues) {
        const key = String(i.path[0] ?? 'form');
        next[key] ??= key === 'value' && Number.isNaN(Number(form.value)) ? 'Enter a number.' : i.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    setServerError(null);
    setSaving(true);
    try {
      await onSubmit(parsed.data);
      onClose();
    } catch (err) {
      setServerError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={target ? `Record a value: ${target.displayName}` : 'Record a value'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="value-form" disabled={saving}>
            {saving ? 'Saving…' : 'Save value'}
          </Button>
        </>
      }
    >
      <form id="value-form" onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
        {!target && (
          <>
            <Field label="Level" htmlFor="rv-scope">
              <select
                id="rv-scope"
                className={inputClass}
                value={form.scope}
                onChange={(e) => {
                  const scope = e.target.value as TargetScope;
                  setForm((f) => ({ ...f, scope, metricKey: '', employeeId: scope === 'employee' ? userId : '' }));
                }}
              >
                {scopes.map((s) => (
                  <option key={s} value={s}>
                    {s === 'company' ? 'Company' : s === 'platform' ? 'Platform' : canPickPerson ? 'Team member' : 'Just me'}
                  </option>
                ))}
              </select>
            </Field>
            {form.scope === 'platform' ? (
              <Field label="Platform" htmlFor="rv-platform" error={errors.platform}>
                <select id="rv-platform" className={inputClass} value={form.platform} onChange={(e) => set('platform', e.target.value)}>
                  <option value="">Choose a platform</option>
                  {(def?.platforms ?? (['instagram', 'facebook', 'youtube'] as const)).map((p) => (
                    <option key={p} value={p}>
                      {CONTENT_PLATFORM_LABELS[p]}
                    </option>
                  ))}
                </select>
              </Field>
            ) : form.scope === 'employee' && canPickPerson ? (
              <Field label="Team member" htmlFor="rv-person" error={errors.employeeId}>
                <select id="rv-person" className={inputClass} value={form.employeeId} onChange={(e) => set('employeeId', e.target.value)}>
                  {members
                    .filter((m) => m.role !== 'viewer')
                    .map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {m.name}
                      </option>
                    ))}
                </select>
              </Field>
            ) : (
              <div className="hidden sm:block" />
            )}
            <Field label="Metric" htmlFor="rv-metric" error={errors.metricKey} className="sm:col-span-2">
              <select
                id="rv-metric"
                className={inputClass}
                value={form.metricKey}
                onChange={(e) => {
                  set('metricKey', e.target.value);
                  set('periodStart', defaultStart(e.target.value));
                }}
              >
                <option value="">Choose a metric</option>
                {METRIC_CATEGORIES.map((c) => {
                  const list = metrics.filter((m) => m.category === c);
                  return list.length ? (
                    <optgroup key={c} label={METRIC_CATEGORY_LABELS[c]}>
                      {list.map((m) => (
                        <option key={m.key} value={m.key}>
                          {m.label}
                        </option>
                      ))}
                    </optgroup>
                  ) : null;
                })}
              </select>
            </Field>
          </>
        )}
        {def && <p className="text-xs text-slate-600 sm:col-span-2">{def.definition}</p>}
        <Field label="From" htmlFor="rv-start" error={errors.periodStart}>
          <input id="rv-start" type="date" className={inputClass} value={form.periodStart} onChange={(e) => set('periodStart', e.target.value)} />
        </Field>
        <Field label="To" htmlFor="rv-end" error={errors.periodEnd}>
          <input id="rv-end" type="date" className={inputClass} value={form.periodEnd} max={addDays(today, 0)} onChange={(e) => set('periodEnd', e.target.value)} />
        </Field>
        <p className="-mt-2 text-xs text-slate-500 sm:col-span-2">
          {def?.aggregation === 'latest' ? 'For a count on one day, use the same date twice. ' : ''}
          {ENTRY_RULE}
        </p>
        <Field label={`Value${def ? ` (${def.unit})` : ''}`} htmlFor="rv-value" error={errors.value}>
          <input id="rv-value" type="number" inputMode="decimal" min={0} step="any" className={inputClass} value={form.value} onChange={(e) => set('value', e.target.value)} />
        </Field>
        <Field label="Where it came from" htmlFor="rv-note" hint="e.g. Instagram Insights, CRM export." className="sm:col-span-1">
          <input id="rv-note" className={inputClass} value={form.note} maxLength={500} onChange={(e) => set('note', e.target.value)} />
        </Field>
        {serverError && (
          <p role="alert" className="text-sm text-rose-700 sm:col-span-2">
            {serverError}
          </p>
        )}
      </form>
    </Modal>
  );
}

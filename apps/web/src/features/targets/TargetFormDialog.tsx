import { useState, type FormEvent } from 'react';
import {
  CONTENT_PLATFORM_LABELS,
  METRICS,
  METRIC_CATEGORIES,
  METRIC_CATEGORY_LABELS,
  METRIC_ORIGIN_LABELS,
  PERIOD_TYPES,
  PERIOD_TYPE_LABELS,
  TARGET_SCOPES,
  TARGET_SCOPE_LABELS,
  TargetCreateSchema,
  formatPeriod,
  isValidDate,
  metricByKey,
  periodFor,
  type ContentPlatform,
  type Member,
  type PeriodType,
  type Target,
  type TargetCreateInput,
  type TargetScope,
} from '@mos/shared';
import { Modal } from '../../components/ui/Modal';
import { Button, Field, inputClass } from '../../components/ui';
import { errorMessage } from '../../lib/api';

interface FormState {
  scope: TargetScope;
  platform: string;
  employeeId: string;
  metricKey: string;
  displayName: string;
  periodType: PeriodType;
  anchor: string;
  startDate: string;
  endDate: string;
  baseline: string;
  targetValue: string;
  ownerId: string;
  notes: string;
}

function datesFor(f: Pick<FormState, 'periodType' | 'anchor' | 'startDate' | 'endDate'>) {
  if (f.periodType === 'custom') return { start: f.startDate, end: f.endDate };
  return isValidDate(f.anchor) ? periodFor(f.periodType, f.anchor) : { start: '', end: '' };
}

/** Create a target, or edit one's numbers and dates (the metric and scope stay fixed). */
export function TargetFormDialog({
  target,
  members,
  today,
  onClose,
  onSubmit,
}: {
  target?: Target;
  members: Member[];
  /** Today in the workspace time zone. */
  today: string;
  onClose: () => void;
  onSubmit: (input: TargetCreateInput) => Promise<unknown>;
}) {
  const editing = !!target;
  const [form, setForm] = useState<FormState>(() => ({
    scope: target?.scope ?? 'company',
    platform: target?.platform ?? '',
    employeeId: target?.employeeId ?? '',
    metricKey: target?.metricKey ?? '',
    displayName: target?.displayName ?? '',
    periodType: target?.periodType ?? 'month',
    anchor: target?.startDate ?? today,
    startDate: target?.startDate ?? today,
    endDate: target?.endDate ?? today,
    baseline: target?.baseline?.toString() ?? '',
    targetValue: target?.targetValue.toString() ?? '',
    ownerId: target?.ownerId ?? '',
    notes: target?.notes ?? '',
  }));
  const [nameTouched, setNameTouched] = useState(editing);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));

  const workers = members.filter((m) => m.role !== 'viewer');
  const def = metricByKey(form.metricKey);
  const available = METRICS.filter(
    (m) => m.scopes.includes(form.scope) && (form.scope !== 'platform' || !form.platform || m.platforms.includes(form.platform as ContentPlatform)),
  );
  const platforms = (def?.platforms ?? (['instagram', 'facebook', 'youtube'] as const)).filter(Boolean);
  const dates = datesFor(form);

  function chooseMetric(key: string) {
    set('metricKey', key);
    const m = metricByKey(key);
    if (m && !nameTouched) set('displayName', m.label);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const baseline = form.baseline.trim();
    const parsed = TargetCreateSchema.safeParse({
      scope: form.scope,
      platform: form.scope === 'platform' ? form.platform || null : null,
      employeeId: form.scope === 'employee' ? form.employeeId || null : null,
      metricKey: form.metricKey,
      displayName: form.displayName,
      periodType: form.periodType,
      startDate: dates.start,
      endDate: dates.end,
      baseline: baseline === '' ? null : Number(baseline),
      targetValue: form.targetValue.trim() === '' ? NaN : Number(form.targetValue),
      ownerId: form.ownerId || null,
      notes: form.notes,
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const i of parsed.error.issues) {
        const key = String(i.path[0] ?? 'form');
        next[key === 'startDate' || key === 'endDate' ? 'period' : key] ??= key === 'targetValue' && Number.isNaN(Number(form.targetValue)) ? 'Enter a number.' : i.message;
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
      title={editing ? 'Edit target' : 'New target'}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="target-form" disabled={saving}>
            {saving ? 'Saving…' : editing ? 'Save changes' : 'Create target'}
          </Button>
        </>
      }
    >
      <form id="target-form" onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
        <Field label="Level" htmlFor="tg-scope" error={errors.scope} hint={editing ? 'Fixed once created.' : undefined}>
          <select
            id="tg-scope"
            className={inputClass}
            value={form.scope}
            disabled={editing}
            onChange={(e) => {
              set('scope', e.target.value as TargetScope);
              set('metricKey', '');
            }}
          >
            {TARGET_SCOPES.map((s) => (
              <option key={s} value={s}>
                {TARGET_SCOPE_LABELS[s]}
              </option>
            ))}
          </select>
        </Field>
        {form.scope === 'platform' && (
          <Field label="Platform" htmlFor="tg-platform" error={errors.platform}>
            <select id="tg-platform" className={inputClass} value={form.platform} disabled={editing} onChange={(e) => set('platform', e.target.value)}>
              <option value="">Choose a platform</option>
              {platforms.map((p) => (
                <option key={p} value={p}>
                  {CONTENT_PLATFORM_LABELS[p]}
                </option>
              ))}
            </select>
          </Field>
        )}
        {form.scope === 'employee' && (
          <Field label="Team member" htmlFor="tg-employee" error={errors.employeeId} hint="Only they and managers can see this target.">
            <select id="tg-employee" className={inputClass} value={form.employeeId} disabled={editing} onChange={(e) => set('employeeId', e.target.value)}>
              <option value="">Choose a person</option>
              {workers.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        {form.scope === 'company' && <div className="hidden sm:block" />}

        <Field label="Metric" htmlFor="tg-metric" error={errors.metricKey} className="sm:col-span-2">
          <select id="tg-metric" className={inputClass} value={form.metricKey} disabled={editing} onChange={(e) => chooseMetric(e.target.value)}>
            <option value="">Choose what to measure</option>
            {METRIC_CATEGORIES.map((c) => {
              const list = available.filter((m) => m.category === c);
              if (list.length === 0) return null;
              return (
                <optgroup key={c} label={METRIC_CATEGORY_LABELS[c]}>
                  {list.map((m) => (
                    <option key={m.key} value={m.key}>
                      {m.label} ({METRIC_ORIGIN_LABELS[m.origin].toLowerCase()})
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </select>
        </Field>
        {def && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 sm:col-span-2">
            <p>
              <span className="font-medium text-slate-800">How it's measured: </span>
              {def.definition}
            </p>
            <p className="mt-1">
              Unit: {def.unit} · {def.direction === 'decrease' ? 'Lower is better' : 'Higher is better'} ·{' '}
              {def.origin === 'manual'
                ? `Entered manually by the team${def.futureSource ? ` (later: ${def.futureSource.toLowerCase()})` : ''}`
                : 'Calculated automatically from MARKETING OS data'}
            </p>
          </div>
        )}

        <Field label="Name" htmlFor="tg-name" error={errors.displayName} className="sm:col-span-2">
          <input
            id="tg-name"
            className={inputClass}
            value={form.displayName}
            maxLength={120}
            onChange={(e) => {
              setNameTouched(true);
              set('displayName', e.target.value);
            }}
            placeholder="e.g. Reels published this month"
          />
        </Field>

        <Field label="Period" htmlFor="tg-period">
          <select id="tg-period" className={inputClass} value={form.periodType} onChange={(e) => set('periodType', e.target.value as PeriodType)}>
            {PERIOD_TYPES.map((p) => (
              <option key={p} value={p}>
                {PERIOD_TYPE_LABELS[p]}
              </option>
            ))}
          </select>
        </Field>
        {form.periodType === 'custom' ? (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Starts" htmlFor="tg-start" error={errors.period}>
              <input id="tg-start" type="date" className={inputClass} value={form.startDate} onChange={(e) => set('startDate', e.target.value)} />
            </Field>
            <Field label="Ends" htmlFor="tg-end">
              <input id="tg-end" type="date" className={inputClass} value={form.endDate} onChange={(e) => set('endDate', e.target.value)} />
            </Field>
          </div>
        ) : (
          <Field
            label="Any day in the period"
            htmlFor="tg-anchor"
            error={errors.period}
            hint={dates.start ? `Runs ${formatPeriod(dates.start, dates.end)}${form.periodType === 'week' ? ' (Monday to Sunday)' : ''}.` : undefined}
          >
            <input id="tg-anchor" type="date" className={inputClass} value={form.anchor} onChange={(e) => set('anchor', e.target.value)} />
          </Field>
        )}

        <Field label={`Target${def ? ` (${def.unit})` : ''}`} htmlFor="tg-value" error={errors.targetValue}>
          <input id="tg-value" type="number" inputMode="decimal" min={0} step="any" className={inputClass} value={form.targetValue} onChange={(e) => set('targetValue', e.target.value)} />
        </Field>
        <Field
          label="Baseline (optional)"
          htmlFor="tg-baseline"
          error={errors.baseline}
          hint={def?.aggregation === 'latest' || def?.direction === 'decrease' ? 'Where you are starting from; progress is measured from here.' : 'Where you are starting from, for reference.'}
        >
          <input id="tg-baseline" type="number" inputMode="decimal" min={0} step="any" className={inputClass} value={form.baseline} onChange={(e) => set('baseline', e.target.value)} />
        </Field>

        <Field label="Owner" htmlFor="tg-owner" error={errors.ownerId} hint="Who is responsible for hitting it.">
          <select id="tg-owner" className={inputClass} value={form.ownerId} onChange={(e) => set('ownerId', e.target.value)}>
            <option value="">No owner</option>
            {workers.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Notes" htmlFor="tg-notes" className="sm:col-span-2" hint="Context, assumptions, or how values are collected.">
          <textarea id="tg-notes" rows={2} className={inputClass} value={form.notes} maxLength={2000} onChange={(e) => set('notes', e.target.value)} />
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

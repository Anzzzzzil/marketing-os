import { useState, type FormEvent } from 'react';
import { AI_LANGUAGE_LABELS, AiSettingsSchema, type AiLanguage } from '@mos/shared';
import { useAiConnectionTest, useAiStatus, useUpdateAiSettings } from '../../lib/ai-queries';
import { errorMessage } from '../../lib/api';
import { Badge, Button, Card, ErrorState, Field, ProgressBar, Spinner, inputClass } from '../../components/ui';

/** Exact token counts (budgets need precision), Indian digit grouping. */
const formatNumber = (n: number) => n.toLocaleString('en-IN');

/** Claude assistant status, budget and (for managers) budget settings. */
export function AiSettingsCard() {
  const status = useAiStatus();
  const update = useUpdateAiSettings();
  const test = useAiConnectionTest();
  const [budget, setBudget] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lang, setLang] = useState<AiLanguage>('en');

  if (status.isPending) return <Card title="Claude assistant"><Spinner label="Loading AI settings…" /></Card>;
  if (status.isError) {
    return (
      <Card title="Claude assistant">
        <ErrorState message={errorMessage(status.error)} onRetry={() => void status.refetch()} />
      </Card>
    );
  }
  const s = status.data;
  const b = s.budget;
  const usedPct = b.monthlyTokenBudget > 0 ? Math.round(((b.usedTokens + b.reservedTokens) / b.monthlyTokenBudget) * 100) : 100;

  async function saveBudget(e: FormEvent) {
    e.preventDefault();
    const parsed = AiSettingsSchema.safeParse({ monthlyTokenBudget: budget === null ? NaN : Number(budget) });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Enter a whole number.');
    setError(null);
    try {
      await update.mutateAsync(parsed.data);
      setBudget(null);
      setNotice('Monthly budget saved.');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Card
      title="Claude assistant"
      action={s.mode === 'live' ? <Badge tone="success">Live: Anthropic API</Badge> : <Badge tone="warning">Demo: sample output, no API calls</Badge>}
    >
      <dl className="grid gap-4 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-xs text-slate-500">Drafting model</dt>
          <dd className="font-mono text-xs text-slate-800">{s.models.draft}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500">Strategy model</dt>
          <dd className="font-mono text-xs text-slate-800">{s.models.strategy}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500">Rate limit</dt>
          <dd className="text-slate-800">{s.rateLimitPerMinute} requests per person per minute</dd>
        </div>
      </dl>

      <div className="mt-4">
        <div className="mb-1 flex flex-wrap justify-between gap-2 text-sm">
          <span className="text-slate-700">Token budget for {s.month}</span>
          <span className="tabular-nums text-slate-500">
            {formatNumber(b.usedTokens + b.reservedTokens)} of {formatNumber(b.monthlyTokenBudget)} used
          </span>
        </div>
        <ProgressBar value={Math.min(100, usedPct)} label={`AI budget: ${usedPct}% used`} />
        <p className="mt-1 text-xs text-slate-500">
          {formatNumber(b.remainingTokens)} tokens left{b.reservedTokens ? ` · ${formatNumber(b.reservedTokens)} held by requests in progress` : ''}. Every
          request reserves its worst case first, so the budget can't be overrun.
        </p>
      </div>

      <div className="mt-4">
        <p className="mb-1 text-xs text-slate-500">Model prices (set by the server; not editable here)</p>
        <ul className="space-y-0.5 text-xs text-slate-700">
          {Object.entries(s.pricing).map(([model, p]) => (
            <li key={model}>
              <span className="font-mono">{model}</span>:{' '}
              {p ? `${p.currency} ${p.inputPerMTok} per million input tokens, ${p.outputPerMTok} per million output tokens (checked ${p.checkedAt})` : 'price not configured; tokens are still counted'}
            </li>
          ))}
        </ul>
      </div>

      {s.canManage && (
        <div className="mt-5 grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2">
          <form onSubmit={saveBudget} noValidate className="flex flex-wrap items-end gap-2">
            <Field label="Monthly token budget" htmlFor="ai-budget" error={error ?? undefined} className="min-w-0 flex-1">
              <input
                id="ai-budget"
                type="number"
                min={0}
                step={1000}
                inputMode="numeric"
                className={inputClass}
                value={budget ?? String(b.monthlyTokenBudget)}
                onChange={(e) => setBudget(e.target.value)}
              />
            </Field>
            <Button type="submit" disabled={update.isPending || budget === null}>Save budget</Button>
          </form>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm text-slate-700">
              <span className="mb-1 block font-medium">Test language</span>
              <select className={inputClass} value={lang} onChange={(e) => setLang(e.target.value as AiLanguage)}>
                {Object.entries(AI_LANGUAGE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </label>
            <Button
              variant="secondary"
              disabled={test.isPending}
              onClick={async () => {
                setNotice(null);
                try {
                  const g = await test.mutateAsync(lang);
                  const out = g.output as { message?: string } | null;
                  setNotice(`Connection works: "${out?.message ?? 'ok'}" (${formatNumber(g.inputTokens + g.outputTokens)} tokens).`);
                } catch {
                  /* shown below */
                }
              }}
            >
              {test.isPending ? 'Testing…' : 'Test connection'}
            </Button>
          </div>
        </div>
      )}
      {test.isError && <p role="alert" className="mt-3 text-sm text-rose-700">{errorMessage(test.error)}</p>}
      {notice && <p role="status" className="mt-3 text-sm text-emerald-700">{notice}</p>}
      <p className="mt-4 text-xs text-slate-500">
        Everything Claude writes is saved as a draft for a person to review. Nothing is published, scheduled, assigned or sent automatically.
      </p>
    </Card>
  );
}

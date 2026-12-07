import { useState, type FormEvent } from 'react';
import { Pencil } from 'lucide-react';
import { AI_LANGUAGES, AI_LANGUAGE_LABELS, BrandProfileSchema, type AiLanguage, type BrandProfile } from '@mos/shared';
import { useBrandProfile, useSaveBrandProfile } from '../../lib/ai-queries';
import { errorMessage } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { Badge, Button, Card, ErrorState, Field, Spinner, inputClass } from '../../components/ui';

const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);

function toForm(p: BrandProfile) {
  return {
    name: p.name,
    voice: p.voice,
    languages: p.languages,
    targetAudience: p.targetAudience,
    products: p.products.map((x) => (x.description ? `${x.name}: ${x.description}` : x.name)).join('\n'),
    approvedFacts: p.approvedFacts.join('\n'),
    prohibitedClaims: p.prohibitedClaims.join('\n'),
    approvedCtas: p.approvedCtas.join('\n'),
    hashtags: p.hashtags.map((h) => `#${h}`).join(' '),
  };
}

/** The brand context Claude and the team work from. Managers edit; everyone reads. */
export function BrandProfileCard() {
  const query = useBrandProfile();
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);

  return (
    <Card
      title="Brand profile"
      action={
        query.data?.canEdit && !editing ? (
          <Button variant="secondary" className="px-2 py-1 text-xs" onClick={() => { setSaved(false); setEditing(true); }}>
            <Pencil size={14} aria-hidden /> Edit
          </Button>
        ) : undefined
      }
    >
      {query.isPending ? (
        <Spinner label="Loading brand profile…" />
      ) : query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : editing ? (
        <BrandForm profile={query.data.profile} onDone={(ok) => { setEditing(false); setSaved(ok); }} />
      ) : (
        <>
          {saved && <p role="status" className="mb-3 text-sm text-emerald-700">Brand profile saved.</p>}
          <BrandSummary profile={query.data.profile} />
        </>
      )}
    </Card>
  );
}

function List({ items, empty }: { items: string[]; empty: string }) {
  if (!items.length) return <span className="text-slate-400">{empty}</span>;
  return (
    <ul className="list-disc space-y-0.5 pl-5">
      {items.map((x) => (
        <li key={x}>{x}</li>
      ))}
    </ul>
  );
}

function BrandSummary({ profile: p }: { profile: BrandProfile }) {
  return (
    <dl className="grid gap-4 text-sm sm:grid-cols-2">
      <div>
        <dt className="text-xs text-slate-500">Brand</dt>
        <dd className="font-medium text-slate-900">{p.name}</dd>
      </div>
      <div>
        <dt className="text-xs text-slate-500">Languages</dt>
        <dd className="flex flex-wrap gap-1">{p.languages.map((l) => <Badge key={l}>{AI_LANGUAGE_LABELS[l]}</Badge>)}</dd>
      </div>
      <div className="sm:col-span-2">
        <dt className="text-xs text-slate-500">Voice and tone</dt>
        <dd className="text-slate-800">{p.voice || <span className="text-slate-400">Not set</span>}</dd>
      </div>
      <div className="sm:col-span-2">
        <dt className="text-xs text-slate-500">Target audience</dt>
        <dd className="text-slate-800">{p.targetAudience || <span className="text-slate-400">Not set</span>}</dd>
      </div>
      <div>
        <dt className="text-xs text-slate-500">Products and services</dt>
        <dd className="text-slate-800"><List items={p.products.map((x) => (x.description ? `${x.name}: ${x.description}` : x.name))} empty="None listed" /></dd>
      </div>
      <div>
        <dt className="text-xs text-slate-500">Approved facts</dt>
        <dd className="text-slate-800"><List items={p.approvedFacts} empty="None yet. Claude may only state facts listed here." /></dd>
      </div>
      <div>
        <dt className="text-xs text-slate-500">Prohibited claims</dt>
        <dd className="text-slate-800"><List items={p.prohibitedClaims} empty="None listed" /></dd>
      </div>
      <div>
        <dt className="text-xs text-slate-500">Approved calls to action</dt>
        <dd className="text-slate-800"><List items={p.approvedCtas} empty="None listed" /></dd>
      </div>
      <div className="sm:col-span-2">
        <dt className="text-xs text-slate-500">Brand hashtags</dt>
        <dd className="text-slate-800">{p.hashtags.length ? p.hashtags.map((h) => `#${h}`).join(' ') : <span className="text-slate-400">None listed</span>}</dd>
      </div>
      {p.updatedAt && <p className="text-xs text-slate-400 sm:col-span-2">Last updated {formatDateTime(p.updatedAt)}</p>}
    </dl>
  );
}

function BrandForm({ profile, onDone }: { profile: BrandProfile; onDone: (saved: boolean) => void }) {
  const save = useSaveBrandProfile();
  const [form, setForm] = useState(() => toForm(profile));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = BrandProfileSchema.safeParse({
      name: form.name,
      voice: form.voice,
      languages: form.languages,
      targetAudience: form.targetAudience,
      products: lines(form.products).map((l) => {
        const i = l.indexOf(':');
        return i > 0 ? { name: l.slice(0, i).trim(), description: l.slice(i + 1).trim() } : { name: l, description: '' };
      }),
      approvedFacts: lines(form.approvedFacts),
      prohibitedClaims: lines(form.prohibitedClaims),
      approvedCtas: lines(form.approvedCtas),
      hashtags: form.hashtags.split(/[\s,]+/).filter(Boolean),
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const i of parsed.error.issues) next[String(i.path[0] ?? 'form')] ??= i.message;
      setErrors(next);
      return;
    }
    setErrors({});
    try {
      await save.mutateAsync(parsed.data);
      onDone(true);
    } catch (err) {
      setErrors({ form: errorMessage(err) });
    }
  }

  const toggleLang = (l: AiLanguage) =>
    set('languages', form.languages.includes(l) ? form.languages.filter((x) => x !== l) : [...form.languages, l]);

  return (
    <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
      <Field label="Brand name" htmlFor="bp-name" error={errors.name}>
        <input id="bp-name" className={inputClass} value={form.name} maxLength={120} onChange={(e) => set('name', e.target.value)} />
      </Field>
      <fieldset>
        <legend className="mb-1 block text-sm font-medium text-slate-700">Languages</legend>
        <div className="flex flex-wrap gap-3 pt-1">
          {AI_LANGUAGES.map((l) => (
            <label key={l} className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={form.languages.includes(l)} onChange={() => toggleLang(l)} /> {AI_LANGUAGE_LABELS[l]}
            </label>
          ))}
        </div>
        {errors.languages && <p role="alert" className="mt-1 text-xs text-rose-700">{errors.languages}</p>}
      </fieldset>
      <Field label="Voice and tone" htmlFor="bp-voice" className="sm:col-span-2" hint="How the brand sounds, e.g. confident, warm, practical.">
        <textarea id="bp-voice" rows={2} className={inputClass} value={form.voice} onChange={(e) => set('voice', e.target.value)} />
      </Field>
      <Field label="Target audience" htmlFor="bp-audience" className="sm:col-span-2">
        <textarea id="bp-audience" rows={2} className={inputClass} value={form.targetAudience} onChange={(e) => set('targetAudience', e.target.value)} />
      </Field>
      <Field label="Products and services" htmlFor="bp-products" hint="One per line. Optional description after a colon.">
        <textarea id="bp-products" rows={4} className={inputClass} value={form.products} onChange={(e) => set('products', e.target.value)} />
      </Field>
      <Field label="Approved facts" htmlFor="bp-facts" hint="One per line. Claude may only state facts listed here.">
        <textarea id="bp-facts" rows={4} className={inputClass} value={form.approvedFacts} onChange={(e) => set('approvedFacts', e.target.value)} />
      </Field>
      <Field label="Prohibited claims" htmlFor="bp-prohibited" hint="One per line. Drafts using these are flagged.">
        <textarea id="bp-prohibited" rows={3} className={inputClass} value={form.prohibitedClaims} onChange={(e) => set('prohibitedClaims', e.target.value)} />
      </Field>
      <Field label="Approved calls to action" htmlFor="bp-ctas" hint="One per line.">
        <textarea id="bp-ctas" rows={3} className={inputClass} value={form.approvedCtas} onChange={(e) => set('approvedCtas', e.target.value)} />
      </Field>
      <Field label="Brand hashtags" htmlFor="bp-hashtags" className="sm:col-span-2" hint="Separate with spaces or commas.">
        <input id="bp-hashtags" className={inputClass} value={form.hashtags} onChange={(e) => set('hashtags', e.target.value)} />
      </Field>
      {errors.form && <p role="alert" className="text-sm text-rose-700 sm:col-span-2">{errors.form}</p>}
      <div className="flex justify-end gap-2 sm:col-span-2">
        <Button variant="secondary" onClick={() => onDone(false)}>Cancel</Button>
        <Button type="submit" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save brand profile'}</Button>
      </div>
    </form>
  );
}

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ClipboardCopy, FileInput, History, Pencil, RefreshCw, XCircle } from 'lucide-react';
import {
  AI_DRAFT_FEATURE_LABELS,
  AI_LANGUAGE_LABELS,
  can,
  currentOutput,
  type AiDraftFeature,
  type AiGeneration,
  type AiLanguage,
  type VariationReview,
} from '@mos/shared';
import { Badge, Button, Card, ErrorState, Field, Spinner, inputClass } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { useAcknowledgeFlags, useEditDraft, useGeneration, useRegenerate, useRejectDraft } from '../../lib/ai-queries';
import { useSession } from '../../lib/session';
import { formatDateTime } from '../../lib/format';
import { IssueList, PlatformPreview } from '../content/PlatformPreview';
import { AiDraftBadge, FlagChecklist, GenerationStatusBadge, isDemo, payloadCopyText } from './ai-ui';
import { UseInContentDialog } from './UseInContentDialog';

type Variation = Record<string, unknown>;

const LABELS: Record<string, string> = {
  title: 'Title', angle: 'Angle', hook: 'Hook', body: 'Body', cta: 'Call to action', caption: 'Caption',
  description: 'Description', concept: 'Concept', durationSeconds: 'Length (seconds)', whyItFits: 'Why it fits',
  platform: 'Platform', format: 'Format', hashtags: 'Hashtags (comma-separated)', tags: 'Tags (comma-separated)',
  atSeconds: 'At (seconds)', visual: 'Visual', voiceover: 'Voiceover', onScreenText: 'On-screen text',
};
const LONG = new Set(['body', 'caption', 'description', 'angle', 'concept', 'whyItFits', 'voiceover']);
const LISTS = new Set(['hashtags', 'tags']);

/** Variation as form values: list fields become one comma-separated line. */
const toForm = (v: Variation): Variation =>
  Object.fromEntries(Object.entries(v).map(([k, x]) => [k, LISTS.has(k) && Array.isArray(x) ? x.join(', ') : x]));
const fromForm = (f: Variation): Variation =>
  Object.fromEntries(
    Object.entries(f).map(([k, x]) => [k, LISTS.has(k) && typeof x === 'string' ? x.split(',').map((s) => s.trim()).filter(Boolean) : x]),
  );

function variationsOf(output: unknown): Variation[] {
  const o = output as { ideas?: Variation[]; variations?: Variation[] } | null;
  return o?.ideas ?? o?.variations ?? [];
}
function withVariation(output: unknown, index: number, value: Variation): unknown {
  const o = structuredClone(output) as { ideas?: Variation[]; variations?: Variation[] };
  const list = o.ideas ?? o.variations!;
  list[index] = value;
  return o;
}

/** Edits the fields of one variation (strings, numbers, lists and reel beats). */
function VariationFields({ id, value, onChange }: { id: string; value: Variation; onChange: (v: Variation) => void }) {
  const set = (k: string, x: unknown) => onChange({ ...value, [k]: x });
  return (
    <div className="grid gap-3">
      {Object.entries(value).map(([k, x]) => {
        const fid = `${id}-${k}`;
        if (k === 'beats' && Array.isArray(x)) {
          return (
            <fieldset key={k} className="rounded-lg border border-slate-200 p-3">
              <legend className="px-1 text-sm font-medium text-slate-700">Beats</legend>
              <div className="space-y-3">
                {(x as Variation[]).map((beat, i) => (
                  <div key={i} className="grid gap-2 sm:grid-cols-[6rem_minmax(0,1fr)]">
                    {Object.entries(beat).map(([bk, bx]) => (
                      <Field key={bk} label={LABELS[bk] ?? bk} htmlFor={`${fid}-${i}-${bk}`} className={bk === 'atSeconds' ? '' : 'sm:col-start-2'}>
                        <input
                          id={`${fid}-${i}-${bk}`}
                          className={inputClass}
                          type={typeof bx === 'number' ? 'number' : 'text'}
                          value={String(bx)}
                          onChange={(e) => {
                            const beats = [...(x as Variation[])];
                            beats[i] = { ...beat, [bk]: typeof bx === 'number' ? Number(e.target.value) : e.target.value };
                            set(k, beats);
                          }}
                        />
                      </Field>
                    ))}
                  </div>
                ))}
              </div>
            </fieldset>
          );
        }
        if (typeof x === 'number') {
          return (
            <Field key={k} label={LABELS[k] ?? k} htmlFor={fid}>
              <input id={fid} type="number" className={inputClass} value={x} onChange={(e) => set(k, Number(e.target.value))} />
            </Field>
          );
        }
        return (
          <Field key={k} label={LABELS[k] ?? k} htmlFor={fid}>
            {LONG.has(k) ? (
              <textarea id={fid} rows={4} className={inputClass} value={String(x ?? '')} onChange={(e) => set(k, e.target.value)} />
            ) : (
              <input id={fid} className={inputClass} value={String(x ?? '')} onChange={(e) => set(k, e.target.value)} />
            )}
          </Field>
        );
      })}
    </div>
  );
}

function VariationCard({ g, review, variation }: { g: AiGeneration; review: VariationReview; variation: Variation }) {
  const { user, role, workspace } = useSession();
  const edit = useEditDraft(g.id);
  const ack = useAcknowledgeFlags(g.id);
  const [form, setForm] = useState<Variation | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [using, setUsing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  if (!user || !role) return null;

  const i = review.index;
  const isCreator = g.createdBy === user.id;
  const mayReview = g.status === 'draft' && (isCreator || can(role, 'ai:manage'));
  const mayEdit = g.status === 'draft' && isCreator;
  const confirmed = g.acknowledgements.some((a) => a.variationIndex === i && a.acknowledgedBy === user.id && a.contentHash === review.hash);
  const p = review.payload;
  const appliedHere = g.status === 'applied' && g.appliedVariation === i && g.appliedRefs;

  const blockedReason =
    g.status !== 'draft' ? null
      : form ? 'Save your edits first. Only saved, checked text can be used.'
        : review.blocked ? 'Fix the platform-rule errors first (edit the draft).'
          : review.flags.length > 0 && !confirmed ? 'Tick and confirm every flagged claim first.'
            : !can(role, 'content:create') && !can(role, 'content:approve') ? 'Your role can copy AI drafts but not create content.'
              : null;

  async function save() {
    if (!form) return;
    setError(null);
    try {
      await edit.mutateAsync(withVariation(currentOutput(g), i, fromForm(form)));
      setForm(null);
      setChecked(new Set());
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function confirmChecks() {
    setError(null);
    try {
      await ack.mutateAsync({ variationIndex: i, contentHash: review.hash, flagIds: review.flags.map((f) => f.id) });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Card
      title={p.kind === 'idea' ? `Idea ${i + 1}` : `Variation ${i + 1}`}
      action={
        <span className="flex flex-wrap items-center justify-end gap-1.5">
          {review.blocked && <Badge tone="danger">Needs fixing</Badge>}
          {appliedHere && <Badge tone="success">Used</Badge>}
          <Badge tone="info">AI draft</Badge>
        </span>
      }
    >
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-3">
          {form ? (
            <VariationFields id={`v${g.id}-${i}`} value={form} onChange={setForm} />
          ) : p.kind === 'idea' ? (
            <div>
              <p className="font-medium text-slate-900">{p.title}</p>
              <p className="mt-1 text-sm whitespace-pre-wrap text-slate-700">{p.brief}</p>
            </div>
          ) : (
            <div className="space-y-2 text-sm">
              {p.title && <p className="font-medium text-slate-900">{p.title}</p>}
              <p className="whitespace-pre-wrap text-slate-800">{p.caption}</p>
              {p.hashtags.length > 0 && <p className="text-brand-700">{p.hashtags.map((h) => `#${h}`).join(' ')}</p>}
              {p.tags.length > 0 && <p className="text-xs text-slate-600">Tags: {p.tags.join(', ')}</p>}
              {p.brief && (
                <details className="rounded-lg bg-slate-50 p-2">
                  <summary className="cursor-pointer text-xs font-medium text-slate-700">Script and notes (become the brief of new content)</summary>
                  <pre className="mt-2 font-sans text-xs whitespace-pre-wrap text-slate-700">{p.brief}</pre>
                </details>
              )}
            </div>
          )}

          <IssueList issues={review.issues} />
          <FlagChecklist
            flags={review.flags}
            checked={checked}
            confirmed={confirmed}
            disabled={!mayReview || !!form}
            onToggle={(id) => setChecked((s) => {
              const n = new Set(s);
              if (n.has(id)) n.delete(id); else n.add(id);
              return n;
            })}
          />
          {mayReview && !form && review.flags.length > 0 && !confirmed && (
            <Button variant="secondary" disabled={checked.size < review.flags.length || ack.isPending} onClick={confirmChecks}>
              Confirm I&apos;ve checked these
            </Button>
          )}
          {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}

          <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
            {form ? (
              <>
                <Button onClick={save} disabled={edit.isPending}>{edit.isPending ? 'Saving…' : 'Save edits'}</Button>
                <Button variant="ghost" onClick={() => setForm(null)}>Cancel</Button>
              </>
            ) : (
              <>
                {mayEdit && (
                  <Button variant="secondary" onClick={() => setForm(toForm(variation))}>
                    <Pencil size={15} aria-hidden /> Edit
                  </Button>
                )}
                <Button
                  variant="secondary"
                  onClick={async () => {
                    await navigator.clipboard?.writeText(payloadCopyText(p)).catch(() => undefined);
                    setCopied(true);
                  }}
                >
                  <ClipboardCopy size={15} aria-hidden /> {copied ? 'Copied' : 'Copy'}
                </Button>
                {g.status === 'draft' && (
                  <Button disabled={!!blockedReason} onClick={() => setUsing(true)}>
                    <FileInput size={15} aria-hidden /> Use in Content Studio
                  </Button>
                )}
                {appliedHere && (
                  <Link to={`/studio/${g.appliedRefs!.contentId}`} className="inline-flex items-center rounded-lg px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50">
                    Open the draft content
                  </Link>
                )}
              </>
            )}
          </div>
          {blockedReason && <p className="text-xs text-slate-500">{blockedReason}</p>}
        </div>

        {p.kind === 'variant' && (
          <PlatformPreview platform={p.platform} format={p.format} title={p.title} caption={p.caption} hashtags={p.hashtags} media={[]} accountName={workspace?.name ?? 'Your account'} />
        )}
      </div>
      {using && <UseInContentDialog generation={g} review={review} onClose={() => setUsing(false)} />}
    </Card>
  );
}

function RegenerateForm({ g, onCreated }: { g: AiGeneration; onCreated: (g: AiGeneration) => void }) {
  const regen = useRegenerate(g.id);
  const reject = useRejectDraft(g.id);
  const [feedback, setFeedback] = useState('');
  const [language, setLanguage] = useState<AiLanguage>(g.language ?? 'en');
  const [error, setError] = useState<string | null>(null);
  return (
    <Card title="Not quite right?">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
        <Field label="What should change? (optional)" htmlFor={`fb-${g.id}`} hint="Regenerating creates a new draft and uses budget. This draft stays as it is.">
          <input id={`fb-${g.id}`} className={inputClass} value={feedback} maxLength={500} onChange={(e) => setFeedback(e.target.value)} />
        </Field>
        <Field label="Language" htmlFor={`fl-${g.id}`}>
          <select id={`fl-${g.id}`} className={inputClass} value={language} onChange={(e) => setLanguage(e.target.value as AiLanguage)}>
            {(['en', 'ml'] as const).map((l) => <option key={l} value={l}>{AI_LANGUAGE_LABELS[l]}</option>)}
          </select>
        </Field>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-rose-700">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          disabled={regen.isPending}
          onClick={async () => {
            setError(null);
            try {
              onCreated(await regen.mutateAsync({ feedback, language }));
              setFeedback('');
            } catch (err) {
              setError(errorMessage(err));
            }
          }}
        >
          <RefreshCw size={15} aria-hidden /> {regen.isPending ? 'Regenerating…' : 'Regenerate'}
        </Button>
        {g.status === 'draft' && (
          <Button
            variant="ghost"
            className="text-rose-700 hover:bg-rose-50"
            disabled={reject.isPending}
            onClick={async () => {
              setError(null);
              try {
                await reject.mutateAsync(feedback);
              } catch (err) {
                setError(errorMessage(err));
              }
            }}
          >
            <XCircle size={15} aria-hidden /> Reject draft
          </Button>
        )}
      </div>
    </Card>
  );
}

/** One generation: its variations, review tools, and what happened to it. */
export function DraftResults({ id, onOpen }: { id: string; onOpen: (id: string) => void }) {
  const { user, role } = useSession();
  const q = useGeneration(id);
  if (q.isPending) return <Spinner label="Loading the draft…" />;
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  const g = q.data;
  const output = currentOutput(g);
  const variations = variationsOf(output);
  const mayRegenerate = !!user && !!role && (g.createdBy === user.id || can(role, 'ai:manage')) && ['draft', 'applied', 'rejected'].includes(g.status);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold text-slate-900">{AI_DRAFT_FEATURE_LABELS[g.feature as AiDraftFeature] ?? g.feature}</h2>
          <GenerationStatusBadge status={g.status} />
          <AiDraftBadge generation={g} />
          {g.editedAt && <Badge>Edited</Badge>}
        </div>
        <p className="text-xs text-slate-500">
          {formatDateTime(g.createdAt)} · {g.inputSummary}
        </p>
      </div>
      {g.parentId && (
        <button type="button" onClick={() => onOpen(g.parentId!)} className="inline-flex items-center gap-1 text-xs text-brand-700 hover:underline">
          <History size={13} aria-hidden /> Regenerated from an earlier draft
        </button>
      )}
      {isDemo(g) && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Demo mode: this is labelled sample text, not written by Claude. Add an API key on the server for real drafts.
        </p>
      )}
      {g.status === 'failed' && <ErrorState message={g.error ?? 'This request failed.'} />}
      {g.status === 'rejected' && <p className="text-sm text-slate-600">Rejected{g.reviewNote ? `: ${g.reviewNote}` : '.'}</p>}

      {g.review.map((r) => (
        <VariationCard key={`${r.index}-${r.hash}`} g={g} review={r} variation={variations[r.index] ?? {}} />
      ))}
      {mayRegenerate && <RegenerateForm g={g} onCreated={(child) => onOpen(child.id)} />}
    </div>
  );
}

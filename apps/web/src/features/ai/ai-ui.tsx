import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import {
  AI_GENERATION_STATUS_LABELS,
  AI_LANGUAGE_LABELS,
  CLAIM_CATEGORY_LABELS,
  NO_FLAGS_NOTE,
  type AiGeneration,
  type AiGenerationStatus,
  type ClaimFlag,
  type DraftPayload,
} from '@mos/shared';
import { Badge } from '../../components/ui';

const STATUS_TONE: Record<AiGenerationStatus, 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info'> = {
  pending: 'info',
  draft: 'brand',
  applied: 'success',
  rejected: 'neutral',
  failed: 'danger',
};

export function GenerationStatusBadge({ status }: { status: AiGenerationStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{AI_GENERATION_STATUS_LABELS[status]}</Badge>;
}

/** The label every AI result carries on screen. Never written into the text itself. */
export function AiDraftBadge({ generation }: { generation: Pick<AiGeneration, 'language' | 'model'> }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge tone="info">AI draft</Badge>
      {generation.language && <Badge>{AI_LANGUAGE_LABELS[generation.language]}</Badge>}
      {isDemo(generation) && <Badge tone="warning">Sample (demo mode)</Badge>}
    </span>
  );
}

export const isDemo = (g: Pick<AiGeneration, 'model'>) => g.model.startsWith('demo:');

/** Plain text of a payload, for the Copy button. */
export function payloadCopyText(p: DraftPayload): string {
  if (p.kind === 'idea') return `${p.title}\n\n${p.brief}`;
  const tags = p.hashtags.length ? `\n\n${p.hashtags.map((h) => `#${h}`).join(' ')}` : '';
  return [p.title, `${p.caption}${tags}`, p.tags.length ? `Tags: ${p.tags.join(', ')}` : '', p.brief].filter(Boolean).join('\n\n');
}

/**
 * Claim flags with a checkbox each. A clean result says so without ever
 * calling the text safe.
 */
export function FlagChecklist({
  flags,
  checked,
  onToggle,
  disabled,
  confirmed,
}: {
  flags: ClaimFlag[];
  checked: Set<string>;
  onToggle: (id: string) => void;
  disabled: boolean;
  confirmed: boolean;
}) {
  if (flags.length === 0) {
    return <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">{NO_FLAGS_NOTE}</p>;
  }
  return (
    <fieldset className="rounded-lg border border-amber-200 bg-amber-50/60 p-3">
      <legend className="flex items-center gap-1.5 px-1 text-xs font-semibold text-amber-900">
        <AlertTriangle size={14} aria-hidden /> Check these claims before using the draft
      </legend>
      <ul className="mt-1 space-y-2">
        {flags.map((f) => (
          <li key={f.id}>
            <label className="flex items-start gap-2 text-sm text-slate-800">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={confirmed || checked.has(f.id)}
                disabled={disabled || confirmed}
                onChange={() => onToggle(f.id)}
              />
              <span className="min-w-0">
                <span className="font-medium">{CLAIM_CATEGORY_LABELS[f.category]}:</span>{' '}
                <q className="break-words">{f.match}</q>
                {f.approvedFact && <span className="ml-1 text-xs text-emerald-700">(matches approved brand wording)</span>}
                <span className="block text-xs text-slate-600">{f.reason} I&apos;ve checked this.</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {confirmed && (
        <p className="mt-2 flex items-center gap-1 text-xs font-medium text-emerald-800">
          <CheckCircle2 size={14} aria-hidden /> You confirmed these checks for this exact text.
        </p>
      )}
    </fieldset>
  );
}

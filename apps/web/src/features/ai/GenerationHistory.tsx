import { useState } from 'react';
import {
  AI_DRAFT_FEATURES,
  AI_DRAFT_FEATURE_LABELS,
  AI_GENERATION_STATUS_LABELS,
  AI_LANGUAGE_LABELS,
  can,
  type AiDraftFeature,
  type AiGenerationStatus,
} from '@mos/shared';
import { EmptyState, ErrorState, Spinner, compactSelectClass } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { useGenerations } from '../../lib/ai-queries';
import { useMembers } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { formatDateTime } from '../../lib/format';
import { GenerationStatusBadge } from './ai-ui';

/** Your drafts (everyone's for managers), newest first. */
export function GenerationHistory({ onOpen }: { onOpen: (id: string) => void }) {
  const { role } = useSession();
  const [feature, setFeature] = useState('');
  const [status, setStatus] = useState('');
  const list = useGenerations({ feature: feature || undefined, status: status || undefined });
  const members = useMembers();
  const seesAll = !!role && can(role, 'ai:manage');
  const name = (id: string | null) => members.data?.find((m) => m.userId === id)?.name ?? 'Former member';
  const rows = (list.data ?? []).filter((g) => (AI_DRAFT_FEATURES as readonly string[]).includes(g.feature));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <label className="sr-only" htmlFor="hist-feature">Feature</label>
        <select id="hist-feature" className={compactSelectClass} value={feature} onChange={(e) => setFeature(e.target.value)}>
          <option value="">All features</option>
          {AI_DRAFT_FEATURES.map((f) => <option key={f} value={f}>{AI_DRAFT_FEATURE_LABELS[f]}</option>)}
        </select>
        <label className="sr-only" htmlFor="hist-status">Status</label>
        <select id="hist-status" className={compactSelectClass} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any status</option>
          {(Object.keys(AI_GENERATION_STATUS_LABELS) as AiGenerationStatus[]).map((s) => <option key={s} value={s}>{AI_GENERATION_STATUS_LABELS[s]}</option>)}
        </select>
      </div>
      {list.isPending ? (
        <Spinner label="Loading history…" />
      ) : list.isError ? (
        <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState title="No AI drafts yet">Drafts you generate appear here, with what happened to each one.</EmptyState>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
          {rows.map((g) => (
            <li key={g.id}>
              <button type="button" onClick={() => onOpen(g.id)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left hover:bg-slate-50">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-slate-900">
                    {AI_DRAFT_FEATURE_LABELS[g.feature as AiDraftFeature]} · {g.inputSummary || 'Draft'}
                  </span>
                  <span className="block text-xs text-slate-500">
                    {formatDateTime(g.createdAt)}
                    {g.language ? ` · ${AI_LANGUAGE_LABELS[g.language]}` : ''}
                    {seesAll ? ` · ${name(g.createdBy)}` : ''}
                    {g.parentId ? ' · regenerated' : ''}
                  </span>
                </span>
                <GenerationStatusBadge status={g.status} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

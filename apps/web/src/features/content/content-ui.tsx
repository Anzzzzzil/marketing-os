import {
  CONTENT_FORMAT_LABELS,
  CONTENT_PLATFORM_LABELS,
  CONTENT_STATUS_LABELS,
  type ContentActor,
  type ContentItem,
  type ContentPlatform,
  type ContentStatus,
} from '@mos/shared';
import { Badge } from '../../components/ui';
import { cn } from '../../lib/cn';
import { useSession } from '../../lib/session';

type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info';

export const CONTENT_STATUS_TONE: Record<ContentStatus, Tone> = {
  draft: 'neutral',
  planned: 'neutral',
  in_production: 'brand',
  submitted: 'info',
  needs_revision: 'warning',
  approved: 'success',
  scheduled: 'brand',
  published: 'success',
  failed: 'danger',
};

/** Left-border colour for calendar chips, by status. */
export const STATUS_STRIPE: Record<ContentStatus, string> = {
  draft: 'border-l-slate-300',
  planned: 'border-l-slate-400',
  in_production: 'border-l-brand-500',
  submitted: 'border-l-sky-500',
  needs_revision: 'border-l-amber-500',
  approved: 'border-l-emerald-500',
  scheduled: 'border-l-indigo-600',
  published: 'border-l-emerald-700',
  failed: 'border-l-rose-600',
};

/** Solid dot colour, matching STATUS_STRIPE, for compact views and the legend. */
export const STATUS_DOT: Record<ContentStatus, string> = {
  draft: 'bg-slate-300',
  planned: 'bg-slate-400',
  in_production: 'bg-brand-500',
  submitted: 'bg-sky-500',
  needs_revision: 'bg-amber-500',
  approved: 'bg-emerald-500',
  scheduled: 'bg-indigo-600',
  published: 'bg-emerald-700',
  failed: 'bg-rose-600',
};

export function ContentStatusBadge({ status }: { status: ContentStatus }) {
  return <Badge tone={CONTENT_STATUS_TONE[status]}>{CONTENT_STATUS_LABELS[status]}</Badge>;
}

const PLATFORM_STYLE: Record<ContentPlatform, string> = {
  instagram: 'bg-pink-50 text-pink-700',
  facebook: 'bg-blue-50 text-blue-700',
  youtube: 'bg-red-50 text-red-700',
};

const PLATFORM_SHORT: Record<ContentPlatform, string> = { instagram: 'IG', facebook: 'FB', youtube: 'YT' };

/** Permanent marker for content whose text started as an AI draft. */
export function AiDraftedChip() {
  return (
    <span title="Started as an AI draft and reviewed by a person before it was added" className="inline-flex">
      <Badge tone="info">AI-drafted</Badge>
    </span>
  );
}

export function PlatformChip({ platform, format, compact }: { platform: ContentPlatform; format?: string; compact?: boolean }) {
  const label = compact ? PLATFORM_SHORT[platform] : CONTENT_PLATFORM_LABELS[platform];
  return (
    <span
      className={cn('inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap', PLATFORM_STYLE[platform])}
      title={`${CONTENT_PLATFORM_LABELS[platform]}${format ? ` ${CONTENT_FORMAT_LABELS[format as keyof typeof CONTENT_FORMAT_LABELS] ?? format}` : ''}`}
    >
      {label}
      {format && !compact && ` · ${CONTENT_FORMAT_LABELS[format as keyof typeof CONTENT_FORMAT_LABELS] ?? format}`}
    </span>
  );
}

export function PlatformChips({ item, compact }: { item: Pick<ContentItem, 'variants'>; compact?: boolean }) {
  if (item.variants.length === 0) return <span className="text-[11px] text-slate-400">No platforms yet</span>;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {item.variants.map((v) => (
        <PlatformChip key={`${v.platform}-${v.format}`} platform={v.platform} format={v.format} compact={compact} />
      ))}
    </span>
  );
}

/** "Tue, 8 Dec, 6:00 pm" in the viewer's local time. */
export function formatPublish(iso: string | null): string {
  if (!iso) return 'No publish date';
  return new Date(iso).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
}

/** ISO -> value for <input type="datetime-local"> (local time). */
export function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** The signed-in person's relationship to a content item. */
export function useContentActor(item: Pick<ContentItem, 'ownerId' | 'reviewerId'> | undefined): ContentActor | null {
  const { user, role } = useSession();
  if (!user || !role || !item) return null;
  return { role, isOwner: item.ownerId === user.id, isReviewer: item.reviewerId === user.id };
}

export function formatBytes(n: number): string {
  if (n === 0) return 'no file';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function formatDuration(seconds: number | null): string | null {
  if (seconds === null) return null;
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

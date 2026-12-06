import { useMemo, useState, type DragEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CalendarClock, ChevronLeft, ChevronRight, GripVertical } from 'lucide-react';
import {
  CONTENT_PLATFORMS,
  CONTENT_PLATFORM_LABELS,
  CONTENT_STATUSES,
  CONTENT_STATUS_LABELS,
  canReschedule,
  type ContentItem,
  type ContentListQuery,
} from '@mos/shared';
import { useSession } from '../../lib/session';
import { useMembers } from '../../lib/queries';
import { useCampaigns, useContentList } from '../../lib/content-queries';
import { errorMessage } from '../../lib/api';
import { Button, EmptyState, ErrorState, PageHeader, Spinner, compactSelectClass } from '../../components/ui';
import { cn } from '../../lib/cn';
import { RescheduleDialog } from './RescheduleDialog';
import { ContentStatusBadge, PlatformChips, STATUS_DOT, STATUS_STRIPE, formatTime } from './content-ui';

type View = 'month' | 'week' | 'day' | 'list';
const VIEWS: View[] = ['month', 'week', 'day', 'list'];
const VIEW_LABEL: Record<View, string> = { month: 'Month', week: 'Week', day: 'Day', list: 'List' };
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY_HOURS = Array.from({ length: 18 }, (_, i) => i + 6); // 6 am - 11 pm

// --- Local-date helpers (the calendar shows the viewer's local time) --------
const pad = (n: number) => String(n).padStart(2, '0');
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function parseDay(s: string | null): Date {
  const m = s?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}
const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};
const startOfWeek = (d: Date) => addDays(d, -((d.getDay() + 6) % 7)); // Monday
function addMonths(d: Date, n: number) {
  const x = new Date(d.getFullYear(), d.getMonth() + n, 1);
  return x;
}

function rangeFor(view: View, anchor: Date): { start: Date; end: Date } {
  if (view === 'day') return { start: anchor, end: addDays(anchor, 1) };
  if (view === 'week') {
    const s = startOfWeek(anchor);
    return { start: s, end: addDays(s, 7) };
  }
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  if (view === 'list') return { start: first, end: addMonths(first, 1) };
  const s = startOfWeek(first);
  return { start: s, end: addDays(s, 42) };
}

function titleFor(view: View, anchor: Date, start: Date): string {
  const fmt = (d: Date, o: Intl.DateTimeFormatOptions) => d.toLocaleDateString('en-IN', o);
  if (view === 'day') return fmt(anchor, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  if (view === 'week') {
    const end = addDays(start, 6);
    return `${fmt(start, { day: 'numeric', month: 'short' })} - ${fmt(end, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  }
  return fmt(anchor, { month: 'long', year: 'numeric' });
}

/** Keep the time of day; change the date. Items without a time land at 10 am. */
function moveToDay(item: ContentItem, day: Date, hour?: number): string {
  const base = item.publishAt ? new Date(item.publishAt) : null;
  const t = new Date(day);
  if (hour !== undefined) t.setHours(hour, base?.getMinutes() ?? 0, 0, 0);
  else t.setHours(base?.getHours() ?? 10, base?.getMinutes() ?? 0, 0, 0);
  return t.toISOString();
}

export function CalendarPage() {
  const { user, role } = useSession();
  const [params, setParams] = useSearchParams();
  const view: View = VIEWS.includes(params.get('view') as View) ? (params.get('view') as View) : 'month';
  const anchor = parseDay(params.get('date'));
  const { start, end } = rangeFor(view, anchor);
  const [today] = useState(() => dayKey(new Date()));
  const [selected, setSelected] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [pending, setPending] = useState<{ item: ContentItem; to?: string } | null>(null);

  const filters: ContentListQuery = {
    platform: (params.get('platform') as ContentListQuery['platform']) ?? undefined,
    campaignId: params.get('campaign') ?? undefined,
    ownerId: params.get('owner') ?? undefined,
    status: (params.get('status') as ContentListQuery['status']) ?? undefined,
  };
  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  const go = (d: Date, v: View = view) => {
    const next = new URLSearchParams(params);
    next.set('date', dayKey(d));
    if (v === 'month') next.delete('view');
    else next.set('view', v);
    setParams(next, { replace: true });
  };
  const step = (dir: 1 | -1) =>
    go(view === 'day' ? addDays(anchor, dir) : view === 'week' ? addDays(anchor, 7 * dir) : addMonths(anchor, dir));

  const list = useContentList({ ...filters, from: start.toISOString(), to: end.toISOString() });
  const unscheduled = useContentList({ ...filters, unscheduled: 'true' });
  const members = useMembers();
  const campaigns = useCampaigns();

  const byDay = useMemo(() => {
    const map = new Map<string, ContentItem[]>();
    for (const c of list.data ?? []) {
      if (!c.publishAt) continue;
      const k = dayKey(new Date(c.publishAt));
      map.set(k, [...(map.get(k) ?? []), c]);
    }
    return map;
  }, [list.data]);

  const movable = (c: ContentItem) =>
    !!user && !!role && canReschedule(c.status, { role, isOwner: c.ownerId === user.id, isReviewer: c.reviewerId === user.id });
  const findItem = (id: string) => [...(list.data ?? []), ...(unscheduled.data ?? [])].find((c) => c.id === id);

  // --- Drag and drop -----------------------------------------------------------
  const onDragStart = (c: ContentItem) => (e: DragEvent) => {
    e.dataTransfer.setData('text/plain', c.id);
    e.dataTransfer.effectAllowed = 'move';
    setDragId(c.id);
  };
  const dropProps = (key: string, toIso: (item: ContentItem) => string) => ({
    onDragOver: (e: DragEvent) => {
      if (!dragId) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (dropTarget !== key) setDropTarget(key);
    },
    onDragLeave: () => setDropTarget((t) => (t === key ? null : t)),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      const item = findItem(e.dataTransfer.getData('text/plain') || dragId || '');
      setDragId(null);
      setDropTarget(null);
      if (!item) return;
      const to = toIso(item);
      if (to !== item.publishAt) setPending({ item, to }); // confirm before saving
    },
  });

  const chipProps = {
    movable,
    dragId,
    onDragStart,
    onDragEnd: () => {
      setDragId(null);
      setDropTarget(null);
    },
  };
  const rowProps = { movable, onReschedule: (c: ContentItem) => setPending({ item: c }) };

  const days = Array.from({ length: Math.round((end.getTime() - start.getTime()) / 86_400_000) }, (_, i) => addDays(start, i));
  const selectedItems = selected ? byDay.get(selected) ?? [] : [];

  return (
    <div className="mx-auto max-w-[96rem]">
      <PageHeader title="Content Calendar" description="Planned and scheduled content by publish date. Drag a post to move it; you'll be asked to confirm." />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button variant="secondary" className="px-2" onClick={() => step(-1)} aria-label="Previous">
            <ChevronLeft size={16} />
          </Button>
          <Button variant="secondary" onClick={() => go(new Date())}>
            Today
          </Button>
          <Button variant="secondary" className="px-2" onClick={() => step(1)} aria-label="Next">
            <ChevronRight size={16} />
          </Button>
        </div>
        <h2 className="min-w-0 flex-1 text-base font-semibold text-slate-900" aria-live="polite">
          {titleFor(view, anchor, start)}
        </h2>
        <div role="tablist" aria-label="Calendar view" className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
          {VIEWS.map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={view === v}
              onClick={() => go(anchor, v)}
              className={cn('rounded-md px-3 py-1.5 text-sm font-medium', view === v ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-100')}
            >
              {VIEW_LABEL[v]}
            </button>
          ))}
        </div>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <select aria-label="Platform" className={compactSelectClass} value={filters.platform ?? ''} onChange={(e) => setParam('platform', e.target.value || null)}>
          <option value="">All platforms</option>
          {CONTENT_PLATFORMS.map((p) => <option key={p} value={p}>{CONTENT_PLATFORM_LABELS[p]}</option>)}
        </select>
        <select aria-label="Campaign" className={compactSelectClass} value={filters.campaignId ?? ''} onChange={(e) => setParam('campaign', e.target.value || null)}>
          <option value="">All campaigns</option>
          {(campaigns.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select aria-label="Owner" className={compactSelectClass} value={filters.ownerId ?? ''} onChange={(e) => setParam('owner', e.target.value || null)}>
          <option value="">Any owner</option>
          {(members.data ?? []).filter((m) => m.role !== 'viewer').map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}
        </select>
        <select aria-label="Status" className={compactSelectClass} value={filters.status ?? ''} onChange={(e) => setParam('status', e.target.value || null)}>
          <option value="">All statuses</option>
          {CONTENT_STATUSES.map((s) => <option key={s} value={s}>{CONTENT_STATUS_LABELS[s]}</option>)}
        </select>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_16rem]">
        <section aria-label="Calendar">
          {list.isLoading ? (
            <Spinner label="Loading calendar…" />
          ) : list.error ? (
            <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
          ) : view === 'month' ? (
            <>
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-[11px] font-semibold text-slate-500 uppercase">
                  {WEEKDAYS.map((d) => <div key={d} className="py-2">{d}</div>)}
                </div>
                <div className="grid grid-cols-7">
                  {days.map((d) => {
                    const k = dayKey(d);
                    const items = byDay.get(k) ?? [];
                    const inMonth = d.getMonth() === anchor.getMonth();
                    return (
                      <div
                        key={k}
                        {...dropProps(k, (item) => moveToDay(item, d))}
                        className={cn(
                          'min-h-16 border-r border-b border-slate-100 p-1 sm:min-h-28',
                          !inMonth && 'bg-slate-50/70',
                          dropTarget === k && 'bg-brand-50 ring-2 ring-brand-500 ring-inset',
                          selected === k && 'bg-brand-50/60',
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => setSelected(selected === k ? null : k)}
                          aria-label={`${d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}, ${items.length} ${items.length === 1 ? 'post' : 'posts'}`}
                          aria-pressed={selected === k}
                          className={cn(
                            'mb-1 flex h-6 w-6 items-center justify-center rounded-full text-xs',
                            k === today ? 'bg-brand-600 font-semibold text-white' : inMonth ? 'text-slate-700 hover:bg-slate-100' : 'text-slate-400',
                          )}
                        >
                          {d.getDate()}
                        </button>
                        {/* phones: dots; larger screens: chips */}
                        <div className="flex flex-wrap gap-0.5 sm:hidden" aria-hidden>
                          {items.slice(0, 4).map((c) => <span key={c.id} className={cn('h-1.5 w-1.5 rounded-full', STATUS_DOT[c.status])} />)}
                        </div>
                        <div className="hidden space-y-0.5 sm:block">
                          {items.slice(0, 3).map((c) => <Chip key={c.id} c={c} {...chipProps} />)}
                          {items.length > 3 && (
                            <button type="button" onClick={() => go(d, 'day')} className="px-1 text-[11px] font-medium text-brand-700 hover:underline">
                              +{items.length - 3} more
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
              {selected && (
                <div className="mt-4">
                  <h3 className="mb-2 text-sm font-semibold text-slate-900">{parseDay(selected).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
                  {selectedItems.length === 0 ? <p className="text-sm text-slate-500">Nothing planned for this day.</p> : <ul className="space-y-2">{selectedItems.map((c) => <Row key={c.id} c={c} {...rowProps} />)}</ul>}
                </div>
              )}
            </>
          ) : view === 'week' ? (
            <div className="relative overflow-x-auto rounded-xl border border-slate-200 bg-white" tabIndex={0} aria-label="Week">
              <div className="grid min-w-[52rem] grid-cols-7">
                {days.map((d, i) => {
                  const k = dayKey(d);
                  const items = byDay.get(k) ?? [];
                  return (
                    <div key={k} {...dropProps(k, (item) => moveToDay(item, d))} className={cn('min-h-80 border-r border-slate-100 p-2', dropTarget === k && 'bg-brand-50 ring-2 ring-brand-500 ring-inset')}>
                      <button type="button" onClick={() => go(d, 'day')} className="mb-2 block w-full text-left">
                        <span className="block text-[11px] font-semibold text-slate-500 uppercase">{WEEKDAYS[i]}</span>
                        <span className={cn('text-lg font-semibold', k === today ? 'text-brand-700' : 'text-slate-900')}>{d.getDate()}</span>
                      </button>
                      <div className="space-y-1">
                        {items.length === 0 ? <p className="text-[11px] text-slate-300">-</p> : items.map((c) => <Chip key={c.id} c={c} {...chipProps} />)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : view === 'day' ? (
            <ol className="overflow-hidden rounded-xl border border-slate-200 bg-white" aria-label="Hours">
              {DAY_HOURS.map((h) => {
                const k = `${dayKey(anchor)}-${h}`;
                const items = (byDay.get(dayKey(anchor)) ?? []).filter((c) => new Date(c.publishAt!).getHours() === h);
                const label = new Date(2000, 0, 1, h).toLocaleTimeString('en-IN', { hour: 'numeric' });
                return (
                  <li key={h} {...dropProps(k, (item) => moveToDay(item, anchor, h))} className={cn('flex min-h-12 gap-3 border-b border-slate-100 px-3 py-1.5', dropTarget === k && 'bg-brand-50 ring-2 ring-brand-500 ring-inset')}>
                    <span className="w-14 shrink-0 pt-1 text-xs text-slate-400">{label}</span>
                    <ul className="min-w-0 flex-1 space-y-1">{items.map((c) => <Row key={c.id} c={c} {...rowProps} />)}</ul>
                  </li>
                );
              })}
            </ol>
          ) : (
            (() => {
              const keys = [...byDay.keys()].sort();
              if (keys.length === 0) return <EmptyState title="Nothing planned this month">Use Content Studio to plan posts, or move to another month.</EmptyState>;
              return (
                <div className="space-y-5">
                  {keys.map((k) => (
                    <section key={k} aria-label={k}>
                      <h3 className={cn('mb-2 text-sm font-semibold', k === today ? 'text-brand-700' : 'text-slate-900')}>
                        {parseDay(k).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}
                        {k === today && ' · Today'}
                      </h3>
                      <ul className="space-y-2">{byDay.get(k)!.map((c) => <Row key={c.id} c={c} {...rowProps} />)}</ul>
                    </section>
                  ))}
                </div>
              );
            })()
          )}
          {!list.isLoading && !list.error && view !== 'list' && (list.data ?? []).length === 0 && (
            <p className="mt-3 text-sm text-slate-500">Nothing planned in this period.</p>
          )}
        </section>

        <aside aria-label="Not yet scheduled" className="rounded-xl border border-slate-200 bg-white p-3 xl:self-start">
          <h3 className="mb-1 text-sm font-semibold text-slate-900">No publish date ({(unscheduled.data ?? []).length})</h3>
          <p className="mb-2 text-xs text-slate-500">Drag onto a day to plan it.</p>
          {unscheduled.isLoading ? (
            <Spinner />
          ) : (unscheduled.data ?? []).length === 0 ? (
            <p className="text-xs text-slate-400">Everything has a date.</p>
          ) : (
            <ul className="space-y-1">
              {(unscheduled.data ?? []).map((c) => (
                <li key={c.id} className="flex items-center gap-1">
                  {movable(c) && <GripVertical size={12} className="shrink-0 text-slate-300" aria-hidden />}
                  <div className="min-w-0 flex-1"><Chip c={c} showTime={false} {...chipProps} /></div>
                  {movable(c) && (
                    <button type="button" onClick={() => setPending({ item: c })} className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label={`Set a publish date for ${c.title}`}>
                      <CalendarClock size={13} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>

      <Legend />

      {pending && <RescheduleDialog item={pending.item} proposed={pending.to} onClose={() => setPending(null)} />}
    </div>
  );
}

// --- Pieces -------------------------------------------------------------------
interface ChipProps {
  c: ContentItem;
  showTime?: boolean;
  movable: (c: ContentItem) => boolean;
  dragId: string | null;
  onDragStart: (c: ContentItem) => (e: DragEvent) => void;
  onDragEnd: () => void;
}

/** A compact, draggable entry in the month and week views. */
function Chip({ c, showTime = true, movable, dragId, onDragStart, onDragEnd }: ChipProps) {
  const canMove = movable(c);
  return (
    <Link
      to={`/studio/${c.id}`}
      draggable={canMove}
      onDragStart={canMove ? onDragStart(c) : undefined}
      onDragEnd={onDragEnd}
      title={`${c.title} · ${CONTENT_STATUS_LABELS[c.status]}${canMove ? ' · drag to reschedule' : ''}`}
      className={cn(
        'block truncate rounded border border-l-4 border-slate-200 bg-white px-1.5 py-0.5 text-[11px] leading-5 text-slate-800 shadow-sm hover:border-brand-500',
        STATUS_STRIPE[c.status],
        canMove && 'cursor-grab active:cursor-grabbing',
        dragId === c.id && 'opacity-40',
      )}
    >
      {showTime && c.publishAt && <span className="mr-1 text-slate-500">{formatTime(c.publishAt)}</span>}
      {c.title}
    </Link>
  );
}

/** A full row in the day and list views, with a keyboard-friendly Reschedule button. */
function Row({ c, movable, onReschedule }: { c: ContentItem; movable: (c: ContentItem) => boolean; onReschedule: (c: ContentItem) => void }) {
  return (
    <li className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-l-4 border-slate-200 bg-white px-3 py-2', STATUS_STRIPE[c.status])}>
      <span className="w-16 shrink-0 text-xs text-slate-500">{c.publishAt ? formatTime(c.publishAt) : '-'}</span>
      <Link to={`/studio/${c.id}`} className="min-w-0 flex-1 truncate text-sm font-medium text-slate-900 hover:text-brand-700">
        {c.title}
      </Link>
      <PlatformChips item={c} compact />
      <ContentStatusBadge status={c.status} />
      {movable(c) && (
        <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => onReschedule(c)} aria-label={`Reschedule ${c.title}`}>
          <CalendarClock size={14} aria-hidden /> Reschedule
        </Button>
      )}
    </li>
  );
}

function Legend() {
  return (
    <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500" aria-label="Status colours">
      {CONTENT_STATUSES.map((s) => (
        <li key={s} className="inline-flex items-center gap-1.5">
          <span className={cn('h-2.5 w-2.5 rounded-full', STATUS_DOT[s])} aria-hidden />
          {CONTENT_STATUS_LABELS[s]}
        </li>
      ))}
      <li>Times are in your local time.</li>
    </ul>
  );
}

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CalendarClock, Megaphone, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import {
  CAMPAIGN_STATUSES,
  CAMPAIGN_STATUS_LABELS,
  CONTENT_PLATFORMS,
  CONTENT_PLATFORM_LABELS,
  CONTENT_STATUSES,
  CONTENT_STATUS_LABELS,
  CampaignCreateSchema,
  type Campaign,
  type CampaignInput,
  type ContentItem,
  type ContentListQuery,
  type Member,
} from '@mos/shared';
import { useSession } from '../../lib/session';
import { useMembers } from '../../lib/queries';
import {
  useCampaigns,
  useContentList,
  useCreateCampaign,
  useCreateContent,
  useDeleteCampaign,
  useUpdateCampaign,
} from '../../lib/content-queries';
import { errorMessage } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { Badge, Button, Card, EmptyState, ErrorState, Field, PageHeader, Spinner, compactSelectClass, inputClass, searchInputClass } from '../../components/ui';
import { Modal } from '../../components/ui/Modal';
import { cn } from '../../lib/cn';
import { PersonChip, memberMap } from '../tasks/task-ui';
import { ContentFormDialog } from './ContentFormDialog';
import { AiDraftedChip, ContentStatusBadge, PlatformChips, formatPublish } from './content-ui';

type Tab = 'content' | 'campaigns';

export function StudioPage() {
  const { can } = useSession();
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'campaigns' ? 'campaigns' : 'content';
  const members = useMembers();
  const campaigns = useCampaigns();
  const byId = useMemo(() => memberMap(members.data), [members.data]);

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Content Studio" description="Plan posts, write captions for each platform, review and get them ready to publish." />
      <div role="tablist" aria-label="Studio sections" className="mb-4 inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
        {(['content', 'campaigns'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setParams(t === 'content' ? {} : { tab: t }, { replace: true })}
            className={cn('rounded-md px-3 py-1.5 text-sm font-medium', tab === t ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-100')}
          >
            {t === 'content' ? 'Content' : 'Campaigns'}
          </button>
        ))}
      </div>
      {tab === 'content' ? (
        <ContentTab members={members.data ?? []} byId={byId} campaigns={campaigns.data ?? []} canCreate={can('content:create')} canPickOwner={can('content:approve')} />
      ) : (
        <CampaignsTab campaigns={campaigns} canManage={can('campaigns:manage')} />
      )}
    </div>
  );
}

function ContentTab({
  members,
  byId,
  campaigns,
  canCreate,
  canPickOwner,
}: {
  members: Member[];
  byId: Map<string, Member>;
  campaigns: Campaign[];
  canCreate: boolean;
  canPickOwner: boolean;
}) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const filters: ContentListQuery = {
    status: (params.get('status') as ContentListQuery['status']) ?? undefined,
    platform: (params.get('platform') as ContentListQuery['platform']) ?? undefined,
    campaignId: params.get('campaign') ?? undefined,
    ownerId: params.get('owner') ?? undefined,
    q: params.get('q') ?? undefined,
  };
  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  const [search, setSearch] = useState(filters.q ?? '');
  useEffect(() => {
    const t = window.setTimeout(() => {
      if ((search.trim() || null) !== (params.get('q') ?? null)) setParam('q', search.trim() || null);
    }, 300);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to typing
  }, [search]);

  const list = useContentList(filters);
  const create = useCreateContent();
  const campaignName = new Map(campaigns.map((c) => [c.id, c.name]));
  const hasFilters = Object.values(filters).some(Boolean);
  const items = list.data ?? [];

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <label className="relative w-full sm:w-64">
          <span className="sr-only">Search content</span>
          <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400" aria-hidden />
          <input type="search" className={searchInputClass} placeholder="Search content" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
          <select aria-label="Status" className={compactSelectClass} value={filters.status ?? ''} onChange={(e) => setParam('status', e.target.value || null)}>
            <option value="">All statuses</option>
            {CONTENT_STATUSES.map((s) => (
              <option key={s} value={s}>{CONTENT_STATUS_LABELS[s]}</option>
            ))}
          </select>
          <select aria-label="Platform" className={compactSelectClass} value={filters.platform ?? ''} onChange={(e) => setParam('platform', e.target.value || null)}>
            <option value="">All platforms</option>
            {CONTENT_PLATFORMS.map((p) => (
              <option key={p} value={p}>{CONTENT_PLATFORM_LABELS[p]}</option>
            ))}
          </select>
          <select aria-label="Campaign" className={compactSelectClass} value={filters.campaignId ?? ''} onChange={(e) => setParam('campaign', e.target.value || null)}>
            <option value="">All campaigns</option>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <select aria-label="Owner" className={compactSelectClass} value={filters.ownerId ?? ''} onChange={(e) => setParam('owner', e.target.value || null)}>
            <option value="">Any owner</option>
            {members.filter((m) => m.role !== 'viewer').map((m) => (
              <option key={m.userId} value={m.userId}>{m.name}</option>
            ))}
          </select>
        </div>
        {hasFilters && (
          <Button variant="ghost" className="py-1.5" onClick={() => { setSearch(''); setParams({}, { replace: true }); }}>
            Clear filters
          </Button>
        )}
        {canCreate && (
          <Button className="sm:ml-auto" onClick={() => setCreating(true)}>
            <Plus size={16} aria-hidden /> New content
          </Button>
        )}
      </div>

      {list.isLoading ? (
        <Spinner label="Loading content…" />
      ) : list.error ? (
        <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title={hasFilters ? 'No content matches these filters' : 'No content yet'}>
          {hasFilters ? 'Try clearing a filter.' : canCreate ? 'Create the first post to start planning.' : 'Planned posts will appear here.'}
        </EmptyState>
      ) : (
        <ContentList items={items} byId={byId} campaignName={campaignName} />
      )}

      {creating && (
        <ContentFormDialog
          members={members}
          campaigns={campaigns}
          canPickOwner={canPickOwner}
          onClose={() => setCreating(false)}
          onSubmit={async (input) => {
            const c = await create.mutateAsync(input);
            navigate(`/studio/${c.id}`);
          }}
        />
      )}
    </>
  );
}

function ContentList({ items, byId, campaignName }: { items: ContentItem[]; byId: Map<string, Member>; campaignName: Map<string, string> }) {
  return (
    <>
      <div className="relative hidden overflow-hidden rounded-xl border border-slate-200 bg-white md:block">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              <th scope="col" className="w-[38%] px-4 py-2.5 font-medium">Content</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Platforms</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Owner</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Publish</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.map((c) => (
              <tr key={c.id} className="hover:bg-slate-50">
                <td className="max-w-0 px-4 py-2.5">
                  <Link to={`/studio/${c.id}`} className="block truncate font-medium text-slate-900 hover:text-brand-700">{c.title}</Link>
                  <span className="block truncate text-xs text-slate-500">{c.campaignId ? campaignName.get(c.campaignId) ?? 'Campaign' : 'No campaign'}{c.taskCount > 0 && ` · ${c.taskCount} task${c.taskCount === 1 ? '' : 's'}`}</span>
                </td>
                <td className="px-3 py-2.5"><PlatformChips item={c} compact /></td>
                <td className="px-3 py-2.5">
                  <div className="flex flex-wrap gap-1">
                    <ContentStatusBadge status={c.status} />
                    {c.aiGenerationId && <AiDraftedChip />}
                  </div>
                </td>
                <td className="px-3 py-2.5"><PersonChip member={c.ownerId ? byId.get(c.ownerId) : undefined} /></td>
                <td className="px-4 py-2.5 text-xs whitespace-nowrap text-slate-600">{c.publishAt ? formatPublish(c.publishAt) : <span className="text-slate-400">Not scheduled</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 md:hidden">
        {items.map((c) => (
          <li key={c.id}>
            <Link to={`/studio/${c.id}`} className="block rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
              <p className="text-sm font-medium text-slate-900">{c.title}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <ContentStatusBadge status={c.status} />
                {c.aiGenerationId && <AiDraftedChip />}
                <PlatformChips item={c} compact />
              </div>
              <p className="mt-2 inline-flex items-center gap-1 text-xs text-slate-500">
                <CalendarClock size={12} aria-hidden /> {formatPublish(c.publishAt)}
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

// ---------------------------------------------------------------------------
function CampaignsTab({ campaigns, canManage }: { campaigns: ReturnType<typeof useCampaigns>; canManage: boolean }) {
  const [editing, setEditing] = useState<Campaign | 'new' | null>(null);
  const remove = useDeleteCampaign();
  const [error, setError] = useState<string | null>(null);
  const list = campaigns.data ?? [];

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-600">Group content by campaign to plan and filter it together.</p>
        {canManage && (
          <Button onClick={() => setEditing('new')}>
            <Plus size={16} aria-hidden /> New campaign
          </Button>
        )}
      </div>
      {error && <p role="alert" className="mb-3 text-sm text-rose-700">{error}</p>}
      {campaigns.isLoading ? (
        <Spinner label="Loading campaigns…" />
      ) : campaigns.error ? (
        <ErrorState message={errorMessage(campaigns.error)} onRetry={() => void campaigns.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState icon={<Megaphone size={28} />} title="No campaigns yet">
          {canManage ? 'Create a campaign to group related content.' : 'Managers create campaigns.'}
        </EmptyState>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((c) => (
            <li key={c.id}>
              <Card>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-semibold text-slate-900">{c.name}</h3>
                  <Badge tone={c.status === 'active' ? 'success' : c.status === 'archived' ? 'neutral' : 'info'}>{CAMPAIGN_STATUS_LABELS[c.status]}</Badge>
                </div>
                {c.objective && <p className="mt-1 text-sm text-slate-600">{c.objective}</p>}
                <p className="mt-2 text-xs text-slate-500">
                  {c.startDate ? formatDate(c.startDate) : 'No start'} - {c.endDate ? formatDate(c.endDate) : 'no end'}
                  {c.budget !== null && ` · Budget ₹${c.budget.toLocaleString('en-IN')}`}
                </p>
                <div className="mt-3 flex flex-wrap gap-1">
                  <Link to={`/studio?campaign=${c.id}`} className="rounded-lg px-2 py-1 text-sm font-medium text-brand-700 hover:bg-brand-50">View content</Link>
                  {canManage && (
                    <>
                      <Button variant="ghost" className="px-2 py-1" onClick={() => setEditing(c)} aria-label={`Edit ${c.name}`}>
                        <Pencil size={14} aria-hidden /> Edit
                      </Button>
                      <Button
                        variant="ghost"
                        className="px-2 py-1 text-rose-700 hover:bg-rose-50"
                        aria-label={`Delete ${c.name}`}
                        onClick={() => {
                          if (!window.confirm(`Delete the campaign "${c.name}"? Its content stays, without a campaign.`)) return;
                          remove.mutate(c.id, { onError: (err) => setError(errorMessage(err)) });
                        }}
                      >
                        <Trash2 size={14} aria-hidden /> Delete
                      </Button>
                    </>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {editing && <CampaignDialog campaign={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function CampaignDialog({ campaign, onClose }: { campaign?: Campaign; onClose: () => void }) {
  const create = useCreateCampaign();
  const update = useUpdateCampaign();
  const [form, setForm] = useState({
    name: campaign?.name ?? '',
    objective: campaign?.objective ?? '',
    startDate: campaign?.startDate ?? '',
    endDate: campaign?.endDate ?? '',
    budget: campaign?.budget?.toString() ?? '',
    status: campaign?.status ?? 'planned',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const busy = create.isPending || update.isPending;
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = CampaignCreateSchema.safeParse({
      name: form.name,
      objective: form.objective,
      startDate: form.startDate || null,
      endDate: form.endDate || null,
      budget: form.budget.trim() === '' ? null : Number(form.budget),
      status: form.status,
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const i of parsed.error.issues) next[String(i.path[0])] ??= i.message;
      setErrors(next);
      return;
    }
    setErrors({});
    try {
      if (campaign) await update.mutateAsync({ id: campaign.id, patch: parsed.data as Partial<CampaignInput> });
      else await create.mutateAsync(parsed.data);
      onClose();
    } catch (err) {
      setServerError(errorMessage(err));
    }
  }

  return (
    <Modal
      title={campaign ? 'Edit campaign' : 'New campaign'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="campaign-form" disabled={busy}>{busy ? 'Saving…' : campaign ? 'Save changes' : 'Create campaign'}</Button>
        </>
      }
    >
      <form id="campaign-form" onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="cp-name" error={errors.name} className="sm:col-span-2">
          <input id="cp-name" className={inputClass} value={form.name} maxLength={120} onChange={(e) => set('name', e.target.value)} />
        </Field>
        <Field label="Objective" htmlFor="cp-objective" className="sm:col-span-2">
          <textarea id="cp-objective" rows={2} className={inputClass} value={form.objective} onChange={(e) => set('objective', e.target.value)} />
        </Field>
        <Field label="Start date" htmlFor="cp-start">
          <input id="cp-start" type="date" className={inputClass} value={form.startDate} onChange={(e) => set('startDate', e.target.value)} />
        </Field>
        <Field label="End date" htmlFor="cp-end" error={errors.endDate}>
          <input id="cp-end" type="date" className={inputClass} value={form.endDate} onChange={(e) => set('endDate', e.target.value)} />
        </Field>
        <Field label="Budget (₹, optional)" htmlFor="cp-budget" error={errors.budget}>
          <input id="cp-budget" type="number" min={0} inputMode="decimal" className={inputClass} value={form.budget} onChange={(e) => set('budget', e.target.value)} />
        </Field>
        <Field label="Status" htmlFor="cp-status">
          <select id="cp-status" className={inputClass} value={form.status} onChange={(e) => set('status', e.target.value)}>
            {CAMPAIGN_STATUSES.map((s) => (
              <option key={s} value={s}>{CAMPAIGN_STATUS_LABELS[s]}</option>
            ))}
          </select>
        </Field>
        {serverError && <p role="alert" className="text-sm text-rose-700 sm:col-span-2">{serverError}</p>}
      </form>
    </Modal>
  );
}

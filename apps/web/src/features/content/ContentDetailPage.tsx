import { useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, CalendarClock, Copy, ExternalLink, ListChecks, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import {
  CONTENT_FORMAT_LABELS,
  CONTENT_PLATFORM_LABELS,
  CONTENT_STATUS_LABELS,
  CONTENT_TRANSITIONS,
  can,
  canEditContent,
  canReschedule,
  checkContentTransition,
  checkVariants,
  readyToSchedule,
  readyToSubmit,
  type ContentActivity,
  type ContentDetailResponse,
  type ContentFormat,
  type ContentPlatform,
  type ContentStatus,
  type Member,
} from '@mos/shared';
import { useSession } from '../../lib/session';
import {
  useCampaigns,
  useContent,
  useContentStatus,
  useDeleteContent,
  useDeleteVariant,
  useDuplicateContent,
  useSaveVariant,
  useUpdateContent,
} from '../../lib/content-queries';
import { useCreateTask, useMembers } from '../../lib/queries';
import { useGeneration } from '../../lib/ai-queries';
import { ApiError, errorMessage } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { Badge, Button, Card, EmptyState, ErrorState, Field, Spinner, inputClass } from '../../components/ui';
import { Modal } from '../../components/ui/Modal';
import { cn } from '../../lib/cn';
import { TaskFormDialog } from '../tasks/TaskFormDialog';
import { PersonChip, StatusBadge, memberMap } from '../tasks/task-ui';
import { ContentFormDialog } from './ContentFormDialog';
import { RescheduleDialog } from './RescheduleDialog';
import { VariantEditor } from './VariantEditor';
import { AiDraftedChip, ContentStatusBadge, PlatformChip, formatPublish } from './content-ui';

const ACTION_LABEL = (from: ContentStatus, to: ContentStatus): string => {
  switch (to) {
    case 'draft':
      return 'Back to draft';
    case 'planned':
      return from === 'draft' ? 'Mark as planned' : 'Back to planned';
    case 'in_production':
      return from === 'needs_revision' ? 'Resume production' : 'Start production';
    case 'submitted':
      return 'Submit for review';
    case 'approved':
      return from === 'submitted' ? 'Approve' : from === 'scheduled' ? 'Unschedule' : 'Back to approved';
    case 'needs_revision':
      return from === 'approved' ? 'Reopen for changes' : 'Request changes';
    case 'scheduled':
      return from === 'failed' ? 'Schedule again' : 'Schedule';
    case 'published':
      return 'Mark as published';
    case 'failed':
      return 'Mark as failed';
  }
};
const PRIMARY = new Set<ContentStatus>(['submitted', 'approved', 'scheduled', 'published', 'in_production']);

function describe(a: ContentActivity): string {
  switch (a.event) {
    case 'created':
      return 'created this content';
    case 'duplicated':
      return 'created this as a copy';
    case 'status_changed':
      return a.toStatus === 'needs_revision'
        ? 'requested changes'
        : `moved it from ${CONTENT_STATUS_LABELS[a.fromStatus ?? 'draft']} to ${CONTENT_STATUS_LABELS[a.toStatus ?? 'draft']}`;
    case 'updated': {
      const f = Array.isArray(a.detail.fields) ? (a.detail.fields as string[]) : [];
      return f.length ? `updated ${f.join(', ')}` : 'updated the details';
    }
    case 'rescheduled':
      return `rescheduled it to ${a.detail.to ? formatPublish(String(a.detail.to)) : 'no date'}`;
    case 'variant_saved':
    case 'variant_removed': {
      const p = CONTENT_PLATFORM_LABELS[a.detail.platform as keyof typeof CONTENT_PLATFORM_LABELS] ?? String(a.detail.platform);
      const f = CONTENT_FORMAT_LABELS[a.detail.format as keyof typeof CONTENT_FORMAT_LABELS] ?? String(a.detail.format);
      return `${a.event === 'variant_saved' ? 'saved' : 'removed'} the ${p} ${f} version`;
    }
    case 'task_created':
      return `added the production task "${String(a.detail.title ?? '')}"`;
  }
}

export function ContentDetailPage() {
  const { contentId = '' } = useParams();
  const { data, isLoading, error, refetch } = useContent(contentId);
  const members = useMembers();
  if (isLoading) return <Spinner label="Loading content…" />;
  if (error) {
    if (error instanceof ApiError && error.status === 404) {
      return (
        <EmptyState title="Content not found">
          It may have been deleted.{' '}
          <Link to="/studio" className="font-medium text-brand-700 underline">
            Back to Content Studio
          </Link>
        </EmptyState>
      );
    }
    return <ErrorState message={errorMessage(error)} onRetry={() => void refetch()} />;
  }
  if (!data) return null;
  // Keyed by content: tabs and unsaved editor state never carry over to another item.
  return <Detail key={data.content.id} data={data} memberList={members.data ?? []} />;
}

function Detail({ data, memberList }: { data: ContentDetailResponse; memberList: Member[] }) {
  const { content, variants, media, activity, tasks, mediaHidden } = data;
  const { user, role, workspace } = useSession();
  const navigate = useNavigate();
  const members = useMemo(() => memberMap(memberList), [memberList]);
  const campaigns = useCampaigns();
  // An AI idea's suggested platform and format, used for the first version only.
  const ideaGen = useGeneration(
    content.aiGenerationId && variants.length === 0 && role && can(role, 'ai:use') ? content.aiGenerationId : null,
  );
  const ideaPayload = ideaGen.data?.feature === 'ideas' && ideaGen.data.appliedVariation !== null
    ? ideaGen.data.review[ideaGen.data.appliedVariation]?.payload
    : undefined;
  const suggestion: { platform: ContentPlatform; format: ContentFormat } | null =
    ideaPayload?.kind === 'idea' && ideaPayload.platform && ideaPayload.format ? { platform: ideaPayload.platform, format: ideaPayload.format } : null;
  const [now] = useState(() => Date.now());
  const [tab, setTab] = useState<string>(variants[0]?.id ?? 'new');
  const [dialog, setDialog] = useState<null | 'edit' | 'revise' | 'publish' | 'reschedule' | 'task'>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const status = useContentStatus(content.id);
  const update = useUpdateContent(content.id);
  const saveVariant = useSaveVariant(content.id);
  const deleteVariant = useDeleteVariant(content.id);
  const duplicate = useDuplicateContent();
  const remove = useDeleteContent();
  const createTask = useCreateTask();

  if (!user || !role) return null;
  const actor = { role, isOwner: content.ownerId === user.id, isReviewer: content.reviewerId === user.id };
  const editable = canEditContent(content.status, actor);
  const reschedulable = canReschedule(content.status, actor);
  const isManager = can(role, 'content:approve');
  const canDelete = isManager || (content.ownerId === user.id && content.status === 'draft');
  const campaign = campaigns.data?.find((c) => c.id === content.campaignId);
  const checks = checkVariants(variants, media);
  const errorCount = checks.reduce((n, c) => n + c.issues.filter((i) => i.level === 'error').length, 0);
  const accountName = workspace?.name ?? 'Your account';

  const moves = CONTENT_TRANSITIONS[content.status].filter((to) => checkContentTransition(content.status, to, actor).ok);
  const blockedReason = (to: ContentStatus): string | null => {
    if (to === 'submitted') {
      const r = readyToSubmit(variants);
      return r.ok ? null : r.reason;
    }
    if (to === 'scheduled') {
      if (mediaHidden) return null; // the server checks it
      const r = readyToSchedule(content, variants, media, now);
      return r.ok ? null : r.reason;
    }
    return null;
  };

  async function move(to: ContentStatus, extra: { note?: string; publishedUrl?: string } = {}) {
    setActionError(null);
    try {
      await status.mutateAsync({ status: to, ...extra });
      setDialog(null);
    } catch (err) {
      setActionError(errorMessage(err));
    }
  }

  const taken = variants.map((v) => `${v.platform}:${v.format}`);
  const current = variants.find((v) => v.id === tab);

  return (
    <div className="mx-auto max-w-6xl">
      <Link to="/studio" className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft size={15} aria-hidden /> Content Studio
      </Link>

      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold break-words text-slate-900">{content.title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <ContentStatusBadge status={content.status} />
            {(content.aiGenerationId || variants.some((v) => v.aiGenerationId)) && <AiDraftedChip />}
            {variants.map((v) => (
              <PlatformChip key={v.id} platform={v.platform} format={v.format} />
            ))}
            <span className="inline-flex items-center gap-1 text-slate-500">
              <CalendarClock size={14} aria-hidden /> {formatPublish(content.publishAt)}
            </span>
            {content.revisionCount > 0 && <Badge tone="warning">{content.revisionCount} {content.revisionCount === 1 ? 'revision' : 'revisions'}</Badge>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {can(role, 'ai:use') && content.status === 'draft' && editable && (
            <Link
              to={`/ai?${new URLSearchParams({ contentId: content.id, ...(current ? { platform: current.platform, format: current.format } : {}) })}`}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50"
            >
              <Sparkles size={15} aria-hidden /> Draft with AI
            </Link>
          )}
          {editable && (
            <Button variant="secondary" onClick={() => setDialog('edit')}>
              <Pencil size={15} aria-hidden /> Edit details
            </Button>
          )}
          {reschedulable && (
            <Button variant="secondary" onClick={() => setDialog('reschedule')}>
              <CalendarClock size={15} aria-hidden /> Reschedule
            </Button>
          )}
          {can(role, 'content:create') && (
            <Button
              variant="secondary"
              disabled={duplicate.isPending}
              onClick={async () => {
                try {
                  const copy = await duplicate.mutateAsync(content.id);
                  navigate(`/studio/${copy.id}`);
                } catch (err) {
                  setActionError(errorMessage(err));
                }
              }}
            >
              <Copy size={15} aria-hidden /> Duplicate
            </Button>
          )}
          {canDelete && (
            <Button
              variant="ghost"
              className="text-rose-700 hover:bg-rose-50"
              onClick={async () => {
                if (!window.confirm(`Delete "${content.title}"? Its platform versions and history are removed; linked tasks are kept.`)) return;
                try {
                  await remove.mutateAsync(content.id);
                  navigate('/studio');
                } catch (err) {
                  setActionError(errorMessage(err));
                }
              }}
            >
              <Trash2 size={15} aria-hidden /> Delete
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <Card
            title={`Platform versions${variants.length ? ` (${variants.length})` : ''}`}
            action={errorCount > 0 ? <Badge tone="danger">{errorCount} {errorCount === 1 ? 'error' : 'errors'}</Badge> : variants.length ? <Badge tone="success">Ready</Badge> : undefined}
          >
            <div role="tablist" aria-label="Platform versions" className="-mx-4 mb-4 flex gap-1 overflow-x-auto border-b border-slate-100 px-4">
              {variants.map((v) => {
                const issues = checks.find((c) => c.variantId === v.id)?.issues ?? [];
                const bad = issues.some((i) => i.level === 'error');
                return (
                  <button
                    key={v.id}
                    type="button"
                    role="tab"
                    aria-selected={tab === v.id}
                    onClick={() => setTab(v.id)}
                    className={cn(
                      '-mb-px inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm whitespace-nowrap',
                      tab === v.id ? 'border-brand-600 font-medium text-brand-700' : 'border-transparent text-slate-600 hover:text-slate-900',
                    )}
                  >
                    {CONTENT_PLATFORM_LABELS[v.platform]} {CONTENT_FORMAT_LABELS[v.format]}
                    {bad && <span className="h-2 w-2 rounded-full bg-rose-500" aria-label="has errors" />}
                  </button>
                );
              })}
              {editable && taken.length < 9 && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'new'}
                  onClick={() => setTab('new')}
                  className={cn(
                    '-mb-px inline-flex shrink-0 items-center gap-1 border-b-2 px-3 py-2 text-sm whitespace-nowrap',
                    tab === 'new' ? 'border-brand-600 font-medium text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-900',
                  )}
                >
                  <Plus size={14} aria-hidden /> Add version
                </button>
              )}
            </div>
            {current ? (
              <VariantEditor
                key={`${current.id}-${current.updatedAt}`}
                variant={current}
                library={media}
                taken={taken}
                editable={editable}
                accountName={accountName}
                onSave={(input) => saveVariant.mutateAsync({ id: current.id, input })}
                onDelete={async () => {
                  await deleteVariant.mutateAsync(current.id);
                  setTab(variants.find((v) => v.id !== current.id)?.id ?? 'new');
                }}
              />
            ) : editable ? (
              <VariantEditor
                key={`new-${content.id}-${variants.length}-${suggestion ? `${suggestion.platform}:${suggestion.format}` : 'default'}`}
                library={media}
                taken={taken}
                initialPlatform={suggestion?.platform}
                initialFormat={suggestion?.format}
                note={suggestion ? `Suggested by the AI idea: ${CONTENT_PLATFORM_LABELS[suggestion.platform]} ${CONTENT_FORMAT_LABELS[suggestion.format]}` : undefined}
                editable
                accountName={accountName}
                onSave={async (input) => {
                  const v = await saveVariant.mutateAsync({ input });
                  setTab(v.id);
                }}
              />
            ) : (
              <EmptyState title="No platform versions yet">The owner adds a caption and media for each platform.</EmptyState>
            )}
          </Card>

          <Card
            title={`Production tasks${tasks.length ? ` (${tasks.length})` : ''}`}
            action={
              can(role, 'tasks:create') ? (
                <Button variant="ghost" className="px-2 py-1" onClick={() => setDialog('task')}>
                  <ListChecks size={15} aria-hidden /> Create production task
                </Button>
              ) : undefined
            }
          >
            {tasks.length === 0 ? (
              <p className="text-sm text-slate-400">
                {can(role, 'tasks:create') ? 'Break the work into tasks for designers, editors and writers.' : 'No production tasks you can see.'}
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {tasks.map((t) => (
                  <li key={t.id} className="flex flex-wrap items-center gap-3 py-2">
                    <Link to={`/tasks/${t.id}`} className="min-w-0 flex-1 truncate text-sm font-medium text-slate-800 hover:text-brand-700">
                      {t.title}
                    </Link>
                    <PersonChip member={t.assigneeId ? members.get(t.assigneeId) : undefined} />
                    <StatusBadge status={t.status} />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="History">
            <ol className="space-y-2.5">
              {[...activity].reverse().map((a) => (
                <li key={a.id} className="flex gap-2 text-sm">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-slate-300" aria-hidden />
                  <div className="text-slate-600">
                    <span className="font-medium text-slate-800">{a.actorId ? members.get(a.actorId)?.name ?? 'Someone' : 'System'}</span>{' '}
                    {describe(a)}
                    <span className="ml-1.5 text-xs text-slate-400">{formatDateTime(a.createdAt)}</span>
                    {a.comment && <p className="mt-1 rounded-lg bg-amber-50 px-3 py-2 text-amber-900">{a.comment}</p>}
                  </div>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <div className="min-w-0 space-y-6">
          <Card title="Status">
            <div className="space-y-3">
              <ContentStatusBadge status={content.status} />
              {content.status === 'published' && content.publishedUrl && (
                <a href={content.publishedUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-sm text-brand-700 hover:underline">
                  <ExternalLink size={14} aria-hidden /> View the live post
                </a>
              )}
              {moves.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {moves.map((to) => {
                    const reason = blockedReason(to);
                    const special = to === 'needs_revision' ? 'revise' : to === 'published' ? 'publish' : null;
                    return (
                      <Button
                        key={to}
                        variant={PRIMARY.has(to) && to !== 'in_production' ? 'primary' : 'secondary'}
                        disabled={status.isPending || !!reason}
                        title={reason ?? undefined}
                        onClick={() => (special ? setDialog(special) : void move(to))}
                      >
                        {ACTION_LABEL(content.status, to)}
                      </Button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-sm text-slate-500">
                  {content.status === 'published'
                    ? 'Published content is final.'
                    : content.status === 'submitted'
                      ? 'Waiting for the reviewer.'
                      : content.status === 'approved'
                        ? 'Approved. The publishing team schedules it.'
                        : 'Only the owner or a manager can move this content.'}
                </p>
              )}
              {moves.map(blockedReason).filter(Boolean).slice(0, 1).map((r) => (
                <p key={r} className="text-sm text-amber-800">
                  {r}
                </p>
              ))}
              {content.status === 'scheduled' && (
                <p className="text-xs text-slate-500">Automatic publishing arrives in Phase 8. Until then, post it yourself and mark it published here.</p>
              )}
              {actionError && (
                <p role="alert" className="text-sm text-rose-700">
                  {actionError}
                </p>
              )}
            </div>
          </Card>

          <Card title="Details">
            <dl className="space-y-3 text-sm">
              <DetailRow label="Campaign">{campaign?.name ?? 'None'}</DetailRow>
              {content.objective && <DetailRow label="Objective">{content.objective}</DetailRow>}
              {content.brief && <DetailRow label="Brief"><span className="whitespace-pre-wrap">{content.brief}</span></DetailRow>}
              {content.cta && <DetailRow label="Call to action">{content.cta}</DetailRow>}
              <DetailRow label="Owner">
                <PersonChip member={content.ownerId ? members.get(content.ownerId) : undefined} />
              </DetailRow>
              <DetailRow label="Reviewer">
                <PersonChip member={content.reviewerId ? members.get(content.reviewerId) : undefined} fallback="Any manager" />
              </DetailRow>
              <div className="grid grid-cols-2 gap-3">
                <DetailRow label="Due">{content.dueAt ? formatDate(content.dueAt) : '-'}</DetailRow>
                <DetailRow label="Publish">{content.publishAt ? formatPublish(content.publishAt) : '-'}</DetailRow>
              </div>
            </dl>
          </Card>
        </div>
      </div>

      {dialog === 'edit' && (
        <ContentFormDialog
          content={content}
          members={memberList}
          campaigns={campaigns.data ?? []}
          canPickOwner={isManager}
          canEditPublish={reschedulable}
          onClose={() => setDialog(null)}
          onSubmit={(input) => {
            const { status: _s, ...fields } = input;
            const patch = Object.fromEntries(
              Object.entries(fields).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify((content as unknown as Record<string, unknown>)[k])),
            );
            if (!reschedulable) delete patch.publishAt;
            return Object.keys(patch).length ? update.mutateAsync(patch) : Promise.resolve();
          }}
        />
      )}
      {dialog === 'reschedule' && <RescheduleDialog item={content} onClose={() => setDialog(null)} />}
      {dialog === 'revise' && (
        <NoteDialog
          title={content.status === 'approved' ? 'Reopen for changes' : 'Request changes'}
          label="What needs to change?"
          hint={
            // Nobody is notified about their own action (same rule as everywhere else).
            content.ownerId === user.id
              ? 'You own this content, so no notification is sent. The note is saved in the history.'
              : 'The owner sees this in their notifications and in the history.'
          }
          required
          confirm="Send back for changes"
          busy={status.isPending}
          error={actionError}
          onClose={() => {
            setDialog(null);
            setActionError(null);
          }}
          onSubmit={(note) => void move('needs_revision', { note })}
        />
      )}
      {dialog === 'publish' && (
        <NoteDialog
          title="Mark as published"
          label="Link to the live post (optional)"
          hint="Confirm only once the post is actually live."
          confirm="Mark as published"
          url
          busy={status.isPending}
          error={actionError}
          onClose={() => {
            setDialog(null);
            setActionError(null);
          }}
          onSubmit={(value) => void move('published', value ? { publishedUrl: value } : {})}
        />
      )}
      {dialog === 'task' && (
        <TaskFormDialog
          members={memberList}
          initial={{ title: `${content.title}: `, brief: content.brief, contentId: content.id, platform: variants[0]?.platform ?? 'internal', dueAt: content.dueAt }}
          onClose={() => setDialog(null)}
          onSubmit={(input) => createTask.mutateAsync({ ...input, contentId: content.id })}
        />
      )}
    </div>
  );
}

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="mb-0.5 text-xs text-slate-500">{label}</dt>
      <dd className="text-slate-800">{children}</dd>
    </div>
  );
}

function NoteDialog({
  title,
  label,
  hint,
  confirm,
  required,
  url,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  title: string;
  label: string;
  hint: string;
  confirm: string;
  required?: boolean;
  url?: boolean;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (value: string) => void;
}) {
  const [value, setValue] = useState('');
  const [touched, setTouched] = useState(false);
  const empty = value.trim().length === 0;
  const badUrl = url && !empty && !/^https?:\/\/\S+$/i.test(value.trim());
  const localError = touched && required && empty ? 'Explain what needs to change.' : badUrl ? 'Enter a full link starting with https://' : null;
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy}
            onClick={() => {
              setTouched(true);
              if ((required && empty) || badUrl) return;
              onSubmit(value.trim());
            }}
          >
            {busy ? 'Saving…' : confirm}
          </Button>
        </>
      }
    >
      <Field label={label} htmlFor="note-value" hint={hint} error={localError ?? error ?? undefined}>
        {url ? (
          <input id="note-value" type="url" className={inputClass} placeholder="https://" value={value} onChange={(e) => setValue(e.target.value)} />
        ) : (
          <textarea id="note-value" rows={4} className={inputClass} value={value} maxLength={2000} onChange={(e) => setValue(e.target.value)} />
        )}
      </Field>
    </Modal>
  );
}

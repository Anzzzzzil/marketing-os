import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Download,
  ExternalLink,
  FileUp,
  Link2,
  Paperclip,
  Pencil,
  Trash2,
} from 'lucide-react';
import {
  ALLOWED_ATTACHMENT_TYPES,
  MAX_ATTACHMENT_BYTES,
  TASK_PLATFORM_LABELS,
  TASK_STATUS_LABELS,
  TASK_TRANSITIONS,
  LinkAttachmentSchema,
  can as roleCan,
  checkTaskTransition,
  type Member,
  type Task,
  type TaskActivity,
  type TaskAttachment,
  type TaskStatus,
  TASK_DELIVERABLE_LABELS,
} from '@mos/shared';
import { useSession } from '../../lib/session';
import {
  useAddComment,
  useAddLink,
  useAttachmentUrl,
  useChangeStatus,
  useDeleteAttachment,
  useMembers,
  useTask,
  useUpdateTask,
  useUploadFile,
} from '../../lib/queries';
import { ApiError, errorMessage } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { Avatar, Badge, Button, Card, EmptyState, ErrorState, Field, Spinner, inputClass } from '../../components/ui';
import { Modal } from '../../components/ui/Modal';
import { DueLabel, PersonChip, PriorityBadge, StatusBadge, memberMap } from './task-ui';
import { TaskFormDialog } from './TaskFormDialog';

const ACTION_LABEL: Record<TaskStatus, (from: TaskStatus) => string> = {
  in_progress: (from) => (from === 'assigned' ? 'Start work' : from === 'blocked' ? 'Unblock' : 'Resume work'),
  submitted: () => 'Submit for review',
  approved: () => 'Approve',
  needs_revision: () => 'Request changes',
  completed: () => 'Mark complete',
  blocked: () => 'Mark blocked',
  assigned: () => 'Reset',
};

const PRIMARY: ReadonlySet<TaskStatus> = new Set(['in_progress', 'submitted', 'approved', 'completed']);

function formatBytes(n: number | null): string {
  if (n === null) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function describe(a: TaskActivity, members: Map<string, Member>): string {
  const name = (id: unknown) => (typeof id === 'string' ? members.get(id)?.name : undefined) ?? 'nobody';
  switch (a.event) {
    case 'created':
      return 'created this task';
    case 'status_changed':
      return a.toStatus === 'needs_revision'
        ? 'requested changes'
        : `moved it from ${TASK_STATUS_LABELS[a.fromStatus ?? 'assigned']} to ${TASK_STATUS_LABELS[a.toStatus ?? 'assigned']}`;
    case 'assigned':
      return `reassigned it from ${name(a.detail.from)} to ${name(a.detail.to)}`;
    case 'updated': {
      const fields = Array.isArray(a.detail.fields) ? (a.detail.fields as string[]) : [];
      return fields.length ? `updated ${fields.join(', ')}` : 'updated the task';
    }
    case 'file_added':
      return `added ${a.detail.kind === 'link' ? 'a link' : 'a file'}: ${String(a.detail.name ?? '')}`;
    case 'comment':
      return 'commented';
  }
}

export function TaskDetailPage() {
  const { taskId = '' } = useParams();
  const { data, isLoading, error, refetch } = useTask(taskId);
  const members = useMembers();
  const byId = useMemo(() => memberMap(members.data), [members.data]);

  if (isLoading) return <Spinner label="Loading task…" />;
  if (error) {
    if (error instanceof ApiError && error.status === 404) {
      return (
        <EmptyState title="Task not found">
          It may have been removed, or it isn't shared with you.{' '}
          <Link to="/tasks" className="font-medium text-brand-700 underline">
            Back to tasks
          </Link>
        </EmptyState>
      );
    }
    return <ErrorState message={errorMessage(error)} onRetry={() => void refetch()} />;
  }
  if (!data) return null;
  return <TaskDetail task={data.task} activity={data.activity} attachments={data.attachments} members={byId} memberList={members.data ?? []} />;
}

function TaskDetail({
  task,
  activity,
  attachments,
  members,
  memberList,
}: {
  task: Task;
  activity: TaskActivity[];
  attachments: TaskAttachment[];
  members: Map<string, Member>;
  memberList: Member[];
}) {
  const { user, role } = useSession();
  const [now] = useState(() => Date.now());
  const [editing, setEditing] = useState(false);
  const [revising, setRevising] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const changeStatus = useChangeStatus(task.id);
  const updateTask = useUpdateTask(task.id);

  if (!user || !role) return null;
  const isManager = roleCan(role, 'tasks:assign');
  const isAssignee = task.assigneeId === user.id;
  const actor = { role, isAssignee, isReviewer: task.reviewerId === user.id };
  const actions = TASK_TRANSITIONS[task.status].filter((to) => checkTaskTransition(task.status, to, actor).ok);

  async function move(to: TaskStatus, note?: string) {
    setActionError(null);
    try {
      await changeStatus.mutateAsync({ status: to, note });
      setRevising(false);
    } catch (err) {
      setActionError(errorMessage(err));
    }
  }

  const comments = activity.filter((a) => a.event === 'comment' || (a.event === 'status_changed' && a.comment));

  return (
    <div className="mx-auto max-w-6xl">
      <Link to="/tasks" className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft size={15} aria-hidden /> All tasks
      </Link>

      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold break-words text-slate-900">{task.title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <StatusBadge status={task.status} />
            <PriorityBadge priority={task.priority} />
            <Badge>{TASK_PLATFORM_LABELS[task.platform]}</Badge>
            <DueLabel task={task} now={now} />
            {task.revisionCount > 0 && (
              <Badge tone="warning">
                {task.revisionCount} {task.revisionCount === 1 ? 'revision' : 'revisions'}
              </Badge>
            )}
          </div>
        </div>
        {isManager && (
          <Button variant="secondary" onClick={() => setEditing(true)}>
            <Pencil size={15} aria-hidden /> Edit
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          {task.contentId && (
            <Link
              to={`/studio/${task.contentId}`}
              className="flex items-center gap-2 rounded-xl border border-brand-100 bg-brand-50 px-4 py-3 text-sm text-brand-800 hover:bg-brand-100"
            >
              <ExternalLink size={15} aria-hidden /> Production task for a content item. Open the content
            </Link>
          )}
          <Card title="Brief">
            {task.brief ? (
              <p className="text-sm whitespace-pre-wrap text-slate-700">{task.brief}</p>
            ) : (
              <p className="text-sm text-slate-400">No brief yet.</p>
            )}
            {task.acceptanceCriteria && (
              <div className="mt-4 rounded-lg bg-slate-50 p-3">
                <h3 className="mb-1 text-xs font-semibold tracking-wide text-slate-500 uppercase">Acceptance criteria</h3>
                <p className="text-sm whitespace-pre-wrap text-slate-700">{task.acceptanceCriteria}</p>
              </div>
            )}
          </Card>

          <Attachments task={task} attachments={attachments} members={members} canRemoveAny={isManager} />

          <Discussion task={task} comments={comments} members={members} />

          <Card title="History">
            <ol className="space-y-2.5">
              {[...activity].reverse().map((a) => (
                <li key={a.id} className="flex gap-2 text-sm">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-slate-300" aria-hidden />
                  <p className="text-slate-600">
                    <span className="font-medium text-slate-800">{a.actorId ? members.get(a.actorId)?.name ?? 'Someone' : 'System'}</span>{' '}
                    {describe(a, members)}
                    <span className="ml-1.5 text-xs text-slate-400">{formatDateTime(a.createdAt)}</span>
                  </p>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <div className="min-w-0 space-y-6">
          <Card title="Status">
            <div className="space-y-3">
              <StatusBadge status={task.status} />
              {actions.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {actions.map((to) =>
                    to === 'needs_revision' ? (
                      <Button key={to} variant="secondary" onClick={() => setRevising(true)} disabled={changeStatus.isPending}>
                        {ACTION_LABEL[to](task.status)}
                      </Button>
                    ) : (
                      <Button
                        key={to}
                        variant={PRIMARY.has(to) ? 'primary' : 'secondary'}
                        onClick={() => void move(to)}
                        disabled={changeStatus.isPending}
                      >
                        {ACTION_LABEL[to](task.status)}
                      </Button>
                    ),
                  )}
                </div>
              ) : (
                <p className="text-sm text-slate-500">
                  {task.status === 'completed'
                    ? 'This task is complete.'
                    : task.status === 'submitted'
                      ? 'Waiting for the reviewer.'
                      : 'Only the assignee or a manager can move this task.'}
                </p>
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
              <div>
                <dt className="mb-1 text-xs text-slate-500">Assignee</dt>
                <dd>
                  <PersonChip member={task.assigneeId ? members.get(task.assigneeId) : undefined} />
                </dd>
              </div>
              <div>
                <dt className="mb-1 text-xs text-slate-500">Reviewer</dt>
                <dd>
                  <PersonChip member={task.reviewerId ? members.get(task.reviewerId) : undefined} fallback="Any manager" />
                </dd>
              </div>
              {task.collaboratorIds.length > 0 && (
                <div>
                  <dt className="mb-1 text-xs text-slate-500">Collaborators</dt>
                  <dd className="flex flex-col gap-1.5">
                    {task.collaboratorIds.map((id) => (
                      <PersonChip key={id} member={members.get(id)} fallback="Team member" />
                    ))}
                  </dd>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <dt className="text-xs text-slate-500">Start</dt>
                  <dd className="text-slate-800">{task.startAt ? formatDate(task.startAt) : '-'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Due</dt>
                  <dd className="text-slate-800">{task.dueAt ? formatDate(task.dueAt) : '-'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Planned effort</dt>
                  <dd className="text-slate-800">{task.plannedEffortHours !== null ? `${task.plannedEffortHours} h` : '-'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">First submitted</dt>
                  <dd className="text-slate-800">{task.submittedAt ? formatDate(task.submittedAt) : '-'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Deliverable</dt>
                  <dd className="text-slate-800">{task.deliverable ? TASK_DELIVERABLE_LABELS[task.deliverable] : '-'}</dd>
                </div>
              </div>
            </dl>
          </Card>

          <ProgressCard key={task.progress ?? 'none'} task={task} editable={isAssignee || isManager} onSave={(progress) => updateTask.mutateAsync({ progress })} />
        </div>
      </div>

      {editing && (
        <TaskFormDialog
          task={task}
          members={memberList}
          onClose={() => setEditing(false)}
          onSubmit={(input) => updateTask.mutateAsync(input)}
        />
      )}
      {revising && (
        <RevisionDialog
          busy={changeStatus.isPending}
          error={actionError}
          onClose={() => {
            setRevising(false);
            setActionError(null);
          }}
          onSubmit={(note) => void move('needs_revision', note)}
        />
      )}
    </div>
  );
}

function RevisionDialog({
  busy,
  error,
  onClose,
  onSubmit,
}: {
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (note: string) => void;
}) {
  const [note, setNote] = useState('');
  const [touched, setTouched] = useState(false);
  const empty = note.trim().length === 0;
  return (
    <Modal
      title="Request changes"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              setTouched(true);
              if (!empty) onSubmit(note.trim());
            }}
            disabled={busy}
          >
            {busy ? 'Sending…' : 'Send back for changes'}
          </Button>
        </>
      }
    >
      <Field
        label="What needs to change?"
        htmlFor="revision-note"
        hint="The assignee sees this in their notifications and in the task discussion."
        error={touched && empty ? 'Explain what needs to change.' : (error ?? undefined)}
      >
        <textarea id="revision-note" rows={4} className={inputClass} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Modal>
  );
}

function ProgressCard({ task, editable, onSave }: { task: Task; editable: boolean; onSave: (progress: number) => Promise<unknown> }) {
  const [value, setValue] = useState(task.progress ?? 0);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = value !== (task.progress ?? 0);

  return (
    <Card title="Progress">
      <p className="mb-2 text-xs text-slate-500">A rough guide only - the status shows where the task really is.</p>
      <div className="flex items-center gap-3">
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={value}
          disabled={!editable || task.status === 'completed'}
          onChange={(e) => setValue(Number(e.target.value))}
          aria-label="Progress percentage"
          className="flex-1 accent-brand-600"
        />
        <span className="w-10 text-right text-sm tabular-nums text-slate-700">{value}%</span>
      </div>
      {editable && dirty && (
        <Button
          className="mt-3"
          variant="secondary"
          disabled={saving}
          onClick={async () => {
            setSaving(true);
            setError(null);
            try {
              await onSave(value);
            } catch (err) {
              setError(errorMessage(err));
            } finally {
              setSaving(false);
            }
          }}
        >
          {saving ? 'Saving…' : 'Save progress'}
        </Button>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-rose-700">
          {error}
        </p>
      )}
    </Card>
  );
}

function Discussion({ task, comments, members }: { task: Task; comments: TaskActivity[]; members: Map<string, Member> }) {
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const addComment = useAddComment(task.id);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    setError(null);
    try {
      await addComment.mutateAsync(body.trim());
      setBody('');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Card title={`Discussion${comments.length ? ` (${comments.length})` : ''}`}>
      {comments.length === 0 ? (
        <p className="mb-4 text-sm text-slate-400">No comments yet.</p>
      ) : (
        <ol className="mb-4 space-y-4">
          {comments.map((c) => {
            const author = c.actorId ? members.get(c.actorId) : undefined;
            const revision = c.event === 'status_changed';
            return (
              <li key={c.id} className="flex gap-3">
                <Avatar initials={author?.initials ?? '?'} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-slate-500">
                    <span className="font-medium text-slate-800">{author?.name ?? 'Someone'}</span> · {formatDateTime(c.createdAt)}
                    {revision && (
                      <span className="ml-2">
                        <Badge tone="warning">Change request</Badge>
                      </span>
                    )}
                  </p>
                  <p className="mt-1 text-sm break-words whitespace-pre-wrap text-slate-700">{c.comment}</p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <form onSubmit={submit} className="space-y-2">
        <label htmlFor="comment-body" className="sr-only">
          Add a comment
        </label>
        <textarea
          id="comment-body"
          rows={2}
          className={inputClass}
          placeholder="Add a comment, question or update…"
          value={body}
          maxLength={4000}
          onChange={(e) => setBody(e.target.value)}
        />
        <div className="flex items-center justify-between gap-2">
          {error ? (
            <p role="alert" className="text-sm text-rose-700">
              {error}
            </p>
          ) : (
            <span className="text-xs text-slate-400">People on this task are notified.</span>
          )}
          <Button type="submit" disabled={!body.trim() || addComment.isPending}>
            {addComment.isPending ? 'Posting…' : 'Comment'}
          </Button>
        </div>
      </form>
    </Card>
  );
}

const ACCEPT = Object.keys(ALLOWED_ATTACHMENT_TYPES).join(',');

function Attachments({
  task,
  attachments,
  members,
  canRemoveAny,
}: {
  task: Task;
  attachments: TaskAttachment[];
  members: Map<string, Member>;
  canRemoveAny: boolean;
}) {
  const { user } = useSession();
  const upload = useUploadFile(task.id);
  const addLink = useAddLink(task.id);
  const remove = useDeleteAttachment(task.id);
  const getUrl = useAttachmentUrl();
  const fileInput = useRef<HTMLInputElement>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (!ALLOWED_ATTACHMENT_TYPES[file.type]) {
      setError('That file type is not allowed. Use images, videos, PDF, Office files, ZIP or text.');
      return;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setError('Files can be up to 25 MB. Share larger videos as a link.');
      return;
    }
    try {
      await upload.mutateAsync(file);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function open(id: string) {
    setError(null);
    // Open the tab first so pop-up blockers allow it, then point it at the short-lived link.
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    try {
      const url = await getUrl(id);
      if (tab) tab.location.href = url;
      else window.open(url, '_blank', 'noopener');
    } catch (err) {
      tab?.close();
      setError(errorMessage(err));
    }
  }

  return (
    <Card
      title={`Proof of work${attachments.length ? ` (${attachments.length})` : ''}`}
      action={
        <div className="flex gap-1">
          <Button variant="ghost" className="px-2 py-1" onClick={() => setLinkOpen(true)}>
            <Link2 size={15} aria-hidden /> Link
          </Button>
          <Button variant="ghost" className="px-2 py-1" onClick={() => fileInput.current?.click()} disabled={upload.isPending}>
            <FileUp size={15} aria-hidden /> {upload.isPending ? 'Uploading…' : 'Upload'}
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept={ACCEPT}
            className="sr-only"
            tabIndex={-1}
            aria-label="Upload a file"
            onChange={(e) => void onFile(e.target.files?.[0])}
          />
        </div>
      }
    >
      {attachments.length === 0 ? (
        <p className="text-sm text-slate-400">
          Upload drafts or final files (up to 25 MB), or add a link to Drive, Canva or a video.
        </p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {attachments.map((a) => {
            const removable = canRemoveAny || a.uploadedBy === user?.id;
            return (
              <li key={a.id} className="flex items-center gap-3 py-2">
                {a.kind === 'link' ? <Link2 size={16} className="shrink-0 text-slate-400" aria-hidden /> : <Paperclip size={16} className="shrink-0 text-slate-400" aria-hidden />}
                <div className="min-w-0 flex-1">
                  <button type="button" onClick={() => void open(a.id)} className="block max-w-full truncate text-left text-sm font-medium text-brand-700 hover:underline">
                    {a.name}
                  </button>
                  <p className="text-xs text-slate-500">
                    {a.uploadedBy ? members.get(a.uploadedBy)?.name ?? 'Someone' : 'Someone'} · {formatDateTime(a.createdAt)}
                    {a.sizeBytes !== null && ` · ${formatBytes(a.sizeBytes)}`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void open(a.id)}
                  className="rounded p-1.5 text-slate-500 hover:bg-slate-100"
                  aria-label={a.kind === 'link' ? `Open ${a.name}` : `Download ${a.name}`}
                >
                  {a.kind === 'link' ? <ExternalLink size={15} /> : <Download size={15} />}
                </button>
                {removable && (
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm(`Remove "${a.name}"?`)) remove.mutate(a.id, { onError: (err) => setError(errorMessage(err)) });
                    }}
                    className="rounded p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-700"
                    aria-label={`Remove ${a.name}`}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-rose-700">
          {error}
        </p>
      )}
      {linkOpen && (
        <LinkDialog
          onClose={() => setLinkOpen(false)}
          onSubmit={async (link) => {
            await addLink.mutateAsync(link);
            setLinkOpen(false);
          }}
        />
      )}
    </Card>
  );
}

function LinkDialog({ onClose, onSubmit }: { onClose: () => void; onSubmit: (link: { name: string; url: string }) => Promise<void> }) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = LinkAttachmentSchema.safeParse({ name: name || url, url });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const i of parsed.error.issues) next[String(i.path[0])] ??= i.message;
      setErrors(next);
      return;
    }
    setBusy(true);
    try {
      await onSubmit(parsed.data);
    } catch (err) {
      setErrors({ url: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Add a link"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="link-form" disabled={busy}>
            {busy ? 'Adding…' : 'Add link'}
          </Button>
        </>
      }
    >
      <form id="link-form" onSubmit={submit} noValidate className="space-y-4">
        <Field label="Link" htmlFor="link-url" error={errors.url}>
          <input id="link-url" type="url" className={inputClass} placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} />
        </Field>
        <Field label="Label" htmlFor="link-name" hint="Optional, e.g. 'Final cut on Drive'." error={errors.name}>
          <input id="link-name" className={inputClass} value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
}

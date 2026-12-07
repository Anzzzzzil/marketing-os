import { useState, type FormEvent } from 'react';
import {
  TASK_DELIVERABLES,
  TASK_DELIVERABLE_LABELS,
  TASK_PLATFORMS,
  TASK_PLATFORM_LABELS,
  TASK_PRIORITIES,
  TASK_PRIORITY_LABELS,
  TaskCreateSchema,
  type Member,
  type Task,
  type TaskCreateInput,
} from '@mos/shared';
import { Modal } from '../../components/ui/Modal';
import { Button, Field, inputClass } from '../../components/ui';
import { dateInputToIso, isoToDateInput } from './task-ui';
import { errorMessage } from '../../lib/api';

interface FormState {
  title: string;
  brief: string;
  acceptanceCriteria: string;
  platform: Task['platform'];
  deliverable: string;
  priority: Task['priority'];
  assigneeId: string;
  reviewerId: string;
  collaboratorIds: string[];
  startAt: string;
  dueAt: string;
  plannedEffortHours: string;
}

export type TaskFormInitial = Partial<Pick<Task, 'title' | 'brief' | 'platform' | 'dueAt' | 'contentId'>>;

function fromTask(task?: Task, initial: TaskFormInitial = {}): FormState {
  return {
    title: task?.title ?? initial.title ?? '',
    brief: task?.brief ?? initial.brief ?? '',
    acceptanceCriteria: task?.acceptanceCriteria ?? '',
    platform: task?.platform ?? initial.platform ?? 'instagram',
    deliverable: task?.deliverable ?? '',
    priority: task?.priority ?? 'medium',
    assigneeId: task?.assigneeId ?? '',
    reviewerId: task?.reviewerId ?? '',
    collaboratorIds: task?.collaboratorIds ?? [],
    startAt: isoToDateInput(task?.startAt ?? null),
    dueAt: isoToDateInput(task?.dueAt ?? initial.dueAt ?? null),
    plannedEffortHours: task?.plannedEffortHours?.toString() ?? '',
  };
}

/** Create or edit a task. Validates with the same schema the API uses. */
export function TaskFormDialog({
  task,
  initial,
  members,
  onClose,
  onSubmit,
}: {
  task?: Task;
  /** Pre-filled values for a new task (e.g. a production task for content). */
  initial?: TaskFormInitial;
  members: Member[];
  onClose: () => void;
  onSubmit: (input: TaskCreateInput) => Promise<unknown>;
}) {
  const [form, setForm] = useState<FormState>(() => fromTask(task, initial));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const workers = members.filter((m) => m.role !== 'viewer');
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const effort = form.plannedEffortHours.trim();
    const parsed = TaskCreateSchema.safeParse({
      title: form.title,
      brief: form.brief,
      acceptanceCriteria: form.acceptanceCriteria,
      platform: form.platform,
      deliverable: form.deliverable || null,
      priority: form.priority,
      assigneeId: form.assigneeId || null,
      reviewerId: form.reviewerId || null,
      collaboratorIds: form.collaboratorIds.filter((id) => id !== form.assigneeId),
      startAt: dateInputToIso(form.startAt),
      dueAt: dateInputToIso(form.dueAt),
      plannedEffortHours: effort === '' ? null : Number(effort),
      contentId: task?.contentId ?? initial?.contentId ?? null,
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'form');
        next[key] ??= issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    setServerError(null);
    setSaving(true);
    try {
      await onSubmit(parsed.data);
      onClose();
    } catch (err) {
      setServerError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const toggleCollaborator = (id: string) =>
    set('collaboratorIds', form.collaboratorIds.includes(id) ? form.collaboratorIds.filter((x) => x !== id) : [...form.collaboratorIds, id]);

  return (
    <Modal
      title={task ? 'Edit task' : initial?.contentId ? 'New production task' : 'New task'}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="task-form" disabled={saving}>
            {saving ? 'Saving…' : task ? 'Save changes' : 'Create task'}
          </Button>
        </>
      }
    >
      <form id="task-form" onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
        <Field label="Title" htmlFor="tf-title" error={errors.title} className="sm:col-span-2">
          <input
            id="tf-title"
            className={inputClass}
            value={form.title}
            maxLength={200}
            onChange={(e) => set('title', e.target.value)}
            placeholder="e.g. Reel: monsoon-proof windows"
          />
        </Field>

        <Field label="Brief" htmlFor="tf-brief" hint="What to make, references and links." className="sm:col-span-2">
          <textarea id="tf-brief" rows={3} className={inputClass} value={form.brief} onChange={(e) => set('brief', e.target.value)} />
        </Field>

        <Field label="Acceptance criteria" htmlFor="tf-criteria" hint="How the reviewer will judge it's done." className="sm:col-span-2">
          <textarea
            id="tf-criteria"
            rows={2}
            className={inputClass}
            value={form.acceptanceCriteria}
            onChange={(e) => set('acceptanceCriteria', e.target.value)}
            placeholder="- 9:16, under 30 seconds&#10;- Logo end card"
          />
        </Field>

        <Field label="Assignee" htmlFor="tf-assignee" error={errors.assigneeId}>
          <select id="tf-assignee" className={inputClass} value={form.assigneeId} onChange={(e) => set('assigneeId', e.target.value)}>
            <option value="">Unassigned</option>
            {workers.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Reviewer" htmlFor="tf-reviewer" error={errors.reviewerId} hint="Approves or requests changes.">
          <select id="tf-reviewer" className={inputClass} value={form.reviewerId} onChange={(e) => set('reviewerId', e.target.value)}>
            <option value="">Any manager</option>
            {workers
              .filter((m) => m.userId !== form.assigneeId)
              .map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.name}
                </option>
              ))}
          </select>
        </Field>

        <Field label="Platform" htmlFor="tf-platform">
          <select id="tf-platform" className={inputClass} value={form.platform} onChange={(e) => set('platform', e.target.value as Task['platform'])}>
            {TASK_PLATFORMS.map((p) => (
              <option key={p} value={p}>
                {TASK_PLATFORM_LABELS[p]}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Deliverable type" htmlFor="tf-deliverable" hint="Counts toward targets such as designs completed.">
          <select id="tf-deliverable" className={inputClass} value={form.deliverable} onChange={(e) => set('deliverable', e.target.value)}>
            <option value="">Not set</option>
            {TASK_DELIVERABLES.map((d) => (
              <option key={d} value={d}>
                {TASK_DELIVERABLE_LABELS[d]}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Priority" htmlFor="tf-priority">
          <select id="tf-priority" className={inputClass} value={form.priority} onChange={(e) => set('priority', e.target.value as Task['priority'])}>
            {TASK_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {TASK_PRIORITY_LABELS[p]}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Start date" htmlFor="tf-start">
          <input id="tf-start" type="date" className={inputClass} value={form.startAt} onChange={(e) => set('startAt', e.target.value)} />
        </Field>

        <Field label="Due date" htmlFor="tf-due" error={errors.dueAt}>
          <input id="tf-due" type="date" className={inputClass} value={form.dueAt} onChange={(e) => set('dueAt', e.target.value)} />
        </Field>

        <Field label="Planned effort (hours)" htmlFor="tf-effort" error={errors.plannedEffortHours}>
          <input
            id="tf-effort"
            type="number"
            min={0}
            max={1000}
            step={0.5}
            inputMode="decimal"
            className={inputClass}
            value={form.plannedEffortHours}
            onChange={(e) => set('plannedEffortHours', e.target.value)}
          />
        </Field>

        <fieldset className="sm:col-span-2">
          <legend className="mb-1 text-sm font-medium text-slate-700">Collaborators</legend>
          <div className="flex flex-wrap gap-2">
            {workers
              .filter((m) => m.userId !== form.assigneeId)
              .map((m) => {
                const on = form.collaboratorIds.includes(m.userId);
                return (
                  <label
                    key={m.userId}
                    className={
                      'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-500 ' +
                      (on ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50')
                    }
                  >
                    <input type="checkbox" className="sr-only" checked={on} onChange={() => toggleCollaborator(m.userId)} />
                    {m.name}
                  </label>
                );
              })}
          </div>
        </fieldset>

        {serverError && (
          <p role="alert" className="text-sm text-rose-700 sm:col-span-2">
            {serverError}
          </p>
        )}
      </form>
    </Modal>
  );
}

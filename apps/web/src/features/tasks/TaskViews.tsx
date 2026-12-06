import { Link } from 'react-router-dom';
import { MessageSquare, Paperclip, Users } from 'lucide-react';
import { TASK_STATUSES, TASK_STATUS_LABELS, isOverdue, type Member, type Task } from '@mos/shared';
import { EmptyState } from '../../components/ui';
import { cn } from '../../lib/cn';
import { DueLabel, MiniProgress, PersonChip, PlatformLabel, PriorityBadge, StatusBadge, STATUS_TONE } from './task-ui';

const COLUMN_ACCENT: Record<string, string> = {
  neutral: 'bg-slate-400',
  brand: 'bg-brand-500',
  info: 'bg-sky-500',
  warning: 'bg-amber-500',
  success: 'bg-emerald-500',
  danger: 'bg-rose-500',
};

function Counts({ task }: { task: Task }) {
  if (!task.commentCount && !task.attachmentCount && task.collaboratorIds.length === 0) return null;
  return (
    <span className="flex items-center gap-2.5 text-[11px] text-slate-500">
      {task.commentCount > 0 && (
        <span className="inline-flex items-center gap-0.5" title={`${task.commentCount} comments`}>
          <MessageSquare size={12} aria-hidden />
          {task.commentCount}
          <span className="sr-only"> comments</span>
        </span>
      )}
      {task.attachmentCount > 0 && (
        <span className="inline-flex items-center gap-0.5" title={`${task.attachmentCount} files or links`}>
          <Paperclip size={12} aria-hidden />
          {task.attachmentCount}
          <span className="sr-only"> attachments</span>
        </span>
      )}
      {task.collaboratorIds.length > 0 && (
        <span className="inline-flex items-center gap-0.5" title={`${task.collaboratorIds.length} collaborators`}>
          <Users size={12} aria-hidden />
          {task.collaboratorIds.length}
          <span className="sr-only"> collaborators</span>
        </span>
      )}
    </span>
  );
}

function TaskCard({ task, members, now }: { task: Task; members: Map<string, Member>; now: number }) {
  const late = isOverdue(task, now);
  return (
    <li>
      <Link
        to={`/tasks/${task.id}`}
        className={cn(
          'block rounded-lg border bg-white p-3 shadow-sm transition hover:border-brand-500 hover:shadow',
          late ? 'border-rose-200' : 'border-slate-200',
        )}
      >
        <div className="mb-2 flex items-start justify-between gap-2">
          <p className="line-clamp-2 text-sm font-medium text-slate-900">{task.title}</p>
          <PriorityBadge priority={task.priority} />
        </div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <PlatformLabel platform={task.platform} />
          <DueLabel task={task} now={now} />
        </div>
        <MiniProgress value={task.progress} />
        <div className="mt-2 flex items-center justify-between gap-2">
          <PersonChip member={task.assigneeId ? members.get(task.assigneeId) : undefined} />
          <Counts task={task} />
        </div>
      </Link>
    </li>
  );
}

/** Kanban columns, one per status. Scrolls sideways on small screens. */
export function TaskBoard({ tasks, members, now }: { tasks: Task[]; members: Map<string, Member>; now: number }) {
  return (
    <div className="relative -mx-4 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8" tabIndex={0} aria-label="Task board">
      <div className="flex min-w-max gap-3">
        {TASK_STATUSES.map((status) => {
          const column = tasks.filter((t) => t.status === status);
          return (
            <section key={status} aria-label={TASK_STATUS_LABELS[status]} className="flex w-72 shrink-0 flex-col rounded-xl bg-slate-100/70 p-2">
              <header className="flex items-center gap-2 px-1.5 py-1.5">
                <span className={cn('h-2 w-2 rounded-full', COLUMN_ACCENT[STATUS_TONE[status]])} aria-hidden />
                <h2 className="text-xs font-semibold tracking-wide text-slate-700 uppercase">{TASK_STATUS_LABELS[status]}</h2>
                <span className="ml-auto rounded-full bg-white px-2 text-xs text-slate-500">{column.length}</span>
              </header>
              {column.length === 0 ? (
                <p className="px-2 py-6 text-center text-xs text-slate-400">Nothing here</p>
              ) : (
                <ul className="space-y-2">
                  {column.map((t) => (
                    <TaskCard key={t.id} task={t} members={members} now={now} />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** Table on wide screens, stacked cards on phones. */
export function TaskList({ tasks, members, now }: { tasks: Task[]; members: Map<string, Member>; now: number }) {
  if (tasks.length === 0) {
    return <EmptyState title="No tasks match these filters">Try clearing a filter or searching for something else.</EmptyState>;
  }
  return (
    <>
      <div className="relative hidden overflow-hidden rounded-xl border border-slate-200 bg-white md:block">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              <th scope="col" className="px-4 py-2.5 font-medium">Task</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Assignee</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Priority</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Due</th>
              <th scope="col" className="w-32 px-4 py-2.5 font-medium">Progress</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {tasks.map((t) => (
              <tr key={t.id} className="hover:bg-slate-50">
                <td className="max-w-0 px-4 py-2.5">
                  <Link to={`/tasks/${t.id}`} className="block truncate font-medium text-slate-900 hover:text-brand-700">
                    {t.title}
                  </Link>
                  <div className="mt-0.5 flex items-center gap-3">
                    <PlatformLabel platform={t.platform} />
                    <Counts task={t} />
                  </div>
                </td>
                <td className="px-3 py-2.5">
                  <PersonChip member={t.assigneeId ? members.get(t.assigneeId) : undefined} />
                </td>
                <td className="px-3 py-2.5">
                  <StatusBadge status={t.status} />
                </td>
                <td className="px-3 py-2.5">
                  <PriorityBadge priority={t.priority} />
                </td>
                <td className="px-3 py-2.5">
                  <DueLabel task={t} now={now} />
                </td>
                <td className="px-4 py-2.5">
                  <MiniProgress value={t.progress} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="space-y-2 md:hidden">
        {tasks.map((t) => (
          <li key={t.id}>
            <Link to={`/tasks/${t.id}`} className="block rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
              <p className="text-sm font-medium text-slate-900">{t.title}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <StatusBadge status={t.status} />
                <PriorityBadge priority={t.priority} />
                <DueLabel task={t} now={now} />
              </div>
              <div className="mt-2 flex items-center justify-between gap-2">
                <PersonChip member={t.assigneeId ? members.get(t.assigneeId) : undefined} />
                <Counts task={t} />
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

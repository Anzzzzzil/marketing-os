import { AlertTriangle, CalendarClock } from 'lucide-react';
import {
  TASK_PLATFORM_LABELS,
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  isOverdue,
  type Member,
  type Task,
  type TaskPriority,
  type TaskStatus,
} from '@mos/shared';
import { Avatar, Badge } from '../../components/ui';
import { relativeDay } from '../../lib/format';
import { cn } from '../../lib/cn';

type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info';

export const STATUS_TONE: Record<TaskStatus, Tone> = {
  assigned: 'neutral',
  in_progress: 'brand',
  submitted: 'info',
  needs_revision: 'warning',
  approved: 'success',
  completed: 'success',
  blocked: 'danger',
};

const PRIORITY_TONE: Record<TaskPriority, Tone> = {
  low: 'neutral',
  medium: 'info',
  high: 'warning',
  urgent: 'danger',
};

export function StatusBadge({ status }: { status: TaskStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{TASK_STATUS_LABELS[status]}</Badge>;
}

export function PriorityBadge({ priority }: { priority: TaskPriority }) {
  return <Badge tone={PRIORITY_TONE[priority]}>{TASK_PRIORITY_LABELS[priority]}</Badge>;
}

export function PlatformLabel({ platform }: { platform: Task['platform'] }) {
  return <span className="text-xs text-slate-500">{TASK_PLATFORM_LABELS[platform]}</span>;
}

export function DueLabel({ task, now }: { task: Task; now: number }) {
  if (!task.dueAt) return <span className="text-xs text-slate-400">No due date</span>;
  const late = isOverdue(task, now);
  return (
    <span
      className={cn('inline-flex items-center gap-1 text-xs whitespace-nowrap', late ? 'font-medium text-rose-600' : 'text-slate-500')}
      title={new Date(task.dueAt).toLocaleString('en-IN')}
    >
      {late ? <AlertTriangle size={12} aria-hidden /> : <CalendarClock size={12} aria-hidden />}
      {late ? 'Overdue · ' : 'Due '}
      {relativeDay(task.dueAt, new Date(now)).toLowerCase()}
    </span>
  );
}

export function PersonChip({ member, fallback = 'Unassigned' }: { member?: Member; fallback?: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      {member ? <Avatar initials={member.initials} size="sm" /> : <span className="h-6 w-6 rounded-full border border-dashed border-slate-300" aria-hidden />}
      <span className="truncate text-xs text-slate-600">{member?.name ?? fallback}</span>
    </span>
  );
}

export function MiniProgress({ value }: { value: number | null }) {
  if (value === null) return null;
  return (
    <div className="flex items-center gap-2" aria-label={`Progress ${value}%`}>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
        <div className="h-full rounded-full bg-brand-500" style={{ width: `${value}%` }} />
      </div>
      <span className="text-[11px] tabular-nums text-slate-500">{value}%</span>
    </div>
  );
}

/** <input type="date"> value -> ISO timestamp at 6pm local time (end of working day). */
export function dateInputToIso(value: string): string | null {
  if (!value) return null;
  const d = new Date(`${value}T18:00:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function isoToDateInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function memberMap(members: Member[] | undefined): Map<string, Member> {
  return new Map((members ?? []).map((m) => [m.userId, m]));
}

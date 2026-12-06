import { can, type Role } from './roles.ts';

export const TASK_STATUSES = [
  'assigned',
  'in_progress',
  'submitted',
  'needs_revision',
  'approved',
  'completed',
  'blocked',
] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  assigned: 'Assigned',
  in_progress: 'In Progress',
  submitted: 'Submitted',
  needs_revision: 'Needs Revision',
  approved: 'Approved',
  completed: 'Completed',
  blocked: 'Blocked',
};

export const TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
};

/** Which statuses each status may move to. */
export const TASK_TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  assigned: ['in_progress', 'blocked'],
  in_progress: ['submitted', 'blocked'],
  submitted: ['approved', 'needs_revision'],
  needs_revision: ['in_progress', 'blocked'],
  approved: ['completed'],
  completed: [],
  blocked: ['in_progress'],
};

/** Moves that are review decisions, reserved for reviewers/managers. */
const REVIEW_MOVES: ReadonlySet<string> = new Set([
  'submitted->approved',
  'submitted->needs_revision',
  'approved->completed',
]);

export interface TransitionActor {
  role: Role;
  /** True when the actor is the task's assignee. */
  isAssignee: boolean;
  /** True when the actor is the task's named reviewer. */
  isReviewer: boolean;
}

export type TransitionCheck = { ok: true } | { ok: false; reason: string };

/**
 * Decide whether an actor may move a task from one status to another.
 * Rules from the blueprint:
 *  - only the assignee or an authorised manager can change status;
 *  - submission goes to review; review decisions belong to the reviewer or a manager;
 *  - a revision request sends the task back to the assignee.
 */
export function checkTaskTransition(
  from: TaskStatus,
  to: TaskStatus,
  actor: TransitionActor,
): TransitionCheck {
  if (!TASK_TRANSITIONS[from].includes(to)) {
    return {
      ok: false,
      reason: `A task cannot move from ${TASK_STATUS_LABELS[from]} to ${TASK_STATUS_LABELS[to]}.`,
    };
  }

  const isManager = can(actor.role, 'tasks:assign');

  if (REVIEW_MOVES.has(`${from}->${to}`)) {
    // A named reviewer may decide even without a manager role.
    if (isManager || actor.isReviewer) return { ok: true };
    return { ok: false, reason: 'Only the reviewer or a manager can make review decisions.' };
  }

  if (actor.isAssignee || isManager) return { ok: true };
  return { ok: false, reason: 'Only the assignee or a manager can change this task.' };
}

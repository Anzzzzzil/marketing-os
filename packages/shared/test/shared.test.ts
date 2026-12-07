import { describe, expect, it } from 'vitest';
import {
  can,
  checkTaskTransition,
  navFor,
  ROLES,
  targetProgress,
  type TransitionActor,
} from '../src/index.ts';
import {
  computeWorkload,
  isOverdue,
  StatusChangeSchema,
  TaskCreateSchema,
  LinkAttachmentSchema,
  type Task,
} from '../src/index.ts';

const actor = (role: TransitionActor['role'], extra: Partial<TransitionActor> = {}): TransitionActor => ({
  role,
  isAssignee: false,
  isReviewer: false,
  ...extra,
});

describe('permissions', () => {
  it('gives super admin every permission', () => {
    expect(can('super_admin', 'workspace:manage')).toBe(true);
    expect(can('super_admin', 'audit:view')).toBe(true);
  });

  it('keeps integrations with the super admin, not the manager', () => {
    expect(can('marketing_manager', 'integrations:manage')).toBe(false);
    expect(can('marketing_manager', 'tasks:assign')).toBe(true);
  });

  it('makes viewers read-only', () => {
    expect(can('viewer', 'tasks:create')).toBe(false);
    expect(can('viewer', 'content:create')).toBe(false);
    expect(can('viewer', 'inbox:reply')).toBe(false);
    expect(can('viewer', 'reports:view')).toBe(true);
  });

  it('lets only managers and admins approve content', () => {
    const approvers = ROLES.filter((r) => can(r, 'content:approve'));
    expect(approvers.sort()).toEqual(['marketing_manager', 'super_admin']);
  });
});

describe('navigation', () => {
  it('shows a viewer no settings, inbox or studio', () => {
    const keys = navFor('viewer').map((i) => i.key);
    expect(keys).not.toContain('settings');
    expect(keys).not.toContain('inbox');
    expect(keys).not.toContain('studio');
    expect(keys).toContain('overview');
  });

  it('shows the social media executive the inbox and publishing queue', () => {
    const keys = navFor('social_media_executive').map((i) => i.key);
    expect(keys).toEqual(expect.arrayContaining(['inbox', 'publishing', 'templates']));
  });

  it('shows the super admin every module', () => {
    expect(navFor('super_admin')).toHaveLength(13);
  });
});

describe('task transitions', () => {
  it('lets the assignee start and submit work', () => {
    expect(checkTaskTransition('assigned', 'in_progress', actor('graphic_designer', { isAssignee: true })).ok).toBe(true);
    expect(checkTaskTransition('in_progress', 'submitted', actor('graphic_designer', { isAssignee: true })).ok).toBe(true);
  });

  it('stops other team members from changing someone else’s task', () => {
    const result = checkTaskTransition('assigned', 'in_progress', actor('video_editor'));
    expect(result.ok).toBe(false);
  });

  it('stops the assignee from approving their own work', () => {
    const result = checkTaskTransition('submitted', 'approved', actor('content_creator', { isAssignee: true }));
    expect(result.ok).toBe(false);
  });

  it('lets a manager or named reviewer approve or request revisions', () => {
    expect(checkTaskTransition('submitted', 'approved', actor('marketing_manager')).ok).toBe(true);
    expect(checkTaskTransition('submitted', 'needs_revision', actor('content_creator', { isReviewer: true })).ok).toBe(true);
  });

  it('sends a revision back to in progress', () => {
    expect(checkTaskTransition('needs_revision', 'in_progress', actor('video_editor', { isAssignee: true })).ok).toBe(true);
  });

  it('rejects moves the workflow does not allow', () => {
    expect(checkTaskTransition('assigned', 'completed', actor('super_admin')).ok).toBe(false);
    expect(checkTaskTransition('completed', 'in_progress', actor('super_admin')).ok).toBe(false);
  });
});

describe('targetProgress', () => {
  it('caps at 100 and handles missing data', () => {
    expect(targetProgress(50, 200)).toBe(25);
    expect(targetProgress(300, 200)).toBe(100);
    expect(targetProgress(null, 200)).toBeNull();
    expect(targetProgress(10, 0)).toBeNull();
  });
});


const NOW = new Date('2027-01-10T12:00:00Z').getTime();
const mk = (p: Partial<Task>): Task => ({
  id: 'x', workspaceId: 'w', contentId: null, title: 't', brief: '', acceptanceCriteria: '', platform: 'internal', deliverable: null,
  assigneeId: 'a', reviewerId: null, collaboratorIds: [], status: 'in_progress', priority: 'medium',
  progress: null, startAt: null, dueAt: null, plannedEffortHours: null, revisionCount: 0,
  submittedAt: null, completedAt: null, createdBy: null, createdAt: '', updatedAt: '',
  commentCount: 0, attachmentCount: 0, ...p,
});

describe('isOverdue', () => {
  it('flags late work still with the assignee', () => {
    expect(isOverdue(mk({ dueAt: '2027-01-09T00:00:00Z' }), NOW)).toBe(true);
    expect(isOverdue(mk({ dueAt: '2027-01-09T00:00:00Z', status: 'needs_revision' }), NOW)).toBe(true);
  });

  it('does not blame the assignee once work is submitted or done', () => {
    for (const status of ['submitted', 'approved', 'completed'] as const) {
      expect(isOverdue(mk({ dueAt: '2027-01-09T00:00:00Z', status }), NOW)).toBe(false);
    }
    expect(isOverdue(mk({ dueAt: null }), NOW)).toBe(false);
  });
});

describe('computeWorkload', () => {
  it('measures on-time delivery by first submission, not approval', () => {
    const rows = computeWorkload(
      [
        mk({ status: 'completed', dueAt: '2027-01-05T00:00:00Z', submittedAt: '2027-01-04T00:00:00Z', completedAt: '2027-01-08T00:00:00Z' }),
        mk({ status: 'completed', dueAt: '2027-01-05T00:00:00Z', submittedAt: '2027-01-06T00:00:00Z', completedAt: '2027-01-07T00:00:00Z', revisionCount: 2 }),
        mk({ status: 'in_progress', dueAt: '2027-01-01T00:00:00Z', plannedEffortHours: 3 }),
        mk({ status: 'submitted' }),
        mk({ assigneeId: 'b', status: 'blocked' }),
      ],
      ['a', 'b', 'c'],
      { now: NOW, since: 0 },
    );
    expect(rows[0]).toMatchObject({ open: 2, overdue: 1, awaitingReview: 1, completed: 2, onTimeRate: 50, revisions: 2, plannedHoursOpen: 3 });
    expect(rows[1]).toMatchObject({ open: 1, blocked: 1, onTimeRate: null });
    expect(rows[2]).toMatchObject({ open: 0, completed: 0 });
  });
});

describe('request schemas', () => {
  it('fills task defaults and trims the title', () => {
    const v = TaskCreateSchema.parse({ title: '  Reel  ' });
    expect(v).toMatchObject({ title: 'Reel', priority: 'medium', platform: 'internal', collaboratorIds: [] });
  });

  it('requires a note for revision requests only', () => {
    expect(StatusChangeSchema.safeParse({ status: 'needs_revision' }).success).toBe(false);
    expect(StatusChangeSchema.safeParse({ status: 'needs_revision', note: 'Fix logo' }).success).toBe(true);
    expect(StatusChangeSchema.safeParse({ status: 'submitted' }).success).toBe(true);
  });

  it('only accepts http(s) links', () => {
    expect(LinkAttachmentSchema.safeParse({ name: 'x', url: 'https://a.com' }).success).toBe(true);
    expect(LinkAttachmentSchema.safeParse({ name: 'x', url: 'javascript:alert(1)' }).success).toBe(false);
    expect(LinkAttachmentSchema.safeParse({ name: 'x', url: 'ftp://a.com' }).success).toBe(false);
  });
});

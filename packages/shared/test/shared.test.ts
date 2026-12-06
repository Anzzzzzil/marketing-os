import { describe, expect, it } from 'vitest';
import {
  can,
  checkTaskTransition,
  navFor,
  ROLES,
  targetProgress,
  type TransitionActor,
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

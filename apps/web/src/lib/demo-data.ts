/**
 * DEMO DATA - every value here is invented for layout and testing.
 * The UI labels anything sourced from this file as "Demo data".
 * Nothing here is a real metric from Instagram, Facebook or YouTube.
 */
import type { MetricSource, Permission, Role, TaskPriority, TaskStatus } from '@mos/shared';

export interface DemoUser {
  id: string;
  name: string;
  email: string;
  initials: string;
}

export interface Workspace {
  id: string;
  name: string;
  timezone: string;
  initials: string;
}

export interface Membership {
  workspaceId: string;
  userId: string;
  role: Role;
}

export type Platform = 'instagram' | 'facebook' | 'youtube';

export interface DemoTask {
  id: string;
  workspaceId: string;
  title: string;
  assigneeId: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueAt: string;
  platform: Platform | 'internal';
}

export interface UpcomingPost {
  id: string;
  workspaceId: string;
  title: string;
  platform: Platform;
  format: string;
  publishAt: string;
  status: 'scheduled' | 'approved' | 'submitted';
}

export interface Kpi {
  key: string;
  label: string;
  value: number | null;
  delta: number | null;
  source: MetricSource;
  hint?: string;
}

export interface TargetPulse {
  label: string;
  actual: number;
  target: number;
  unit: string;
}

export interface Alert {
  id: string;
  tone: 'warning' | 'danger' | 'info';
  text: string;
  /** Only shown to roles with this permission. */
  requires?: Permission;
}

export interface ActivityItem {
  id: string;
  actorId: string;
  text: string;
  at: string;
}

export const DEMO_USERS: DemoUser[] = [
  { id: 'u-admin', name: 'Anzil (Admin)', email: 'admin@demo.local', initials: 'AZ' },
  { id: 'u-manager', name: 'Meera Nair', email: 'manager@demo.local', initials: 'MN' },
  { id: 'u-creator', name: 'Rahul Menon', email: 'creator@demo.local', initials: 'RM' },
  { id: 'u-designer', name: 'Fathima Rasheed', email: 'designer@demo.local', initials: 'FR' },
  { id: 'u-editor', name: 'Arjun Das', email: 'editor@demo.local', initials: 'AD' },
  { id: 'u-exec', name: 'Sneha Thomas', email: 'exec@demo.local', initials: 'ST' },
  { id: 'u-viewer', name: 'Board Viewer', email: 'viewer@demo.local', initials: 'BV' },
];

export const WORKSPACES: Workspace[] = [
  { id: 'ws-simplex', name: 'Simplex Windows & Doors', timezone: 'Asia/Kolkata', initials: 'SW' },
  { id: 'ws-fable', name: 'Fable Curtains & Blinds', timezone: 'Asia/Kolkata', initials: 'FB' },
];

export const MEMBERSHIPS: Membership[] = [
  { workspaceId: 'ws-simplex', userId: 'u-admin', role: 'super_admin' },
  { workspaceId: 'ws-fable', userId: 'u-admin', role: 'super_admin' },
  { workspaceId: 'ws-simplex', userId: 'u-manager', role: 'marketing_manager' },
  { workspaceId: 'ws-fable', userId: 'u-manager', role: 'viewer' },
  { workspaceId: 'ws-simplex', userId: 'u-creator', role: 'content_creator' },
  { workspaceId: 'ws-simplex', userId: 'u-designer', role: 'graphic_designer' },
  { workspaceId: 'ws-simplex', userId: 'u-editor', role: 'video_editor' },
  { workspaceId: 'ws-simplex', userId: 'u-exec', role: 'social_media_executive' },
  { workspaceId: 'ws-simplex', userId: 'u-viewer', role: 'viewer' },
];

/** Days from "now" as an ISO string, so the demo never looks stale. */
function inDays(days: number, hour = 10): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}

export const DEMO_TASKS: DemoTask[] = [
  { id: 't1', workspaceId: 'ws-simplex', title: 'Reel: steel vs aluminium window strength test', assigneeId: 'u-editor', status: 'in_progress', priority: 'high', dueAt: inDays(1), platform: 'instagram' },
  { id: 't2', workspaceId: 'ws-simplex', title: 'Carousel design: 5 window styles for Kerala homes', assigneeId: 'u-designer', status: 'submitted', priority: 'medium', dueAt: inDays(0), platform: 'instagram' },
  { id: 't3', workspaceId: 'ws-simplex', title: 'Caption + script: customer site visit story', assigneeId: 'u-creator', status: 'needs_revision', priority: 'medium', dueAt: inDays(-1), platform: 'instagram' },
  { id: 't4', workspaceId: 'ws-simplex', title: 'YouTube Short: installation time-lapse', assigneeId: 'u-editor', status: 'assigned', priority: 'low', dueAt: inDays(4), platform: 'youtube' },
  { id: 't5', workspaceId: 'ws-simplex', title: 'Reply to pending price enquiries', assigneeId: 'u-exec', status: 'in_progress', priority: 'urgent', dueAt: inDays(-2), platform: 'internal' },
  { id: 't6', workspaceId: 'ws-simplex', title: 'Facebook post: monsoon-proof windows', assigneeId: 'u-creator', status: 'approved', priority: 'medium', dueAt: inDays(2), platform: 'facebook' },
  { id: 't7', workspaceId: 'ws-simplex', title: 'Thumbnail set for project walkthrough', assigneeId: 'u-designer', status: 'blocked', priority: 'high', dueAt: inDays(-3), platform: 'youtube' },
  { id: 't8', workspaceId: 'ws-simplex', title: 'Weekly comment report', assigneeId: 'u-exec', status: 'completed', priority: 'low', dueAt: inDays(-4), platform: 'internal' },
  { id: 't9', workspaceId: 'ws-fable', title: 'Blinds colour guide carousel', assigneeId: 'u-admin', status: 'in_progress', priority: 'medium', dueAt: inDays(3), platform: 'instagram' },
];

export const UPCOMING_POSTS: UpcomingPost[] = [
  { id: 'p1', workspaceId: 'ws-simplex', title: 'Every home has a story - Reel', platform: 'instagram', format: 'Reel', publishAt: inDays(1, 18), status: 'scheduled' },
  { id: 'p2', workspaceId: 'ws-simplex', title: 'Monsoon-proof windows', platform: 'facebook', format: 'Post', publishAt: inDays(2, 11), status: 'approved' },
  { id: 'p3', workspaceId: 'ws-simplex', title: '5 window styles carousel', platform: 'instagram', format: 'Carousel', publishAt: inDays(3, 19), status: 'submitted' },
  { id: 'p4', workspaceId: 'ws-simplex', title: 'Installation time-lapse', platform: 'youtube', format: 'Short', publishAt: inDays(5, 17), status: 'submitted' },
  { id: 'p5', workspaceId: 'ws-fable', title: 'Blinds colour guide', platform: 'instagram', format: 'Carousel', publishAt: inDays(4, 18), status: 'approved' },
];

const KPI_BASE: Record<string, Kpi[]> = {
  'ws-simplex': [
    { key: 'published', label: 'Content published', value: 18, delta: 12, source: 'demo' },
    { key: 'pending', label: 'Pending approvals', value: 4, delta: null, source: 'demo' },
    { key: 'overdue', label: 'Overdue tasks', value: null, delta: null, source: 'demo' },
    { key: 'unanswered', label: 'Unanswered comments', value: 27, delta: -8, source: 'demo' },
    { key: 'reach', label: 'Reach', value: 48200, delta: 9, source: 'demo', hint: 'Instagram + Facebook, as reported by each platform' },
    { key: 'views', label: 'Video views', value: 63500, delta: 14, source: 'demo' },
    { key: 'engagement', label: 'Engagements', value: 3120, delta: 5, source: 'demo', hint: 'Likes + comments + shares + saves' },
    { key: 'leads', label: 'Leads', value: null, delta: null, source: 'demo', hint: 'Needs lead tracking to be connected' },
  ],
  'ws-fable': [
    { key: 'published', label: 'Content published', value: 6, delta: null, source: 'demo' },
    { key: 'pending', label: 'Pending approvals', value: 1, delta: null, source: 'demo' },
    { key: 'overdue', label: 'Overdue tasks', value: null, delta: null, source: 'demo' },
    { key: 'unanswered', label: 'Unanswered comments', value: 3, delta: null, source: 'demo' },
    { key: 'reach', label: 'Reach', value: 5400, delta: null, source: 'demo' },
    { key: 'views', label: 'Video views', value: 2100, delta: null, source: 'demo' },
    { key: 'engagement', label: 'Engagements', value: 410, delta: null, source: 'demo' },
    { key: 'leads', label: 'Leads', value: null, delta: null, source: 'demo', hint: 'Needs lead tracking to be connected' },
  ],
};

/** Demo-only: scale counts so the date range selector visibly does something. */
const RANGE_FACTOR: Record<DateRange, number> = { '7d': 0.25, '30d': 1, '90d': 2.8 };
const SCALED = new Set(['published', 'reach', 'views', 'engagement']);

export type DateRange = '7d' | '30d' | '90d';

export function kpisFor(workspaceId: string, range: DateRange): Kpi[] {
  return (KPI_BASE[workspaceId] ?? []).map((k) =>
    SCALED.has(k.key) && k.value !== null
      ? { ...k, value: Math.round(k.value * RANGE_FACTOR[range]) }
      : k,
  );
}

export const TARGET_PULSE: Record<string, TargetPulse[]> = {
  'ws-simplex': [
    { label: 'Company - reels this month', actual: 9, target: 16, unit: 'reels' },
    { label: 'Instagram - follower growth', actual: 640, target: 1000, unit: 'followers' },
    { label: 'YouTube - Shorts published', actual: 3, target: 8, unit: 'videos' },
    { label: 'Inbox - first reply under 2h', actual: 72, target: 90, unit: '%' },
  ],
  'ws-fable': [
    { label: 'Company - posts this month', actual: 6, target: 12, unit: 'posts' },
  ],
};

export const ALERTS: Record<string, Alert[]> = {
  'ws-simplex': [
    { id: 'a1', tone: 'info', text: 'No social accounts connected yet - connections arrive in Phase 6.' },
    { id: 'a3', tone: 'warning', text: '27 comments are waiting for a reply.', requires: 'inbox:view' },
  ],
  'ws-fable': [
    { id: 'a4', tone: 'info', text: 'No social accounts connected yet - connections arrive in Phase 6.' },
  ],
};

export const ACTIVITY: Record<string, ActivityItem[]> = {
  'ws-simplex': [
    { id: 'e1', actorId: 'u-designer', text: 'submitted "Carousel design: 5 window styles" for review', at: inDays(0, 9) },
    { id: 'e2', actorId: 'u-manager', text: 'requested revisions on "Caption + script: customer site visit"', at: inDays(-1, 16) },
    { id: 'e3', actorId: 'u-manager', text: 'approved "Facebook post: monsoon-proof windows"', at: inDays(-1, 12) },
    { id: 'e4', actorId: 'u-exec', text: 'completed "Weekly comment report"', at: inDays(-2, 17) },
  ],
  'ws-fable': [
    { id: 'e5', actorId: 'u-admin', text: 'created the workspace', at: inDays(-5, 10) },
  ],
};

export function userById(id: string): DemoUser | undefined {
  return DEMO_USERS.find((u) => u.id === id);
}

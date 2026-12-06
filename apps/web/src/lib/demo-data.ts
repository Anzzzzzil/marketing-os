/**
 * DEMO DATA - every value here is invented for layout and testing.
 * The UI labels anything sourced from this file as "Demo data".
 * Nothing here is a real metric from Instagram, Facebook or YouTube.
 */
import { demoUser, type DemoUser, type DemoWorkspace, type MetricSource, type Permission } from '@mos/shared';

export { DEMO_USERS, DEMO_WORKSPACES as WORKSPACES, DEMO_MEMBERSHIPS as MEMBERSHIPS } from '@mos/shared';
export type { DemoUser };
export type Workspace = DemoWorkspace;

export type Platform = 'instagram' | 'facebook' | 'youtube';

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

/** Days from "now" as an ISO string, so the demo never looks stale. */
/** A moment that has already happened - for sample events, never in the future. */
function hoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 3_600_000).toISOString();
}

/** A calendar date relative to today at a fixed hour - only for planned/future items. */
function inDays(days: number, hour = 10): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}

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
    { key: 'pending', label: 'Pending approvals', value: null, delta: null, source: 'demo', hint: 'Counted from tasks awaiting review' },
    { key: 'overdue', label: 'Overdue tasks', value: null, delta: null, source: 'demo' },
    { key: 'unanswered', label: 'Unanswered comments', value: 27, delta: -8, source: 'demo' },
    { key: 'reach', label: 'Reach', value: 48200, delta: 9, source: 'demo', hint: 'Instagram + Facebook, as reported by each platform' },
    { key: 'views', label: 'Video views', value: 63500, delta: 14, source: 'demo' },
    { key: 'engagement', label: 'Engagements', value: 3120, delta: 5, source: 'demo', hint: 'Likes + comments + shares + saves' },
    { key: 'leads', label: 'Leads', value: null, delta: null, source: 'demo', hint: 'Needs lead tracking to be connected' },
  ],
  'ws-fable': [
    { key: 'published', label: 'Content published', value: 6, delta: null, source: 'demo' },
    { key: 'pending', label: 'Pending approvals', value: null, delta: null, source: 'demo' },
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
    { id: 'e1', actorId: 'u-designer', text: 'submitted "Carousel design: 5 window styles" for review', at: hoursAgo(3) },
    { id: 'e2', actorId: 'u-manager', text: 'requested revisions on "Caption + script: customer site visit"', at: hoursAgo(20) },
    { id: 'e3', actorId: 'u-manager', text: 'approved "Facebook post: monsoon-proof windows"', at: hoursAgo(26) },
    { id: 'e4', actorId: 'u-exec', text: 'completed "Weekly comment report"', at: hoursAgo(90) },
  ],
  'ws-fable': [
    { id: 'e5', actorId: 'u-admin', text: 'created the workspace', at: hoursAgo(5 * 24) },
  ],
};

export function userById(id: string): DemoUser | undefined {
  return demoUser(id);
}

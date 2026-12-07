/**
 * Metric catalogue (Phase 4). Every target measures exactly one metric
 * from this list, and every metric carries a plain-language definition,
 * a unit, a direction and the source its numbers come from.
 *
 * Blueprint rules applied here:
 *  - five target types: output, audience, engagement, business, service;
 *  - never combine unlike metrics into one score;
 *  - clearly label calculated values and manually entered values.
 *    (Platform API values arrive with social connections in Phase 6/8.)
 */
import type { ContentFormat, ContentPlatform } from './platform-rules.ts';

export const METRIC_CATEGORIES = ['output', 'audience', 'engagement', 'business', 'service'] as const;
export type MetricCategory = (typeof METRIC_CATEGORIES)[number];

export const METRIC_CATEGORY_LABELS: Record<MetricCategory, string> = {
  output: 'Output',
  audience: 'Audience',
  engagement: 'Engagement',
  business: 'Business',
  service: 'Service',
};

export const TASK_DELIVERABLES = ['design', 'script', 'video_edit', 'caption', 'other'] as const;
export type TaskDeliverable = (typeof TASK_DELIVERABLES)[number];
export const TASK_DELIVERABLE_LABELS: Record<TaskDeliverable, string> = {
  design: 'Design',
  script: 'Script',
  video_edit: 'Video edit',
  caption: 'Caption / copy',
  other: 'Other',
};

/**
 * How values inside one period are combined:
 *  - count: calculated count of events in the period;
 *  - rate: calculated percentage of events in the period;
 *  - sum: manual entries added up (e.g. reach per week);
 *  - latest: the most recent manual entry (a level, e.g. total followers);
 *  - average: the mean of manual entries (e.g. response time).
 */
export type MetricAggregation = 'count' | 'rate' | 'sum' | 'latest' | 'average';
export type MetricDirection = 'increase' | 'decrease';
/** Where a metric's actual value comes from today. */
export type MetricOrigin = 'calculated' | 'manual';
export type TargetScope = 'company' | 'platform' | 'employee';

/** What a calculated metric counts. */
export type MetricCalc =
  | { kind: 'published'; formats?: readonly ContentFormat[] }
  | { kind: 'tasks_completed'; deliverables?: readonly TaskDeliverable[] }
  | { kind: 'on_time_rate' };

export interface MetricDefinition {
  key: string;
  label: string;
  category: MetricCategory;
  /** Unit shown after numbers, e.g. "posts", "%", "hours". */
  unit: string;
  direction: MetricDirection;
  aggregation: MetricAggregation;
  origin: MetricOrigin;
  /** Platforms this metric can be set for with platform scope. */
  platforms: readonly ContentPlatform[];
  scopes: readonly TargetScope[];
  /** Plain-language calculation method shown next to every value. */
  definition: string;
  calc?: MetricCalc;
  /** Where live values will come from once connected; shown as a missing-data note. */
  futureSource?: string;
}

const ALL_PLATFORMS: readonly ContentPlatform[] = ['instagram', 'facebook', 'youtube'];
const ALL_SCOPES: readonly TargetScope[] = ['company', 'platform', 'employee'];
const SHARED_SCOPES: readonly TargetScope[] = ['company', 'platform'];

const PUBLISHED_NOTE =
  'Counts platform versions of content items marked Published whose publish date falls in the period (workspace time zone). ' +
  'With platform scope only that platform is counted; with employee scope only content the person owns.';
const TASKS_NOTE =
  'Counts tasks moved to Completed during the period (workspace time zone). ' +
  'With platform scope only tasks for that platform; with employee scope only tasks assigned to the person.';
const API_LATER = 'Platform insights once accounts are connected (Phase 6 and 8)';
const INBOX_LATER = 'Social Inbox once comments are connected (Phase 7)';

export const METRICS: readonly MetricDefinition[] = [
  // --- Output: calculated from data already in MARKETING OS ----------------
  {
    key: 'content_published', label: 'Content published', category: 'output', unit: 'posts',
    direction: 'increase', aggregation: 'count', origin: 'calculated', platforms: ALL_PLATFORMS, scopes: ALL_SCOPES,
    calc: { kind: 'published' },
    definition: `All formats. ${PUBLISHED_NOTE}`,
  },
  {
    key: 'posts_published', label: 'Feed posts published', category: 'output', unit: 'posts',
    direction: 'increase', aggregation: 'count', origin: 'calculated', platforms: ['instagram', 'facebook'], scopes: ALL_SCOPES,
    calc: { kind: 'published', formats: ['post', 'carousel'] },
    definition: `Feed posts and carousels. ${PUBLISHED_NOTE}`,
  },
  {
    key: 'reels_published', label: 'Reels published', category: 'output', unit: 'reels',
    direction: 'increase', aggregation: 'count', origin: 'calculated', platforms: ['instagram', 'facebook'], scopes: ALL_SCOPES,
    calc: { kind: 'published', formats: ['reel'] },
    definition: `Instagram and Facebook reels. ${PUBLISHED_NOTE}`,
  },
  {
    key: 'stories_published', label: 'Stories published', category: 'output', unit: 'stories',
    direction: 'increase', aggregation: 'count', origin: 'calculated', platforms: ['instagram', 'facebook'], scopes: ALL_SCOPES,
    calc: { kind: 'published', formats: ['story'] },
    definition: `Instagram and Facebook stories. ${PUBLISHED_NOTE}`,
  },
  {
    key: 'youtube_shorts_published', label: 'YouTube Shorts published', category: 'output', unit: 'Shorts',
    direction: 'increase', aggregation: 'count', origin: 'calculated', platforms: ['youtube'], scopes: ALL_SCOPES,
    calc: { kind: 'published', formats: ['short'] },
    definition: `YouTube Shorts. ${PUBLISHED_NOTE}`,
  },
  {
    key: 'youtube_videos_published', label: 'YouTube videos published', category: 'output', unit: 'videos',
    direction: 'increase', aggregation: 'count', origin: 'calculated', platforms: ['youtube'], scopes: ALL_SCOPES,
    calc: { kind: 'published', formats: ['video'] },
    definition: `Long-form YouTube videos. ${PUBLISHED_NOTE}`,
  },
  {
    key: 'tasks_completed', label: 'Tasks completed', category: 'output', unit: 'tasks',
    direction: 'increase', aggregation: 'count', origin: 'calculated', platforms: ALL_PLATFORMS, scopes: ALL_SCOPES,
    calc: { kind: 'tasks_completed' },
    definition: `Any deliverable type. ${TASKS_NOTE}`,
  },
  {
    key: 'designs_completed', label: 'Designs completed', category: 'output', unit: 'designs',
    direction: 'increase', aggregation: 'count', origin: 'calculated', platforms: ALL_PLATFORMS, scopes: ALL_SCOPES,
    calc: { kind: 'tasks_completed', deliverables: ['design'] },
    definition: `Tasks with deliverable type "Design". ${TASKS_NOTE}`,
  },
  {
    key: 'scripts_completed', label: 'Scripts completed', category: 'output', unit: 'scripts',
    direction: 'increase', aggregation: 'count', origin: 'calculated', platforms: ALL_PLATFORMS, scopes: ALL_SCOPES,
    calc: { kind: 'tasks_completed', deliverables: ['script'] },
    definition: `Tasks with deliverable type "Script". ${TASKS_NOTE}`,
  },
  {
    key: 'videos_edited', label: 'Video edits completed', category: 'output', unit: 'videos',
    direction: 'increase', aggregation: 'count', origin: 'calculated', platforms: ALL_PLATFORMS, scopes: ALL_SCOPES,
    calc: { kind: 'tasks_completed', deliverables: ['video_edit'] },
    definition: `Tasks with deliverable type "Video edit". ${TASKS_NOTE}`,
  },
  {
    key: 'on_time_completion_rate', label: 'On-time completion rate', category: 'output', unit: '%',
    direction: 'increase', aggregation: 'rate', origin: 'calculated', platforms: ALL_PLATFORMS, scopes: ALL_SCOPES,
    calc: { kind: 'on_time_rate' },
    definition:
      'Of the tasks completed in the period that had a due date, the percentage first submitted on or before that due date. ' +
      'Tasks without a due date are left out. Same rule as the workload view.',
  },
  {
    key: 'replies_sent', label: 'Replies sent', category: 'output', unit: 'replies',
    direction: 'increase', aggregation: 'sum', origin: 'manual', platforms: ALL_PLATFORMS, scopes: ALL_SCOPES,
    definition: 'Public replies to comments, added up across the entries recorded for the period.',
    futureSource: INBOX_LATER,
  },
  // --- Audience: manual until platform insights are connected -------------
  {
    key: 'followers_gained', label: 'Follower / subscriber growth', category: 'audience', unit: 'followers',
    direction: 'increase', aggregation: 'sum', origin: 'manual', platforms: ALL_PLATFORMS, scopes: SHARED_SCOPES,
    definition: 'Net new followers (or subscribers on YouTube), added up across the entries recorded for the period.',
    futureSource: API_LATER,
  },
  {
    key: 'followers_total', label: 'Total followers / subscribers', category: 'audience', unit: 'followers',
    direction: 'increase', aggregation: 'latest', origin: 'manual', platforms: ALL_PLATFORMS, scopes: SHARED_SCOPES,
    definition: 'The most recent follower or subscriber count recorded in the period. Progress is measured from the baseline when one is set.',
    futureSource: API_LATER,
  },
  {
    key: 'reach', label: 'Reach', category: 'audience', unit: 'accounts',
    direction: 'increase', aggregation: 'sum', origin: 'manual', platforms: ['instagram', 'facebook'], scopes: SHARED_SCOPES,
    definition: 'Accounts reached as reported by the platform, added up across the entries for the period. Instagram and Facebook count reach differently; do not add them together without saying so.',
    futureSource: API_LATER,
  },
  {
    key: 'impressions', label: 'Impressions', category: 'audience', unit: 'impressions',
    direction: 'increase', aggregation: 'sum', origin: 'manual', platforms: ['instagram', 'facebook'], scopes: SHARED_SCOPES,
    definition: 'Times content was shown, as reported by the platform, added up across the entries for the period.',
    futureSource: API_LATER,
  },
  {
    key: 'video_views', label: 'Video views', category: 'audience', unit: 'views',
    direction: 'increase', aggregation: 'sum', origin: 'manual', platforms: ALL_PLATFORMS, scopes: SHARED_SCOPES,
    definition: 'Video views as each platform defines them, added up across the entries for the period. Definitions differ between platforms.',
    futureSource: API_LATER,
  },
  // --- Engagement ------------------------------------------------------------
  ...(['likes', 'comments', 'shares', 'saves'] as const).map(
    (k): MetricDefinition => ({
      key: k, label: k[0]!.toUpperCase() + k.slice(1), category: 'engagement', unit: k,
      direction: 'increase', aggregation: 'sum', origin: 'manual',
      platforms: k === 'saves' ? ['instagram'] : ALL_PLATFORMS, scopes: SHARED_SCOPES,
      definition: `${k[0]!.toUpperCase() + k.slice(1)} as reported by the platform, added up across the entries for the period.`,
      futureSource: API_LATER,
    }),
  ),
  {
    key: 'engagement_rate', label: 'Engagement rate', category: 'engagement', unit: '%',
    direction: 'increase', aggregation: 'average', origin: 'manual', platforms: ALL_PLATFORMS, scopes: SHARED_SCOPES,
    definition: 'Average of the rates entered for the period. Each entry should use (likes + comments + shares + saves) / reach x 100 and state the formula in its note if different.',
    futureSource: API_LATER,
  },
  // --- Business ----------------------------------------------------------------
  {
    key: 'leads', label: 'Leads', category: 'business', unit: 'leads',
    direction: 'increase', aggregation: 'sum', origin: 'manual', platforms: ALL_PLATFORMS, scopes: ALL_SCOPES,
    definition: 'Qualified leads attributed to social media, added up across the entries for the period. Only record leads you can trace to a source.',
    futureSource: 'Lead tracking, when a reliable source is connected',
  },
  {
    key: 'enquiries', label: 'Enquiries', category: 'business', unit: 'enquiries',
    direction: 'increase', aggregation: 'sum', origin: 'manual', platforms: ALL_PLATFORMS, scopes: ALL_SCOPES,
    definition: 'Price, product and dealer enquiries received through social channels, added up across the entries for the period.',
    futureSource: INBOX_LATER,
  },
  {
    key: 'website_clicks', label: 'Website clicks', category: 'business', unit: 'clicks',
    direction: 'increase', aggregation: 'sum', origin: 'manual', platforms: ALL_PLATFORMS, scopes: SHARED_SCOPES,
    definition: 'Link clicks to the website as reported by the platform or web analytics, added up across the entries for the period.',
    futureSource: API_LATER,
  },
  {
    key: 'conversions', label: 'Conversions', category: 'business', unit: 'conversions',
    direction: 'increase', aggregation: 'sum', origin: 'manual', platforms: ALL_PLATFORMS, scopes: SHARED_SCOPES,
    definition: 'Orders or bookings traced to social media, added up across the entries for the period. Record only when tracking is reliable.',
    futureSource: 'Conversion tracking, when a reliable source is connected',
  },
  // --- Service (lower is better) --------------------------------------------
  {
    key: 'unanswered_backlog', label: 'Unanswered comment backlog', category: 'service', unit: 'comments',
    direction: 'decrease', aggregation: 'latest', origin: 'manual', platforms: ALL_PLATFORMS, scopes: ALL_SCOPES,
    definition: 'Comments still waiting for a reply, taken from the most recent entry in the period. Lower is better.',
    futureSource: INBOX_LATER,
  },
  {
    key: 'first_response_time', label: 'First response time', category: 'service', unit: 'hours',
    direction: 'decrease', aggregation: 'average', origin: 'manual', platforms: ALL_PLATFORMS, scopes: ALL_SCOPES,
    definition: 'Hours from a comment arriving to the first reply, averaged across the entries for the period. Lower is better.',
    futureSource: INBOX_LATER,
  },
  {
    key: 'resolution_time', label: 'Resolution time', category: 'service', unit: 'hours',
    direction: 'decrease', aggregation: 'average', origin: 'manual', platforms: ALL_PLATFORMS, scopes: ALL_SCOPES,
    definition: 'Hours from a comment arriving to the conversation being resolved, averaged across the entries for the period. Lower is better.',
    futureSource: INBOX_LATER,
  },
];

const BY_KEY = new Map(METRICS.map((m) => [m.key, m]));

export const METRIC_KEYS = METRICS.map((m) => m.key);

export function metricByKey(key: string): MetricDefinition | undefined {
  return BY_KEY.get(key);
}

export const METRIC_ORIGIN_LABELS: Record<MetricOrigin, string> = {
  calculated: 'Calculated',
  manual: 'Entered manually',
};

export const AGGREGATION_LABELS: Record<MetricAggregation, string> = {
  count: 'Counted automatically',
  rate: 'Calculated percentage',
  sum: 'Entries added up',
  latest: 'Most recent entry',
  average: 'Average of entries',
};

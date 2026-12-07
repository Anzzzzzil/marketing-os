/**
 * Weekly / monthly marketing and team report (Phase 4). Built on the server
 * from stored data only; exported as CSV or PDF with metric definitions and
 * missing-data notes, as the blueprint requires.
 */
import { z } from 'zod';
import type { MetricCategory, MetricOrigin } from './metric-catalog.ts';
import type { ContentFormat, ContentPlatform } from './platform-rules.ts';
import { isValidDate, type TargetStatus } from './target-model.ts';

export const REPORT_TYPES = ['week', 'month'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

const reportType = z.enum(REPORT_TYPES).default('month');
/** Any date inside the wanted week or month; defaults to today in the workspace time zone. */
const reportDate = z.string().refine(isValidDate, 'Use a valid date (YYYY-MM-DD).').optional();

export const ReportQuerySchema = z.object({ type: reportType, date: reportDate });

export const ReportExportSchema = z.object({ type: reportType, date: reportDate, format: z.enum(['csv', 'pdf']) });

export interface ReportTeamRow {
  completed: number;
  withDue: number;
  onTime: number;
  /** Percentage of completed tasks with a due date that were first submitted on time; null when none. */
  onTimeRate: number | null;
  revisions: number;
  open: number;
  overdue: number;
}

export interface ReportTarget {
  id: string;
  displayName: string;
  scopeLabel: string;
  metricKey: string;
  metricLabel: string;
  category: MetricCategory;
  unit: string;
  source: MetricOrigin;
  startDate: string;
  endDate: string;
  targetValue: number;
  baseline: number | null;
  actual: number | null;
  progress: number | null;
  status: TargetStatus;
  previousActual: number | null;
  note: string | null;
}

export interface ReportManualMetric {
  metricKey: string;
  label: string;
  scopeLabel: string;
  unit: string;
  value: number | null;
  previous: number | null;
  entries: number;
  method: string;
}

export interface MarketingReport {
  workspace: { id: string; name: string; timezone: string };
  period: {
    type: ReportType;
    start: string;
    end: string;
    label: string;
    previousStart: string;
    previousEnd: string;
  };
  generatedAt: string;
  generatedBy: string;
  demo: boolean;
  targets: ReportTarget[];
  content: {
    published: number;
    previousPublished: number;
    byFormat: Array<{ platform: ContentPlatform; format: ContentFormat; count: number; previous: number }>;
  };
  team: {
    totals: ReportTeamRow;
    /** Per person, for managers only; null for everyone else. */
    people: Array<ReportTeamRow & { userId: string | null; name: string }> | null;
  };
  manualMetrics: ReportManualMetric[];
  definitions: Array<{ key: string; label: string; unit: string; source: string; definition: string }>;
  missingData: string[];
}

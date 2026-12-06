/**
 * Every number shown in the app says where it came from.
 * The blueprint requires live API metrics, manual entries and calculated
 * values to be clearly distinguished.
 */
export const METRIC_SOURCES = ['platform_api', 'manual', 'calculated', 'demo'] as const;
export type MetricSource = (typeof METRIC_SOURCES)[number];

export const METRIC_SOURCE_LABELS: Record<MetricSource, string> = {
  platform_api: 'Live from platform',
  manual: 'Entered manually',
  calculated: 'Calculated',
  demo: 'Demo data',
};

export interface MetricValue {
  value: number | null;
  source: MetricSource;
  /** ISO timestamp of the last sync or entry; null when never synced. */
  updatedAt: string | null;
}

/** Progress toward a target as a 0-100 number; null when it cannot be computed. */
export function targetProgress(actual: number | null, target: number | null): number | null {
  if (actual === null || target === null || target <= 0) return null;
  return Math.min(100, Math.round((actual / target) * 100));
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  EvaluatedTarget,
  MarketingReport,
  MetricEntry,
  MetricEntryCreateInput,
  ReportType,
  Target,
  TargetCreateInput,
  TargetUpdateInput,
} from '@mos/shared';
import { apiDownload, apiRequest } from './api';
import { useSession } from './session';

function useWs() {
  const { user, workspace, demoMode } = useSession();
  const workspaceId = workspace?.id ?? '';
  const identity = { demoUserId: demoMode ? user?.id : undefined };
  const path = (p: string) => `/api/workspaces/${encodeURIComponent(workspaceId)}${p}`;
  const request = <T,>(p: string, init?: Parameters<typeof apiRequest>[2]) => apiRequest<T>(identity, path(p), init);
  return { workspaceId, request, identity, path, enabled: !!workspaceId && !!user };
}

export type TargetWhen = 'current' | 'upcoming' | 'ended' | 'all';

export const targetKeys = {
  all: (ws: string) => ['targets', ws] as const,
  list: (ws: string, when: TargetWhen) => ['targets', ws, 'list', when] as const,
  detail: (ws: string, id: string) => ['targets', ws, 'detail', id] as const,
  report: (ws: string, type: ReportType, date: string) => ['targets', ws, 'report', type, date] as const,
};

export interface TargetListResponse {
  targets: EvaluatedTarget[];
  today: string;
  timezone: string;
}

export interface TargetDetailResponse {
  target: EvaluatedTarget;
  entries: MetricEntry[];
  canRecord: boolean;
  canManage: boolean;
}

export function useTargets(when: TargetWhen = 'all', opts: { enabled?: boolean } = {}) {
  const { workspaceId, request, enabled } = useWs();
  return useQuery({
    queryKey: targetKeys.list(workspaceId, when),
    queryFn: () => request<TargetListResponse>(`/targets?when=${when}`),
    enabled: enabled && (opts.enabled ?? true),
  });
}

export function useTarget(id: string) {
  const { workspaceId, request, enabled } = useWs();
  return useQuery({
    queryKey: targetKeys.detail(workspaceId, id),
    queryFn: () => request<TargetDetailResponse>(`/targets/${encodeURIComponent(id)}`),
    enabled: enabled && !!id,
  });
}

/** Targets, values and reports all depend on each other: refresh them together. */
function useRefresh() {
  const qc = useQueryClient();
  const { workspaceId } = useWs();
  return () => qc.invalidateQueries({ queryKey: targetKeys.all(workspaceId) });
}

export function useCreateTarget() {
  const { request } = useWs();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: TargetCreateInput) => request<{ target: Target }>('/targets', { method: 'POST', body: input }).then((r) => r.target),
    onSuccess: refresh,
  });
}

export function useUpdateTarget(id: string) {
  const { request } = useWs();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (patch: TargetUpdateInput) =>
      request<{ target: Target }>(`/targets/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }).then((r) => r.target),
    onSuccess: refresh,
  });
}

export function useCopyTargetToNextPeriod() {
  const { request } = useWs();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) =>
      request<{ target: Target }>(`/targets/${encodeURIComponent(id)}/next-period`, { method: 'POST' }).then((r) => r.target),
    onSuccess: refresh,
  });
}

export function useDeleteTarget() {
  const { request } = useWs();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => request<void>(`/targets/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: refresh,
  });
}

export function useRecordValue() {
  const { request } = useWs();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: MetricEntryCreateInput) =>
      request<{ entry: MetricEntry }>('/metric-entries', { method: 'POST', body: input }).then((r) => r.entry),
    onSuccess: refresh,
  });
}

export function useDeleteValue() {
  const { request } = useWs();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => request<void>(`/metric-entries/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: refresh,
  });
}

export function useReport(type: ReportType, date: string, opts: { enabled?: boolean } = {}) {
  const { workspaceId, request, enabled } = useWs();
  return useQuery({
    queryKey: targetKeys.report(workspaceId, type, date),
    queryFn: () =>
      request<{ report: MarketingReport }>(`/reports?type=${type}&date=${encodeURIComponent(date)}`).then((r) => r.report),
    enabled: enabled && !!date && (opts.enabled ?? true),
  });
}

export function useDownloadReport() {
  const { identity, path } = useWs();
  return useMutation({
    mutationFn: (q: { type: ReportType; date: string; format: 'csv' | 'pdf' }) =>
      apiDownload(identity, path(`/reports/export?type=${q.type}&date=${encodeURIComponent(q.date)}&format=${q.format}`), `marketing-report.${q.format}`),
  });
}

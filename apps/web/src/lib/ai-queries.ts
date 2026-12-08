import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AiGeneration,
  AiLanguage,
  AiSettingsInput,
  AiStatus,
  ApplyDraftInput,
  AppliedRefs,
  BrandProfile,
  BrandProfileInput,
  DraftRequestInput,
} from '@mos/shared';
import { apiRequest } from './api';
import { useSession } from './session';

function useWs() {
  const { user, workspace, demoMode } = useSession();
  const workspaceId = workspace?.id ?? '';
  const identity = { demoUserId: demoMode ? user?.id : undefined };
  const request = <T,>(p: string, init?: Parameters<typeof apiRequest>[2]) =>
    apiRequest<T>(identity, `/api/workspaces/${encodeURIComponent(workspaceId)}${p}`, init);
  return { workspaceId, request, enabled: !!workspaceId && !!user };
}

export const aiKeys = {
  brand: (ws: string) => ['brand', ws] as const,
  all: (ws: string) => ['ai', ws] as const,
  status: (ws: string) => ['ai', ws, 'status'] as const,
  generations: (ws: string, f: Record<string, string | undefined>) => ['ai', ws, 'generations', f] as const,
  generation: (ws: string, id: string) => ['ai', ws, 'generation', id] as const,
};

export interface BrandProfileResponse {
  profile: BrandProfile;
  canEdit: boolean;
}

export function useBrandProfile() {
  const { workspaceId, request, enabled } = useWs();
  return useQuery({
    queryKey: aiKeys.brand(workspaceId),
    queryFn: () => request<BrandProfileResponse>('/brand-profile'),
    enabled,
  });
}

export function useSaveBrandProfile() {
  const { workspaceId, request } = useWs();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: BrandProfileInput) => request<BrandProfileResponse>('/brand-profile', { method: 'PUT', body: input }),
    onSuccess: (data) => qc.setQueryData(aiKeys.brand(workspaceId), data),
  });
}

export function useAiStatus(opts: { enabled?: boolean } = {}) {
  const { workspaceId, request, enabled } = useWs();
  return useQuery({
    queryKey: aiKeys.status(workspaceId),
    queryFn: () => request<AiStatus>('/ai/status'),
    enabled: enabled && (opts.enabled ?? true),
  });
}

export function useUpdateAiSettings() {
  const { workspaceId, request } = useWs();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AiSettingsInput) => request<AiStatus>('/ai/settings', { method: 'PUT', body: input }),
    onSuccess: (data) => qc.setQueryData(aiKeys.status(workspaceId), data),
  });
}

export function useAiConnectionTest() {
  const { workspaceId, request } = useWs();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (language: AiLanguage) =>
      request<{ generation: AiGeneration }>('/ai/test', { method: 'POST', body: { language } }).then((r) => r.generation),
    onSettled: () => qc.invalidateQueries({ queryKey: aiKeys.all(workspaceId) }),
  });
}

// --- M2: drafting ---------------------------------------------------------------
const qs = (o: Record<string, string | undefined>) => {
  const p = new URLSearchParams(Object.entries(o).filter((e): e is [string, string] => !!e[1])).toString();
  return p ? `?${p}` : '';
};

export function useGenerations(filters: { feature?: string; status?: string; contentId?: string } = {}) {
  const { workspaceId, request, enabled } = useWs();
  return useQuery({
    queryKey: aiKeys.generations(workspaceId, filters),
    queryFn: () => request<{ generations: AiGeneration[] }>(`/ai/generations${qs(filters)}`).then((r) => r.generations),
    enabled,
  });
}

export function useGeneration(id: string | null) {
  const { workspaceId, request, enabled } = useWs();
  return useQuery({
    queryKey: aiKeys.generation(workspaceId, id ?? ''),
    queryFn: () => request<{ generation: AiGeneration }>(`/ai/generations/${encodeURIComponent(id!)}`).then((r) => r.generation),
    enabled: enabled && !!id,
  });
}

/** After any change: refresh this generation, the history and the budget. */
function useAiRefresh() {
  const { workspaceId } = useWs();
  const qc = useQueryClient();
  return (g?: AiGeneration) => {
    if (g) qc.setQueryData(aiKeys.generation(workspaceId, g.id), g);
    void qc.invalidateQueries({ queryKey: aiKeys.all(workspaceId) });
  };
}

export function useCreateDraft() {
  const { request } = useWs();
  const refresh = useAiRefresh();
  return useMutation({
    mutationFn: (input: DraftRequestInput) =>
      request<{ generation: AiGeneration }>('/ai/drafts', { method: 'POST', body: input }).then((r) => r.generation),
    onSuccess: (g) => refresh(g),
    onError: () => refresh(),
  });
}

export function useRegenerate(id: string) {
  const { request } = useWs();
  const refresh = useAiRefresh();
  return useMutation({
    mutationFn: (input: { feedback: string; language?: AiLanguage }) =>
      request<{ generation: AiGeneration }>(`/ai/generations/${encodeURIComponent(id)}/regenerate`, { method: 'POST', body: input }).then((r) => r.generation),
    onSuccess: (g) => refresh(g),
    onError: () => refresh(),
  });
}

export function useEditDraft(id: string) {
  const { request } = useWs();
  const refresh = useAiRefresh();
  return useMutation({
    mutationFn: (output: unknown) =>
      request<{ generation: AiGeneration }>(`/ai/generations/${encodeURIComponent(id)}`, { method: 'PATCH', body: { output } }).then((r) => r.generation),
    onSuccess: (g) => refresh(g),
  });
}

export function useAcknowledgeFlags(id: string) {
  const { request } = useWs();
  const refresh = useAiRefresh();
  return useMutation({
    mutationFn: (input: { variationIndex: number; contentHash: string; flagIds: string[] }) =>
      request<{ generation: AiGeneration }>(`/ai/generations/${encodeURIComponent(id)}/acknowledge`, { method: 'POST', body: input }).then((r) => r.generation),
    onSuccess: (g) => refresh(g),
    onError: () => refresh(),
  });
}

export function useApplyDraft(id: string) {
  const { workspaceId, request } = useWs();
  const qc = useQueryClient();
  const refresh = useAiRefresh();
  return useMutation({
    mutationFn: (input: ApplyDraftInput) =>
      request<AppliedRefs & { generation: AiGeneration }>(`/ai/generations/${encodeURIComponent(id)}/apply`, { method: 'POST', body: input }),
    onSuccess: (r) => {
      refresh(r.generation);
      void qc.invalidateQueries({ queryKey: ['content', workspaceId] });
    },
    onError: () => refresh(),
  });
}

export function useRejectDraft(id: string) {
  const { request } = useWs();
  const refresh = useAiRefresh();
  return useMutation({
    mutationFn: (note: string) =>
      request<{ generation: AiGeneration }>(`/ai/generations/${encodeURIComponent(id)}/reject`, { method: 'POST', body: { note } }).then((r) => r.generation),
    onSuccess: (g) => refresh(g),
  });
}

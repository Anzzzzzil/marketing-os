import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AiGeneration, AiLanguage, AiSettingsInput, AiStatus, BrandProfile, BrandProfileInput } from '@mos/shared';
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

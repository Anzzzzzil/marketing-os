import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Campaign,
  CampaignInput,
  ContentCreateInput,
  ContentDetailResponse,
  ContentItem,
  ContentListQuery,
  ContentStatusInput,
  ContentUpdateInput,
  ContentVariant,
  MediaWithPreview,
  VariantInput,
} from '@mos/shared';
import { apiRequest } from './api';
import { useSession } from './session';

function useWs() {
  const { user, workspace, demoMode } = useSession();
  const workspaceId = workspace?.id ?? '';
  const identity = { demoUserId: demoMode ? user?.id : undefined };
  const request = <T,>(path: string, init?: Parameters<typeof apiRequest>[2]) =>
    apiRequest<T>(identity, `/api/workspaces/${encodeURIComponent(workspaceId)}${path}`, init);
  return { workspaceId, request, enabled: !!workspaceId && !!user };
}

const qs = (o: Record<string, string | undefined>) => {
  const p = new URLSearchParams(Object.entries(o).filter((e): e is [string, string] => !!e[1])).toString();
  return p ? `?${p}` : '';
};

export const contentKeys = {
  campaigns: (ws: string) => ['campaigns', ws] as const,
  list: (ws: string, f: ContentListQuery) => ['content', ws, 'list', f] as const,
  all: (ws: string) => ['content', ws] as const,
  detail: (ws: string, id: string) => ['content', ws, 'detail', id] as const,
  media: (ws: string, f: Record<string, string | undefined>) => ['media', ws, f] as const,
  allMedia: (ws: string) => ['media', ws] as const,
};

/** Refresh everything that content changes can affect. */
function useRefresh() {
  const qc = useQueryClient();
  const { workspaceId } = useWs();
  return (opts: { media?: boolean; tasks?: boolean } = {}) => {
    void qc.invalidateQueries({ queryKey: contentKeys.all(workspaceId) });
    void qc.invalidateQueries({ queryKey: ['notifications', workspaceId] });
    // Published content counts toward calculated targets.
    void qc.invalidateQueries({ queryKey: ['targets', workspaceId] });
    if (opts.media) void qc.invalidateQueries({ queryKey: contentKeys.allMedia(workspaceId) });
    if (opts.tasks) void qc.invalidateQueries({ queryKey: ['tasks', workspaceId] });
  };
}

// --- Campaigns ------------------------------------------------------------------
export function useCampaigns() {
  const { workspaceId, request, enabled } = useWs();
  return useQuery({
    queryKey: contentKeys.campaigns(workspaceId),
    queryFn: () => request<{ campaigns: Campaign[] }>('/campaigns').then((r) => r.campaigns),
    enabled,
    staleTime: 60_000,
  });
}

function useCampaignMutation<V>(fn: (request: ReturnType<typeof useWs>['request'], v: V) => Promise<unknown>) {
  const { request, workspaceId } = useWs();
  const qc = useQueryClient();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (v: V) => fn(request, v),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: contentKeys.campaigns(workspaceId) });
      refresh();
    },
  });
}

export const useCreateCampaign = () =>
  useCampaignMutation<CampaignInput>((request, input) => request('/campaigns', { method: 'POST', body: input }));
export const useUpdateCampaign = () =>
  useCampaignMutation<{ id: string; patch: Partial<CampaignInput> }>((request, { id, patch }) =>
    request(`/campaigns/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }),
  );
export const useDeleteCampaign = () =>
  useCampaignMutation<string>((request, id) => request(`/campaigns/${encodeURIComponent(id)}`, { method: 'DELETE' }));

// --- Content ---------------------------------------------------------------------
export function useContentList(filters: ContentListQuery = {}) {
  const { workspaceId, request, enabled } = useWs();
  return useQuery({
    queryKey: contentKeys.list(workspaceId, filters),
    queryFn: () => request<{ content: ContentItem[] }>(`/content${qs(filters)}`).then((r) => r.content),
    enabled,
  });
}

export function useContent(id: string) {
  const { workspaceId, request, enabled } = useWs();
  return useQuery({
    queryKey: contentKeys.detail(workspaceId, id),
    queryFn: () => request<ContentDetailResponse>(`/content/${encodeURIComponent(id)}`),
    enabled: enabled && !!id,
    retry: (count, error) => (error as { status?: number }).status !== 404 && count < 2,
  });
}

export function useCreateContent() {
  const { request } = useWs();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: ContentCreateInput) =>
      request<{ content: ContentItem }>('/content', { method: 'POST', body: input }).then((r) => r.content),
    onSuccess: () => refresh(),
  });
}

export function useUpdateContent(id: string) {
  const { request } = useWs();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (patch: ContentUpdateInput) =>
      request<{ content: ContentItem }>(`/content/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }).then((r) => r.content),
    onSuccess: () => refresh(),
  });
}

/** Used by calendar drag-and-drop and the Reschedule dialog. */
export function useReschedule() {
  const { request } = useWs();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, publishAt }: { id: string; publishAt: string }) =>
      request<{ content: ContentItem }>(`/content/${encodeURIComponent(id)}/schedule`, { method: 'PATCH', body: { publishAt } }),
    onSuccess: () => refresh(),
  });
}

export function useContentStatus(id: string) {
  const { request } = useWs();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: ContentStatusInput) =>
      request<{ content: ContentItem }>(`/content/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: input }),
    onSuccess: () => refresh(),
  });
}

export function useDuplicateContent() {
  const { request } = useWs();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) =>
      request<{ content: ContentItem }>(`/content/${encodeURIComponent(id)}/duplicate`, { method: 'POST' }).then((r) => r.content),
    onSuccess: () => refresh(),
  });
}

export function useDeleteContent() {
  const { request } = useWs();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => request<void>(`/content/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: () => refresh({ tasks: true }),
  });
}

export function useSaveVariant(contentId: string) {
  const { request } = useWs();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, input }: { id?: string; input: VariantInput }) =>
      request<{ variant: ContentVariant }>(
        id ? `/content/${encodeURIComponent(contentId)}/variants/${encodeURIComponent(id)}` : `/content/${encodeURIComponent(contentId)}/variants`,
        { method: id ? 'PUT' : 'POST', body: input },
      ).then((r) => r.variant),
    onSuccess: () => refresh({ media: true }),
  });
}

export function useDeleteVariant(contentId: string) {
  const { request } = useWs();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (variantId: string) =>
      request<void>(`/content/${encodeURIComponent(contentId)}/variants/${encodeURIComponent(variantId)}`, { method: 'DELETE' }),
    onSuccess: () => refresh({ media: true }),
  });
}

// --- Media library -----------------------------------------------------------------
export function useMedia(filters: { kind?: string; tag?: string; q?: string } = {}, opts: { enabled?: boolean } = {}) {
  const { workspaceId, request, enabled } = useWs();
  return useQuery({
    queryKey: contentKeys.media(workspaceId, filters),
    queryFn: () => request<{ media: MediaWithPreview[] }>(`/media${qs(filters)}`).then((r) => r.media),
    enabled: enabled && (opts.enabled ?? true),
    // preview links expire after 10 minutes; refresh well before that
    staleTime: 4 * 60_000,
    refetchInterval: 8 * 60_000,
  });
}

/** Measure an image or video in the browser so its size and length can be checked. */
export async function measureMedia(file: File): Promise<{ width?: number; height?: number; durationSeconds?: number }> {
  if (typeof URL.createObjectURL !== 'function') return {};
  const url = URL.createObjectURL(file);
  try {
    if (file.type.startsWith('image/')) {
      return await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
        img.onerror = () => resolve({});
        img.src = url;
        setTimeout(() => resolve({}), 5000);
      });
    }
    if (file.type.startsWith('video/')) {
      return await new Promise((resolve) => {
        const v = document.createElement('video');
        v.preload = 'metadata';
        v.onloadedmetadata = () =>
          resolve({ width: v.videoWidth || undefined, height: v.videoHeight || undefined, durationSeconds: Number.isFinite(v.duration) ? v.duration : undefined });
        v.onerror = () => resolve({});
        v.src = url;
        setTimeout(() => resolve({}), 8000);
      });
    }
    return {};
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
}

export function useUploadMedia() {
  const { request } = useWs();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async (file: File) => {
      const meta = await measureMedia(file);
      const form = new FormData();
      // details first: the server reads fields that arrive before the file
      if (meta.width) form.append('width', String(Math.round(meta.width)));
      if (meta.height) form.append('height', String(Math.round(meta.height)));
      if (meta.durationSeconds !== undefined) form.append('durationSeconds', meta.durationSeconds.toFixed(2));
      form.append('file', file, file.name);
      return request<{ media: MediaWithPreview }>('/media', { method: 'POST', form }).then((r) => r.media);
    },
    onSuccess: () => refresh({ media: true }),
  });
}

export function useUpdateMedia() {
  const { request } = useWs();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: { name?: string; tags?: string[]; altText?: string; rightsNotes?: string } }) =>
      request<{ media: MediaWithPreview }>(`/media/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }),
    onSuccess: () => refresh({ media: true }),
  });
}

export function useDeleteMedia() {
  const { request } = useWs();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => request<void>(`/media/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: () => refresh({ media: true }),
  });
}

export function useMediaDownloadUrl() {
  const { request } = useWs();
  return (id: string) => request<{ url: string }>(`/media/${encodeURIComponent(id)}/url`).then((r) => r.url);
}

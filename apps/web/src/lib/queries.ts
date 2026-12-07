import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AppNotification,
  Member,
  StatusChangeInput,
  Task,
  TaskActivity,
  TaskAttachment,
  TaskCreateInput,
  TaskDetail,
  TaskListQuery,
  TaskUpdateInput,
  WorkloadRow,
} from '@mos/shared';
import { apiRequest } from './api';
import { useSession } from './session';

/** API helper bound to the current user and workspace. */
function useWorkspaceApi() {
  const { user, workspace, demoMode } = useSession();
  const workspaceId = workspace?.id ?? '';
  const identity = { demoUserId: demoMode ? user?.id : undefined };
  const request = <T,>(path: string, init?: Parameters<typeof apiRequest>[2]) =>
    apiRequest<T>(identity, `/api/workspaces/${encodeURIComponent(workspaceId)}${path}`, init);
  return { workspaceId, userId: user?.id ?? '', request, enabled: !!workspaceId && !!user };
}

export const keys = {
  members: (ws: string) => ['members', ws] as const,
  tasks: (ws: string, user: string, filters?: TaskListQuery) => ['tasks', ws, user, filters ?? {}] as const,
  allTasks: (ws: string) => ['tasks', ws] as const,
  task: (ws: string, id: string) => ['task', ws, id] as const,
  workload: (ws: string, days: number) => ['workload', ws, days] as const,
  notifications: (ws: string, user: string) => ['notifications', ws, user] as const,
};

export function useMembers() {
  const { workspaceId, request, enabled } = useWorkspaceApi();
  return useQuery({
    queryKey: keys.members(workspaceId),
    queryFn: () => request<{ members: Member[] }>('/members').then((r) => r.members),
    enabled,
    staleTime: 60_000,
  });
}

export function useTasks(filters: TaskListQuery = {}, opts: { enabled?: boolean } = {}) {
  const { workspaceId, userId, request, enabled } = useWorkspaceApi();
  const params = new URLSearchParams(
    Object.entries(filters).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== ''),
  ).toString();
  return useQuery({
    queryKey: keys.tasks(workspaceId, userId, filters),
    queryFn: () => request<{ tasks: Task[] }>(`/tasks${params ? `?${params}` : ''}`).then((r) => r.tasks),
    enabled: enabled && (opts.enabled ?? true),
  });
}

export function useTask(taskId: string) {
  const { workspaceId, request, enabled } = useWorkspaceApi();
  return useQuery({
    queryKey: keys.task(workspaceId, taskId),
    queryFn: () => request<TaskDetail>(`/tasks/${encodeURIComponent(taskId)}`),
    enabled: enabled && !!taskId,
    retry: (count, error) => (error as { status?: number }).status !== 404 && count < 2,
  });
}

export function useWorkload(days: number) {
  const { workspaceId, request, enabled } = useWorkspaceApi();
  return useQuery({
    queryKey: keys.workload(workspaceId, days),
    queryFn: () => request<{ days: number; rows: WorkloadRow[]; unassigned: number }>(`/workload?days=${days}`),
    enabled,
  });
}

export function useNotifications() {
  const { workspaceId, userId, request, enabled } = useWorkspaceApi();
  return useQuery({
    queryKey: keys.notifications(workspaceId, userId),
    queryFn: () => request<{ notifications: AppNotification[]; unread: number }>('/notifications'),
    enabled,
    refetchInterval: 30_000,
  });
}

/** After any task change, refresh lists, the task, workload and notifications. */
function useInvalidateTaskData() {
  const qc = useQueryClient();
  const { workspaceId } = useWorkspaceApi();
  return (taskId?: string) => {
    void qc.invalidateQueries({ queryKey: keys.allTasks(workspaceId) });
    void qc.invalidateQueries({ queryKey: ['workload', workspaceId] });
    void qc.invalidateQueries({ queryKey: ['notifications', workspaceId] });
    // Production tasks appear on their content item's page too.
    void qc.invalidateQueries({ queryKey: ['content', workspaceId] });
    // Completed tasks count toward calculated targets.
    void qc.invalidateQueries({ queryKey: ['targets', workspaceId] });
    if (taskId) void qc.invalidateQueries({ queryKey: keys.task(workspaceId, taskId) });
  };
}

export function useCreateTask() {
  const { request } = useWorkspaceApi();
  const refresh = useInvalidateTaskData();
  return useMutation({
    mutationFn: (input: TaskCreateInput) => request<{ task: Task }>('/tasks', { method: 'POST', body: input }).then((r) => r.task),
    onSuccess: (task) => refresh(task.id),
  });
}

export function useUpdateTask(taskId: string) {
  const { request } = useWorkspaceApi();
  const refresh = useInvalidateTaskData();
  return useMutation({
    mutationFn: (patch: TaskUpdateInput) =>
      request<{ task: Task }>(`/tasks/${encodeURIComponent(taskId)}`, { method: 'PATCH', body: patch }).then((r) => r.task),
    onSuccess: () => refresh(taskId),
  });
}

export function useChangeStatus(taskId: string) {
  const { request } = useWorkspaceApi();
  const refresh = useInvalidateTaskData();
  return useMutation({
    mutationFn: (input: StatusChangeInput) =>
      request<{ task: Task }>(`/tasks/${encodeURIComponent(taskId)}/status`, { method: 'PATCH', body: input }).then((r) => r.task),
    onSuccess: () => refresh(taskId),
  });
}

export function useAddComment(taskId: string) {
  const { request } = useWorkspaceApi();
  const refresh = useInvalidateTaskData();
  return useMutation({
    mutationFn: (body: string) =>
      request<{ comment: TaskActivity }>(`/tasks/${encodeURIComponent(taskId)}/comments`, { method: 'POST', body: { body } }),
    onSuccess: () => refresh(taskId),
  });
}

export function useAddLink(taskId: string) {
  const { request } = useWorkspaceApi();
  const refresh = useInvalidateTaskData();
  return useMutation({
    mutationFn: (link: { name: string; url: string }) =>
      request<{ attachment: TaskAttachment }>(`/tasks/${encodeURIComponent(taskId)}/links`, { method: 'POST', body: link }),
    onSuccess: () => refresh(taskId),
  });
}

export function useUploadFile(taskId: string) {
  const { request } = useWorkspaceApi();
  const refresh = useInvalidateTaskData();
  return useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('file', file, file.name);
      return request<{ attachment: TaskAttachment }>(`/tasks/${encodeURIComponent(taskId)}/files`, { method: 'POST', form });
    },
    onSuccess: () => refresh(taskId),
  });
}

export function useDeleteAttachment(taskId: string) {
  const { request } = useWorkspaceApi();
  const refresh = useInvalidateTaskData();
  return useMutation({
    mutationFn: (attachmentId: string) =>
      request<void>(`/attachments/${encodeURIComponent(attachmentId)}`, { method: 'DELETE' }),
    onSuccess: () => refresh(taskId),
  });
}

export function useAttachmentUrl() {
  const { request } = useWorkspaceApi();
  return (attachmentId: string) =>
    request<{ url: string }>(`/attachments/${encodeURIComponent(attachmentId)}/url`).then((r) => r.url);
}

export function useMarkNotificationsRead() {
  const { request, workspaceId } = useWorkspaceApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids?: string[]) => request<void>('/notifications/read', { method: 'POST', body: ids ? { ids } : {} }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications', workspaceId] }),
  });
}

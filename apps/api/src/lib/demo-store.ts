/**
 * In-memory store used when DEMO_MODE=true. Sample data only.
 * IDs match the web app's demo users so the two line up.
 */
import type { TaskStatus } from '@mos/shared';
import type { AuditEntry, DataStore, Membership, Task } from './types.ts';

const MEMBERS: Array<{ userId: string } & Membership> = [
  { userId: 'u-admin', workspaceId: 'ws-simplex', workspaceName: 'Simplex Windows & Doors', role: 'super_admin' },
  { userId: 'u-admin', workspaceId: 'ws-fable', workspaceName: 'Fable Curtains & Blinds', role: 'super_admin' },
  { userId: 'u-manager', workspaceId: 'ws-simplex', workspaceName: 'Simplex Windows & Doors', role: 'marketing_manager' },
  { userId: 'u-creator', workspaceId: 'ws-simplex', workspaceName: 'Simplex Windows & Doors', role: 'content_creator' },
  { userId: 'u-designer', workspaceId: 'ws-simplex', workspaceName: 'Simplex Windows & Doors', role: 'graphic_designer' },
  { userId: 'u-editor', workspaceId: 'ws-simplex', workspaceName: 'Simplex Windows & Doors', role: 'video_editor' },
  { userId: 'u-exec', workspaceId: 'ws-simplex', workspaceName: 'Simplex Windows & Doors', role: 'social_media_executive' },
  { userId: 'u-viewer', workspaceId: 'ws-simplex', workspaceName: 'Simplex Windows & Doors', role: 'viewer' },
];

function seedTasks(): Task[] {
  return [
    { id: 't1', workspaceId: 'ws-simplex', title: 'Reel: steel vs aluminium window strength test', assigneeId: 'u-editor', reviewerId: 'u-manager', status: 'in_progress', priority: 'high', dueAt: null },
    { id: 't2', workspaceId: 'ws-simplex', title: 'Carousel design: 5 window styles', assigneeId: 'u-designer', reviewerId: 'u-manager', status: 'submitted', priority: 'medium', dueAt: null },
    { id: 't3', workspaceId: 'ws-simplex', title: 'Caption + script: customer site visit', assigneeId: 'u-creator', reviewerId: 'u-manager', status: 'needs_revision', priority: 'medium', dueAt: null },
    { id: 't4', workspaceId: 'ws-simplex', title: 'YouTube Short: installation time-lapse', assigneeId: 'u-editor', reviewerId: 'u-manager', status: 'assigned', priority: 'low', dueAt: null },
    { id: 't9', workspaceId: 'ws-fable', title: 'Blinds colour guide carousel', assigneeId: 'u-admin', reviewerId: null, status: 'in_progress', priority: 'medium', dueAt: null },
  ];
}

export function createDemoStore(): DataStore & { auditLog: AuditEntry[] } {
  const tasks = seedTasks();
  const auditLog: AuditEntry[] = [];
  const knownUsers = new Set(MEMBERS.map((m) => m.userId));

  return {
    auditLog,
    async authenticate({ demoUser }) {
      return demoUser && knownUsers.has(demoUser) ? { userId: demoUser } : null;
    },
    async memberships(userId) {
      return MEMBERS.filter((m) => m.userId === userId).map(({ workspaceId, workspaceName, role }) => ({
        workspaceId,
        workspaceName,
        role,
      }));
    },
    async listTasks(workspaceId, { assigneeId }) {
      return tasks
        .filter((t) => t.workspaceId === workspaceId)
        .filter((t) => (assigneeId ? t.assigneeId === assigneeId : true))
        .map((t) => ({ ...t }));
    },
    async getTask(workspaceId, taskId) {
      const t = tasks.find((x) => x.id === taskId && x.workspaceId === workspaceId);
      return t ? { ...t } : null;
    },
    async updateTaskStatus(task, status: TaskStatus) {
      const t = tasks.find((x) => x.id === task.id);
      if (!t) throw new Error('Task disappeared');
      t.status = status;
      return { ...t };
    },
    async audit(entry) {
      auditLog.push(entry);
    },
  };
}

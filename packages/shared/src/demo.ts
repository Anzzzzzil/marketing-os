/**
 * DEMO DIRECTORY - sample people and workspaces used when DEMO_MODE is on.
 * Shared by the web app (sign-in screen) and the API (demo store) so both
 * always agree on who exists. Never used in Supabase mode.
 */
import type { Role } from './roles.ts';

export interface DemoUser {
  id: string;
  name: string;
  email: string;
  initials: string;
}

export interface DemoWorkspace {
  id: string;
  name: string;
  timezone: string;
  initials: string;
}

export interface DemoMembership {
  workspaceId: string;
  userId: string;
  role: Role;
}

export const DEMO_USERS: DemoUser[] = [
  { id: 'u-admin', name: 'Anzil (Admin)', email: 'admin@demo.local', initials: 'AZ' },
  { id: 'u-manager', name: 'Meera Nair', email: 'manager@demo.local', initials: 'MN' },
  { id: 'u-creator', name: 'Rahul Menon', email: 'creator@demo.local', initials: 'RM' },
  { id: 'u-designer', name: 'Fathima Rasheed', email: 'designer@demo.local', initials: 'FR' },
  { id: 'u-editor', name: 'Arjun Das', email: 'editor@demo.local', initials: 'AD' },
  { id: 'u-exec', name: 'Sneha Thomas', email: 'exec@demo.local', initials: 'ST' },
  { id: 'u-viewer', name: 'Board Viewer', email: 'viewer@demo.local', initials: 'BV' },
];

export const DEMO_WORKSPACES: DemoWorkspace[] = [
  { id: 'ws-simplex', name: 'Simplex Windows & Doors', timezone: 'Asia/Kolkata', initials: 'SW' },
  { id: 'ws-fable', name: 'Fable Curtains & Blinds', timezone: 'Asia/Kolkata', initials: 'FB' },
];

export const DEMO_MEMBERSHIPS: DemoMembership[] = [
  { workspaceId: 'ws-simplex', userId: 'u-admin', role: 'super_admin' },
  { workspaceId: 'ws-fable', userId: 'u-admin', role: 'super_admin' },
  { workspaceId: 'ws-simplex', userId: 'u-manager', role: 'marketing_manager' },
  { workspaceId: 'ws-fable', userId: 'u-manager', role: 'viewer' },
  { workspaceId: 'ws-simplex', userId: 'u-creator', role: 'content_creator' },
  { workspaceId: 'ws-simplex', userId: 'u-designer', role: 'graphic_designer' },
  { workspaceId: 'ws-simplex', userId: 'u-editor', role: 'video_editor' },
  { workspaceId: 'ws-simplex', userId: 'u-exec', role: 'social_media_executive' },
  { workspaceId: 'ws-simplex', userId: 'u-viewer', role: 'viewer' },
];

export function demoUser(id: string): DemoUser | undefined {
  return DEMO_USERS.find((u) => u.id === id);
}

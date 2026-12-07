/**
 * Roles and permissions for MARKETING OS.
 *
 * This file is the single source of truth for "who can do what".
 * The web app uses it to shape navigation; the API uses it to authorise
 * requests; the SQL row-level-security policies mirror the same rules.
 * Hiding a button is never the security boundary.
 */

export const ROLES = [
  'super_admin',
  'marketing_manager',
  'content_creator',
  'graphic_designer',
  'video_editor',
  'social_media_executive',
  'viewer',
] as const;

export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  super_admin: 'Super Admin',
  marketing_manager: 'Marketing Manager',
  content_creator: 'Content Creator',
  graphic_designer: 'Graphic Designer',
  video_editor: 'Video Editor',
  social_media_executive: 'Social Media Executive',
  viewer: 'Viewer',
};

export const PERMISSIONS = [
  'workspace:manage',
  'members:manage',
  'integrations:manage',
  'brand:edit',
  'campaigns:manage',
  'content:view',
  'content:create',
  'content:approve',
  'publishing:manage',
  'tasks:view_own',
  'tasks:view_all',
  'tasks:create',
  'tasks:assign',
  'tasks:review',
  'inbox:view',
  'inbox:reply',
  'templates:manage',
  'templates:use',
  'analytics:view',
  'ai:use',
  'ai:manage',
  'targets:view',
  'targets:manage',
  'metrics:record',
  'reports:view',
  'media:view',
  'media:upload',
  'settings:view',
  'audit:view',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const ALL: readonly Permission[] = PERMISSIONS;

const MEMBER_BASE: readonly Permission[] = [
  'content:view',
  'tasks:view_own',
  'media:view',
  'media:upload',
  'targets:view',
  'analytics:view',
];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  super_admin: ALL,
  marketing_manager: ALL.filter(
    (p) => p !== 'workspace:manage' && p !== 'integrations:manage',
  ),
  content_creator: [...MEMBER_BASE, 'content:create', 'ai:use', 'templates:use'],
  graphic_designer: [...MEMBER_BASE],
  video_editor: [...MEMBER_BASE],
  social_media_executive: [
    ...MEMBER_BASE,
    'publishing:manage',
    'inbox:view',
    'inbox:reply',
    'templates:use',
    'ai:use',
    'metrics:record',
  ],
  viewer: ['content:view', 'analytics:view', 'targets:view', 'reports:view'],
};

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

export function permissionsFor(role: Role): ReadonlySet<Permission> {
  return new Set(ROLE_PERMISSIONS[role]);
}

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function canAny(role: Role, permissions: readonly Permission[]): boolean {
  return permissions.some((p) => can(role, p));
}

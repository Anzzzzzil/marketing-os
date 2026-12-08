import { canAny, type Permission, type Role } from './roles.ts';

export type NavKey =
  | 'overview'
  | 'accounts'
  | 'calendar'
  | 'studio'
  | 'publishing'
  | 'inbox'
  | 'templates'
  | 'analytics'
  | 'ai'
  | 'tasks'
  | 'targets'
  | 'media'
  | 'settings';

export interface NavItem {
  key: NavKey;
  label: string;
  path: string;
  /** The user needs at least one of these to see the item. */
  anyOf: readonly Permission[];
  /** Phase in which the module becomes functional. */
  phase: number;
  group: 'main' | 'content' | 'community' | 'team' | 'system';
}

/** Modules up to this roadmap phase have working screens. */
export const BUILT_THROUGH_PHASE = 5;

export const NAV_ITEMS: readonly NavItem[] = [
  { key: 'overview', label: 'Overview', path: '/', anyOf: ['content:view', 'tasks:view_own'], phase: 1, group: 'main' },
  { key: 'accounts', label: 'Social Accounts', path: '/accounts', anyOf: ['integrations:manage', 'publishing:manage'], phase: 6, group: 'main' },
  { key: 'calendar', label: 'Content Calendar', path: '/calendar', anyOf: ['content:view'], phase: 3, group: 'content' },
  { key: 'studio', label: 'Content Studio', path: '/studio', anyOf: ['content:create', 'content:approve', 'publishing:manage'], phase: 3, group: 'content' },
  { key: 'publishing', label: 'Publishing Queue', path: '/publishing', anyOf: ['publishing:manage'], phase: 8, group: 'content' },
  { key: 'inbox', label: 'Social Inbox', path: '/inbox', anyOf: ['inbox:view'], phase: 7, group: 'community' },
  { key: 'templates', label: 'Reply Templates', path: '/templates', anyOf: ['templates:manage', 'templates:use'], phase: 7, group: 'community' },
  { key: 'analytics', label: 'Engagement Analytics', path: '/analytics', anyOf: ['analytics:view'], phase: 8, group: 'community' },
  { key: 'ai', label: 'AI Studio', path: '/ai', anyOf: ['ai:use'], phase: 5, group: 'content' },
  { key: 'tasks', label: 'Tasks & Team', path: '/tasks', anyOf: ['tasks:view_own', 'tasks:view_all'], phase: 2, group: 'team' },
  { key: 'targets', label: 'Targets & Reports', path: '/targets', anyOf: ['targets:view', 'reports:view'], phase: 4, group: 'team' },
  { key: 'media', label: 'Media Library', path: '/media', anyOf: ['media:view'], phase: 3, group: 'content' },
  { key: 'settings', label: 'Settings', path: '/settings', anyOf: ['settings:view'], phase: 1, group: 'system' },
];

export function navFor(role: Role): NavItem[] {
  return NAV_ITEMS.filter((item) => canAny(role, item.anyOf));
}

export function findNavItem(key: NavKey): NavItem {
  const item = NAV_ITEMS.find((i) => i.key === key);
  if (!item) throw new Error(`Unknown nav item: ${key}`);
  return item;
}

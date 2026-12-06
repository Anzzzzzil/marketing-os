import {
  BarChart3,
  Bot,
  CalendarDays,
  Image,
  Inbox,
  LayoutDashboard,
  ListChecks,
  MessageSquareText,
  PenSquare,
  Send,
  Settings,
  Share2,
  Target,
  type LucideIcon,
} from 'lucide-react';
import type { NavKey } from '@mos/shared';

export const NAV_ICONS: Record<NavKey, LucideIcon> = {
  overview: LayoutDashboard,
  accounts: Share2,
  calendar: CalendarDays,
  studio: PenSquare,
  publishing: Send,
  inbox: Inbox,
  templates: MessageSquareText,
  analytics: BarChart3,
  ai: Bot,
  tasks: ListChecks,
  targets: Target,
  media: Image,
  settings: Settings,
};

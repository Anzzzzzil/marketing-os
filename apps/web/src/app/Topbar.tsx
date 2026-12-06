import { LogOut, Menu } from 'lucide-react';
import { ROLE_LABELS } from '@mos/shared';
import { useSession } from '../lib/session';
import type { DateRange } from '../lib/demo-data';
import { Avatar, Badge, Button } from '../components/ui';
import { NotificationsBell } from './NotificationsBell';

const RANGES: Array<{ value: DateRange; label: string }> = [
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
];

const selectClass =
  'rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-800 hover:border-slate-300';

export function Topbar({ onMenu }: { onMenu: () => void }) {
  const { user, access, workspace, role, dateRange, setDateRange, switchWorkspace, signOut, demoMode } = useSession();

  return (
    <header className="sticky top-0 z-20 flex h-14 items-center gap-2 sm:gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur">
      <Button variant="ghost" className="lg:hidden" onClick={onMenu} aria-label="Open navigation">
        <Menu size={18} />
      </Button>

      <label className="sr-only" htmlFor="workspace-select">Workspace</label>
      <select
        id="workspace-select"
        className={selectClass + ' min-w-0 max-w-[11rem] font-medium sm:max-w-[16rem]'}
        value={workspace?.id ?? ''}
        onChange={(e) => switchWorkspace(e.target.value)}
      >
        {access.map((a) => (
          <option key={a.workspace.id} value={a.workspace.id}>
            {a.workspace.name}
          </option>
        ))}
      </select>

      <label className="sr-only" htmlFor="range-select">Date range</label>
      <select
        id="range-select"
        className={selectClass + ' hidden sm:block'}
        value={dateRange}
        onChange={(e) => setDateRange(e.target.value as DateRange)}
      >
        {RANGES.map((r) => (
          <option key={r.value} value={r.value}>
            {r.label}
          </option>
        ))}
      </select>

      <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-3">
        {demoMode && (
          <span className="hidden sm:inline">
            <Badge tone="warning">Demo mode</Badge>
          </span>
        )}
        {role && (
          <span className="hidden md:inline">
            <Badge tone="brand">{ROLE_LABELS[role]}</Badge>
          </span>
        )}
        {workspace && <NotificationsBell />}
        {user && (
          <span className="hidden items-center gap-2 sm:flex">
            <Avatar initials={user.initials} />
            <span className="hidden text-sm font-medium text-slate-800 lg:inline">{user.name}</span>
          </span>
        )}
        <Button variant="ghost" onClick={() => void signOut()} aria-label="Sign out" title="Sign out">
          <LogOut size={17} />
        </Button>
      </div>
    </header>
  );
}

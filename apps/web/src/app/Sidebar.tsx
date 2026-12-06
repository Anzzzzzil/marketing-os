import { NavLink } from 'react-router-dom';
import { BUILT_THROUGH_PHASE, navFor, type NavItem } from '@mos/shared';
import { useSession } from '../lib/session';
import { cn } from '../lib/cn';
import { NAV_ICONS } from './nav-icons';

const GROUPS: Array<{ key: NavItem['group']; label: string | null }> = [
  { key: 'main', label: null },
  { key: 'content', label: 'Content' },
  { key: 'community', label: 'Community' },
  { key: 'team', label: 'Team' },
  { key: 'system', label: 'System' },
];

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { role } = useSession();
  const items = role ? navFor(role) : [];

  return (
    <nav aria-label="Main" className="flex h-full flex-col bg-ink-900 text-slate-300">
      <div className="flex h-14 items-center gap-2 px-4">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-xs font-bold text-white">
          MO
        </span>
        <span className="text-sm font-semibold tracking-wide text-white">MARKETING OS</span>
      </div>
      <div className="flex-1 overflow-y-auto px-2 pb-4">
        {GROUPS.map((group) => {
          const groupItems = items.filter((i) => i.group === group.key);
          if (groupItems.length === 0) return null;
          return (
            <div key={group.key} className="mt-3">
              {group.label && (
                <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  {group.label}
                </p>
              )}
              <ul className="space-y-0.5">
                {groupItems.map((item) => {
                  const Icon = NAV_ICONS[item.key];
                  return (
                    <li key={item.key}>
                      <NavLink
                        to={item.path}
                        end={item.path === '/'}
                        onClick={onNavigate}
                        className={({ isActive }) =>
                          cn(
                            'flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors',
                            isActive ? 'bg-white/10 font-medium text-white' : 'hover:bg-white/5 hover:text-white',
                          )
                        }
                      >
                        <Icon size={17} aria-hidden />
                        <span className="flex-1">{item.label}</span>
                        {item.phase > BUILT_THROUGH_PHASE && (
                          <span className="text-[10px] text-slate-500" title={`Built in phase ${item.phase}`}>
                            P{item.phase}
                          </span>
                        )}
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </nav>
  );
}

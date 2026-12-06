import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { X } from 'lucide-react';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { ErrorBoundary } from './ErrorBoundary';
import { useSession } from '../lib/session';
import { EmptyState } from '../components/ui';

export function AppShell() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { workspace } = useSession();
  const location = useLocation();

  // Close the phone menu when the page changes (e.g. browser back button).
  const [lastPath, setLastPath] = useState(location.pathname);
  if (lastPath !== location.pathname) {
    setLastPath(location.pathname);
    setMenuOpen(false);
  }

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [menuOpen]);

  return (
    <div className="flex h-full">
      <aside className="hidden w-60 shrink-0 lg:block">
        <Sidebar />
      </aside>

      {menuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <button
            type="button"
            className="absolute inset-0 bg-slate-900/50"
            aria-label="Close navigation"
            onClick={() => setMenuOpen(false)}
          />
          <div className="relative h-full w-64">
            <Sidebar onNavigate={() => setMenuOpen(false)} />
            <button
              type="button"
              className="absolute top-3 right-3 rounded p-1 text-slate-300 hover:text-white"
              aria-label="Close navigation"
              onClick={() => setMenuOpen(false)}
            >
              <X size={18} />
            </button>
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar onMenu={() => setMenuOpen(true)} />
        <main className="relative flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
          <ErrorBoundary>
            {workspace ? (
              <Outlet />
            ) : (
              <EmptyState title="You are not a member of any workspace yet">
                Ask a Super Admin to invite you, or create a workspace once Supabase is connected.
              </EmptyState>
            )}
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}

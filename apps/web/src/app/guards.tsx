import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import type { Permission } from '@mos/shared';
import { useSession } from '../lib/session';
import { EmptyState } from '../components/ui';

export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useSession();
  const location = useLocation();
  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-slate-500" role="status">
        Loading your workspace…
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <>{children}</>;
}

/**
 * UI-level guard. It improves the experience only; the API and the
 * database policies enforce the same rule independently.
 */
export function RequirePermission({ anyOf, children }: { anyOf: readonly Permission[]; children: ReactNode }) {
  const { can } = useSession();
  if (!anyOf.some(can)) {
    return (
      <EmptyState icon={<ShieldAlert size={28} />} title="You don't have access to this page">
        Your role in this workspace doesn't include this module. Ask a manager if you need it.
      </EmptyState>
    );
  }
  return <>{children}</>;
}

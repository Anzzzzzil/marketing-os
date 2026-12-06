import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { can, isRole, type Permission, type Role } from '@mos/shared';
import { DEMO_USERS, MEMBERSHIPS, WORKSPACES, type DateRange, type Workspace } from './demo-data';
import { isDemoMode, supabase } from './supabase';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  initials: string;
}

export interface WorkspaceAccess {
  workspace: Workspace;
  role: Role;
}

interface SessionState {
  user: SessionUser | null;
  access: WorkspaceAccess[];
  activeWorkspaceId: string | null;
  loading: boolean;
}

export interface SessionContextValue {
  user: SessionUser | null;
  loading: boolean;
  demoMode: boolean;
  access: WorkspaceAccess[];
  workspace: Workspace | null;
  role: Role | null;
  dateRange: DateRange;
  setDateRange: (range: DateRange) => void;
  switchWorkspace: (workspaceId: string) => void;
  can: (permission: Permission) => boolean;
  signInDemo: (userId: string) => void;
  signInWithPassword: (email: string, password: string) => Promise<string | null>;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);
const DEMO_KEY = 'mos.demo.user';

function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((p) => p[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

function demoState(userId: string): SessionState {
  const user = DEMO_USERS.find((u) => u.id === userId) ?? null;
  const access = MEMBERSHIPS.filter((m) => m.userId === userId).flatMap((m) => {
    const workspace = WORKSPACES.find((w) => w.id === m.workspaceId);
    return workspace ? [{ workspace, role: m.role }] : [];
  });
  return { user, access, activeWorkspaceId: access[0]?.workspace.id ?? null, loading: false };
}

function readStoredDemoUser(): string | null {
  try {
    return window.sessionStorage.getItem(DEMO_KEY);
  } catch {
    return null;
  }
}

function writeStoredDemoUser(id: string | null): void {
  try {
    if (id) window.sessionStorage.setItem(DEMO_KEY, id);
    else window.sessionStorage.removeItem(DEMO_KEY);
  } catch {
    /* storage unavailable - session simply won't survive a reload */
  }
}

async function loadSupabaseAccess(): Promise<WorkspaceAccess[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('workspace_members')
    .select('role, workspace:workspaces(id, name, timezone)');
  if (error || !data) return [];
  return data.flatMap((row) => {
    const ws = Array.isArray(row.workspace) ? row.workspace[0] : row.workspace;
    if (!ws || !isRole(row.role)) return [];
    return [
      {
        role: row.role,
        workspace: { id: ws.id, name: ws.name, timezone: ws.timezone, initials: initials(ws.name) },
      },
    ];
  });
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>(() => {
    if (isDemoMode) {
      const stored = readStoredDemoUser();
      return stored ? demoState(stored) : { user: null, access: [], activeWorkspaceId: null, loading: false };
    }
    return { user: null, access: [], activeWorkspaceId: null, loading: true };
  });
  const [dateRange, setDateRange] = useState<DateRange>('30d');
  const queryClient = useQueryClient();

  // Real auth: follow the Supabase session.
  useEffect(() => {
    if (!supabase) return;
    const client = supabase;
    let cancelled = false;

    const apply = async (sessionUser: { id: string; email?: string; user_metadata?: Record<string, unknown> } | null) => {
      if (!sessionUser) {
        if (!cancelled) setState({ user: null, access: [], activeWorkspaceId: null, loading: false });
        return;
      }
      const access = await loadSupabaseAccess();
      const name = String(sessionUser.user_metadata?.full_name ?? sessionUser.email ?? 'User');
      if (!cancelled) {
        setState({
          user: { id: sessionUser.id, email: sessionUser.email ?? '', name, initials: initials(name) },
          access,
          activeWorkspaceId: access[0]?.workspace.id ?? null,
          loading: false,
        });
      }
    };

    client.auth.getSession().then(({ data }) => apply(data.session?.user ?? null));
    const { data: sub } = client.auth.onAuthStateChange((_event, session) => {
      void apply(session?.user ?? null);
    });
    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
    };
  }, []);

  const signInDemo = useCallback(
    (userId: string) => {
      queryClient.clear(); // never show one person's cached data to another
      writeStoredDemoUser(userId);
      setState(demoState(userId));
    },
    [queryClient],
  );

  const signInWithPassword = useCallback(async (email: string, password: string) => {
    if (!supabase) return 'Supabase is not configured. Use demo mode.';
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return error.message;
    // Hold the app in "loading" until the auth listener has loaded this user's
    // workspaces, so the sign-in screen doesn't flash back for a moment.
    setState((s) => (s.user ? s : { ...s, loading: true }));
    return null;
  }, []);

  const signOut = useCallback(async () => {
    writeStoredDemoUser(null);
    if (supabase) await supabase.auth.signOut();
    queryClient.clear();
    setState({ user: null, access: [], activeWorkspaceId: null, loading: false });
  }, [queryClient]);

  const switchWorkspace = useCallback((workspaceId: string) => {
    setState((s) =>
      s.access.some((a) => a.workspace.id === workspaceId) ? { ...s, activeWorkspaceId: workspaceId } : s,
    );
  }, []);

  const value = useMemo<SessionContextValue>(() => {
    const active = state.access.find((a) => a.workspace.id === state.activeWorkspaceId) ?? null;
    const role = active?.role ?? null;
    return {
      user: state.user,
      loading: state.loading,
      demoMode: isDemoMode,
      access: state.access,
      workspace: active?.workspace ?? null,
      role,
      dateRange,
      setDateRange,
      switchWorkspace,
      can: (permission) => (role ? can(role, permission) : false),
      signInDemo,
      signInWithPassword,
      signOut,
    };
  }, [state, dateRange, switchWorkspace, signInDemo, signInWithPassword, signOut]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside <SessionProvider>');
  return ctx;
}

import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ROLE_LABELS } from '@mos/shared';
import { useSession } from '../../lib/session';
import { DEMO_USERS, MEMBERSHIPS } from '../../lib/demo-data';
import { Avatar, Badge, Button } from '../../components/ui';

export function LoginPage() {
  const { user, demoMode, signInDemo, signInWithPassword } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={from} replace />;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const message = await signInWithPassword(email, password);
    setBusy(false);
    if (message) setError(message);
    else navigate(from, { replace: true });
  }

  return (
    <div className="flex min-h-full items-center justify-center bg-ink-900 px-4 py-10">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600 text-sm font-bold text-white">
            MO
          </span>
          <div>
            <h1 className="text-lg font-semibold text-slate-900">MARKETING OS</h1>
            <p className="text-sm text-slate-500">Social media command center</p>
          </div>
        </div>

        {demoMode ? (
          <>
            <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <strong>Demo mode.</strong> Supabase isn't configured yet, so sign in as a sample team member to see what
              each role can access. All numbers are sample data.
            </div>
            <ul className="space-y-2" aria-label="Demo users">
              {DEMO_USERS.map((u) => {
                const role = MEMBERSHIPS.find((m) => m.userId === u.id)?.role;
                return (
                  <li key={u.id}>
                    <button
                      type="button"
                      onClick={() => {
                        signInDemo(u.id);
                        navigate(from, { replace: true });
                      }}
                      className="flex w-full items-center gap-3 rounded-lg border border-slate-200 px-3 py-2.5 text-left hover:border-brand-500 hover:bg-brand-50"
                    >
                      <Avatar initials={u.initials} />
                      <span className="flex-1 text-sm font-medium text-slate-800">{u.name}</span>
                      {role && <Badge tone="brand">{ROLE_LABELS[role]}</Badge>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <div>
              <label htmlFor="email" className="mb-1 block text-sm font-medium text-slate-700">Email</label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="password" className="mb-1 block text-sm font-medium text-slate-700">Password</label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            {error && (
              <p role="alert" className="text-sm text-rose-700">
                {error}
              </p>
            )}
            <Button type="submit" className="w-full" disabled={busy || !email || !password}>
              {busy ? 'Signing in…' : 'Sign in'}
            </Button>
            <p className="text-center text-xs text-slate-500">Accounts are created by invitation from a workspace admin.</p>
          </form>
        )}
      </div>
    </div>
  );
}

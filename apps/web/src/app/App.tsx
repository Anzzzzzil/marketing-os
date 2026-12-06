import { BrowserRouter, MemoryRouter, Route, Routes } from 'react-router-dom';
import { NAV_ITEMS, findNavItem } from '@mos/shared';
import { SessionProvider } from '../lib/session';
import { AppShell } from './AppShell';
import { RequireAuth, RequirePermission } from './guards';
import { LoginPage } from '../features/auth/LoginPage';
import { OverviewPage } from '../features/overview/OverviewPage';
import { SettingsPage } from '../features/settings/SettingsPage';
import { ComingSoonPage } from '../features/ComingSoonPage';
import { EmptyState } from '../components/ui';

function AppRoutes() {
  const overview = findNavItem('overview');
  const settings = findNavItem('settings');
  const later = NAV_ITEMS.filter((i) => i.phase > 1);

  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        element={
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        }
      >
        <Route
          index
          element={
            <RequirePermission anyOf={overview.anyOf}>
              <OverviewPage />
            </RequirePermission>
          }
        />
        <Route
          path={settings.path.slice(1)}
          element={
            <RequirePermission anyOf={settings.anyOf}>
              <SettingsPage />
            </RequirePermission>
          }
        />
        {later.map((item) => (
          <Route
            key={item.key}
            path={item.path.slice(1)}
            element={
              <RequirePermission anyOf={item.anyOf}>
                <ComingSoonPage item={item} />
              </RequirePermission>
            }
          />
        ))}
        <Route path="*" element={<EmptyState title="Page not found" />} />
      </Route>
    </Routes>
  );
}

/** `initialPath` is for tests; the real app uses the browser URL. */
export function App({ initialPath }: { initialPath?: string }) {
  const Router = initialPath ? MemoryRouter : BrowserRouter;
  const routerProps = initialPath ? { initialEntries: [initialPath] } : {};
  return (
    <SessionProvider>
      <Router {...routerProps}>
        <AppRoutes />
      </Router>
    </SessionProvider>
  );
}

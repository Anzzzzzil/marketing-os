import { Suspense, lazy, useState } from 'react';
import { BrowserRouter, MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BUILT_THROUGH_PHASE, NAV_ITEMS, findNavItem } from '@mos/shared';
import { SessionProvider } from '../lib/session';
import { AppShell } from './AppShell';
import { RequireAuth, RequirePermission } from './guards';
import { LoginPage } from '../features/auth/LoginPage';
import { OverviewPage } from '../features/overview/OverviewPage';
import { ComingSoonPage } from '../features/ComingSoonPage';
import { EmptyState, Spinner } from '../components/ui';

// Larger modules load on first visit, keeping the first page load small.
const SettingsPage = lazy(() => import('../features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const TasksPage = lazy(() => import('../features/tasks/TasksPage').then((m) => ({ default: m.TasksPage })));
const TaskDetailPage = lazy(() => import('../features/tasks/TaskDetailPage').then((m) => ({ default: m.TaskDetailPage })));
const StudioPage = lazy(() => import('../features/content/StudioPage').then((m) => ({ default: m.StudioPage })));
const ContentDetailPage = lazy(() => import('../features/content/ContentDetailPage').then((m) => ({ default: m.ContentDetailPage })));
const CalendarPage = lazy(() => import('../features/content/CalendarPage').then((m) => ({ default: m.CalendarPage })));
const TargetsPage = lazy(() => import('../features/targets/TargetsPage').then((m) => ({ default: m.TargetsPage })));
const TargetDetailPage = lazy(() => import('../features/targets/TargetDetailPage').then((m) => ({ default: m.TargetDetailPage })));
const AiStudioPage = lazy(() => import('../features/ai/AiStudioPage').then((m) => ({ default: m.AiStudioPage })));
const MediaLibraryPage = lazy(() => import('../features/content/MediaLibraryPage').then((m) => ({ default: m.MediaLibraryPage })));

function AppRoutes() {
  const overview = findNavItem('overview');
  const settings = findNavItem('settings');
  const tasks = findNavItem('tasks');
  const studio = findNavItem('studio');
  const calendar = findNavItem('calendar');
  const media = findNavItem('media');
  const targets = findNavItem('targets');
  const ai = findNavItem('ai');
  // Modules built so far get real pages; the rest show their roadmap phase.
  const later = NAV_ITEMS.filter((i) => i.phase > BUILT_THROUGH_PHASE);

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
        <Route
          path="tasks"
          element={
            <RequirePermission anyOf={tasks.anyOf}>
              <TasksPage />
            </RequirePermission>
          }
        />
        <Route
          path="tasks/:taskId"
          element={
            <RequirePermission anyOf={tasks.anyOf}>
              <TaskDetailPage />
            </RequirePermission>
          }
        />
        <Route
          path="studio"
          element={
            <RequirePermission anyOf={studio.anyOf}>
              <StudioPage />
            </RequirePermission>
          }
        />
        <Route
          path="studio/:contentId"
          element={
            <RequirePermission anyOf={['content:view']}>
              <ContentDetailPage />
            </RequirePermission>
          }
        />
        <Route
          path="calendar"
          element={
            <RequirePermission anyOf={calendar.anyOf}>
              <CalendarPage />
            </RequirePermission>
          }
        />
        <Route
          path="media"
          element={
            <RequirePermission anyOf={media.anyOf}>
              <MediaLibraryPage />
            </RequirePermission>
          }
        />
        <Route
          path="ai"
          element={
            <RequirePermission anyOf={ai.anyOf}>
              <AiStudioPage />
            </RequirePermission>
          }
        />
        <Route
          path="targets"
          element={
            <RequirePermission anyOf={targets.anyOf}>
              <TargetsPage />
            </RequirePermission>
          }
        />
        <Route
          path="targets/:targetId"
          element={
            <RequirePermission anyOf={['targets:view']}>
              <TargetDetailPage />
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
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 15_000, refetchOnWindowFocus: true, retry: initialPath ? false : 1 },
        },
      }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <Router {...routerProps}>
          <Suspense fallback={<Spinner label="Loading…" />}>
            <AppRoutes />
          </Suspense>
        </Router>
      </SessionProvider>
    </QueryClientProvider>
  );
}

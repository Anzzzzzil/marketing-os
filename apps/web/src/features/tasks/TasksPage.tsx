import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Columns3, List, Plus, Search, Users } from 'lucide-react';
import {
  TASK_PLATFORMS,
  TASK_PLATFORM_LABELS,
  TASK_PRIORITIES,
  TASK_PRIORITY_LABELS,
  TASK_STATUSES,
  TASK_STATUS_LABELS,
  isOverdue,
  type TaskListQuery,
} from '@mos/shared';
import { useSession } from '../../lib/session';
import { useCreateTask, useMembers, useTasks } from '../../lib/queries';
import { errorMessage } from '../../lib/api';
import { Button, EmptyState, ErrorState, PageHeader, Spinner, compactSelectClass, searchInputClass } from '../../components/ui';
import { cn } from '../../lib/cn';
import { memberMap } from './task-ui';
import { TaskBoard, TaskList } from './TaskViews';
import { TaskFormDialog } from './TaskFormDialog';
import { WorkloadView } from './WorkloadView';

type View = 'board' | 'list' | 'workload';

const selectClass = compactSelectClass;

export function TasksPage() {
  const { can, user } = useSession();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const [now] = useState(() => Date.now());

  const managerView = can('tasks:view_all');
  const requested = params.get('view') as View | null;
  const view: View = requested === 'list' || (requested === 'workload' && managerView) ? requested : 'board';

  const filters: TaskListQuery = {
    q: params.get('q') ?? undefined,
    status: (params.get('status') as TaskListQuery['status']) ?? undefined,
    priority: (params.get('priority') as TaskListQuery['priority']) ?? undefined,
    platform: (params.get('platform') as TaskListQuery['platform']) ?? undefined,
    assigneeId: params.get('assignee') ?? undefined,
    mine: params.get('mine') === 'true' ? 'true' : undefined,
  };

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  // Wait for a pause in typing before searching.
  const [search, setSearch] = useState(filters.q ?? '');
  useEffect(() => {
    const id = window.setTimeout(() => {
      const value = search.trim() || null;
      if (value !== (params.get('q') ?? null)) setParam('q', value);
    }, 300);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to typing
  }, [search]);

  const members = useMembers();
  const tasks = useTasks(filters, { enabled: view !== 'workload' });
  const createTask = useCreateTask();
  const byId = useMemo(() => memberMap(members.data), [members.data]);

  const visible = tasks.data ?? [];
  const overdueCount = visible.filter((t) => isOverdue(t, now)).length;
  const hasFilters = Object.values(filters).some(Boolean);

  const tabs: Array<{ key: View; label: string; icon: typeof List }> = [
    { key: 'board', label: 'Board', icon: Columns3 },
    { key: 'list', label: 'List', icon: List },
    ...(managerView ? [{ key: 'workload' as const, label: 'Workload', icon: Users }] : []),
  ];

  return (
    <div className="mx-auto max-w-[96rem]">
      <PageHeader
        title="Tasks & Team"
        description={
          managerView ? 'Assign work, review submissions and keep an eye on workload.' : 'Your tasks and the work you review or help with.'
        }
        actions={
          can('tasks:create') && (
            <Button onClick={() => setCreating(true)}>
              <Plus size={16} aria-hidden /> New task
            </Button>
          )
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label="Task views" className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={view === t.key}
              onClick={() => setParam('view', t.key === 'board' ? null : t.key)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium',
                view === t.key ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-100',
              )}
            >
              <t.icon size={15} aria-hidden />
              {t.label}
            </button>
          ))}
        </div>
        {view !== 'workload' && tasks.data && (
          <p className="text-sm text-slate-500" aria-live="polite">
            {visible.length} {visible.length === 1 ? 'task' : 'tasks'}
            {overdueCount > 0 && <span className="text-rose-600"> · {overdueCount} overdue</span>}
          </p>
        )}
      </div>

      {view !== 'workload' && (
        <div className="mb-4 grid gap-2 sm:flex sm:flex-wrap sm:items-center">
          <label className="relative sm:w-64">
            <span className="sr-only">Search tasks</span>
            <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400" aria-hidden />
            <input
              type="search"
              className={searchInputClass}
              placeholder="Search tasks"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            {view === 'list' && (
              <select aria-label="Status" className={selectClass} value={filters.status ?? ''} onChange={(e) => setParam('status', e.target.value || null)}>
                <option value="">All statuses</option>
                {TASK_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {TASK_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            )}
            {managerView && (
              <select aria-label="Assignee" className={selectClass} value={filters.assigneeId ?? ''} onChange={(e) => setParam('assignee', e.target.value || null)}>
                <option value="">Everyone</option>
                {(members.data ?? [])
                  .filter((m) => m.role !== 'viewer')
                  .map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.userId === user?.id ? `${m.name} (me)` : m.name}
                    </option>
                  ))}
              </select>
            )}
            <select aria-label="Priority" className={selectClass} value={filters.priority ?? ''} onChange={(e) => setParam('priority', e.target.value || null)}>
              <option value="">Any priority</option>
              {TASK_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {TASK_PRIORITY_LABELS[p]}
                </option>
              ))}
            </select>
            <select aria-label="Platform" className={selectClass} value={filters.platform ?? ''} onChange={(e) => setParam('platform', e.target.value || null)}>
              <option value="">All platforms</option>
              {TASK_PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {TASK_PLATFORM_LABELS[p]}
                </option>
              ))}
            </select>
            {!managerView && (
              <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700">
                <input type="checkbox" checked={filters.mine === 'true'} onChange={(e) => setParam('mine', e.target.checked ? 'true' : null)} />
                Assigned to me only
              </label>
            )}
          </div>
          {hasFilters && (
            <Button variant="ghost" className="justify-self-start py-1.5" onClick={() => {
                setSearch('');
                setParams(view === 'board' ? {} : { view }, { replace: true });
              }}>
              Clear filters
            </Button>
          )}
        </div>
      )}

      {view === 'workload' ? (
        <WorkloadView members={byId} />
      ) : tasks.isLoading ? (
        <Spinner label="Loading tasks…" />
      ) : tasks.error ? (
        <ErrorState message={errorMessage(tasks.error)} onRetry={() => void tasks.refetch()} />
      ) : visible.length === 0 && !hasFilters ? (
        <EmptyState title={managerView ? 'No tasks yet' : 'Nothing assigned to you yet'}>
          {can('tasks:create') ? 'Create the first task to get the team moving.' : 'Tasks you are assigned, review or help with will show up here.'}
        </EmptyState>
      ) : view === 'board' ? (
        <TaskBoard tasks={visible} members={byId} now={now} />
      ) : (
        <TaskList tasks={visible} members={byId} now={now} />
      )}

      {creating && (
        <TaskFormDialog members={members.data ?? []} onClose={() => setCreating(false)} onSubmit={(input) => createTask.mutateAsync(input)} />
      )}
    </div>
  );
}

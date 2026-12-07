import { ROLE_LABELS, ROLE_PERMISSIONS, ROLES } from '@mos/shared';
import { useSession } from '../../lib/session';
import { useMembers } from '../../lib/queries';
import { errorMessage } from '../../lib/api';
import { Avatar, Badge, Card, ErrorState, PageHeader, Spinner } from '../../components/ui';
import { BrandProfileCard } from './BrandProfileCard';
import { AiSettingsCard } from './AiSettingsCard';

export function SettingsPage() {
  const { workspace, demoMode, can } = useSession();
  const membersQuery = useMembers();
  if (!workspace) return null;
  const members = membersQuery.data ?? [];

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader title="Settings" description="Workspace details, brand profile, Claude assistant, members and roles." />

      <Card title="Workspace">
        <dl className="grid gap-4 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-slate-500">Name</dt>
            <dd className="font-medium text-slate-900">{workspace.name}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Timezone</dt>
            <dd className="font-medium text-slate-900">{workspace.timezone}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Data mode</dt>
            <dd>{demoMode ? <Badge tone="warning">Demo data</Badge> : <Badge tone="success">Supabase</Badge>}</dd>
          </div>
        </dl>
      </Card>

      <BrandProfileCard />

      {(can('ai:use') || can('ai:manage')) && <AiSettingsCard />}

      <Card
        title="Members"
        action={
          can('members:manage') ? (
            <span className="text-xs text-slate-500">Invitations arrive with Supabase setup</span>
          ) : undefined
        }
      >
        {membersQuery.isLoading ? (
          <Spinner label="Loading members…" />
        ) : membersQuery.error ? (
          <ErrorState message={errorMessage(membersQuery.error)} onRetry={() => void membersQuery.refetch()} />
        ) : (
          <ul className="divide-y divide-slate-100">
            {members.map((m) => (
              <li key={m.userId} className="flex flex-wrap items-center gap-3 py-2.5">
                <Avatar initials={m.initials} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-slate-800">{m.name}</p>
                  <p className="truncate text-xs text-slate-500">{m.email}</p>
                </div>
                <Badge tone="brand">{ROLE_LABELS[m.role]}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="What each role can do">
        <div className="relative overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-xs text-slate-500">
                <th scope="col" className="py-2 pr-4 font-medium">Role</th>
                <th scope="col" className="py-2 font-medium">Permissions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ROLES.map((role) => (
                <tr key={role}>
                  <th scope="row" className="py-2.5 pr-4 align-top font-medium whitespace-nowrap text-slate-800">
                    {ROLE_LABELS[role]}
                  </th>
                  <td className="py-2.5">
                    <div className="flex flex-wrap gap-1">
                      {ROLE_PERMISSIONS[role].map((p) => (
                        <code key={p} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">
                          {p}
                        </code>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

-- MARKETING OS - Phase 1 foundation schema
-- Workspaces, members/roles, brand profiles, tasks, task activity, audit log.
-- Security model: every tenant table carries workspace_id and has row-level
-- security. Policies call helper functions so role rules live in one place.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.app_role as enum (
  'super_admin', 'marketing_manager', 'content_creator', 'graphic_designer',
  'video_editor', 'social_media_executive', 'viewer'
);

create type public.task_status as enum (
  'assigned', 'in_progress', 'submitted', 'needs_revision', 'approved', 'completed', 'blocked'
);

create type public.task_priority as enum ('low', 'medium', 'high', 'urgent');

-- ---------------------------------------------------------------------------
-- Shared trigger: keep updated_at current
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Profiles (one per auth user)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '',
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

-- Create a profile automatically when someone signs up.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', ''));
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Workspaces and membership
-- ---------------------------------------------------------------------------
create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  timezone text not null default 'Asia/Kolkata',
  settings jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger workspaces_updated_at before update on public.workspaces
  for each row execute function public.set_updated_at();

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.app_role not null default 'viewer',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create index workspace_members_user_idx on public.workspace_members (user_id);

create trigger workspace_members_updated_at before update on public.workspace_members
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Permission helpers (security definer so policies don't recurse on RLS)
-- ---------------------------------------------------------------------------
create or replace function public.member_role(ws uuid)
returns public.app_role language sql stable security definer set search_path = public as $$
  select role from public.workspace_members
  where workspace_id = ws and user_id = auth.uid();
$$;

create or replace function public.is_member(ws uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.workspace_members where workspace_id = ws and user_id = auth.uid()
  );
$$;

create or replace function public.has_role(ws uuid, roles public.app_role[])
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.member_role(ws) = any (roles), false);
$$;

-- Shorthand for "manager or above".
create or replace function public.is_manager(ws uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role(ws, array['super_admin', 'marketing_manager']::public.app_role[]);
$$;

-- Create a workspace and make the caller its Super Admin in one step.
create or replace function public.create_workspace(p_name text, p_timezone text default 'Asia/Kolkata')
returns uuid language plpgsql security definer set search_path = public as $$
declare
  new_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  insert into public.workspaces (name, timezone, created_by)
  values (p_name, p_timezone, auth.uid())
  returning id into new_id;
  insert into public.workspace_members (workspace_id, user_id, role)
  values (new_id, auth.uid(), 'super_admin');
  return new_id;
end $$;

-- ---------------------------------------------------------------------------
-- Brand profiles (context for Claude and the team)
-- ---------------------------------------------------------------------------
create table public.brand_profiles (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null,
  voice text not null default '',
  languages text[] not null default array['en'],
  target_audience text not null default '',
  approved_facts jsonb not null default '[]'::jsonb,
  prohibited_claims jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index brand_profiles_workspace_idx on public.brand_profiles (workspace_id);

create trigger brand_profiles_updated_at before update on public.brand_profiles
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Tasks and activity
-- ---------------------------------------------------------------------------
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  content_id uuid, -- linked to content_items in Phase 3
  title text not null check (char_length(title) between 1 and 200),
  brief text not null default '',
  acceptance_criteria text not null default '',
  platform text not null default 'internal'
    check (platform in ('instagram', 'facebook', 'youtube', 'cross_platform', 'internal')),
  assignee_id uuid references auth.users (id) on delete set null,
  reviewer_id uuid references auth.users (id) on delete set null,
  collaborator_ids uuid[] not null default '{}',
  status public.task_status not null default 'assigned',
  priority public.task_priority not null default 'medium',
  progress smallint check (progress between 0 and 100),
  start_at timestamptz,
  due_at timestamptz,
  planned_effort_hours numeric(6, 2),
  revision_count integer not null default 0,
  completed_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index tasks_workspace_status_idx on public.tasks (workspace_id, status);
create index tasks_workspace_due_idx on public.tasks (workspace_id, due_at);
create index tasks_assignee_idx on public.tasks (assignee_id);

create trigger tasks_updated_at before update on public.tasks
  for each row execute function public.set_updated_at();

create table public.task_activity (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  task_id uuid not null references public.tasks (id) on delete cascade,
  actor_id uuid references auth.users (id) on delete set null,
  event text not null check (event in ('created', 'status_changed', 'comment', 'assigned', 'file_added')),
  comment text,
  from_status public.task_status,
  to_status public.task_status,
  created_at timestamptz not null default now()
);

create index task_activity_task_idx on public.task_activity (task_id, created_at);

-- ---------------------------------------------------------------------------
-- Audit log (append-only)
-- ---------------------------------------------------------------------------
create table public.audit_logs (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  actor_id uuid references auth.users (id) on delete set null,
  action text not null,
  entity text not null,
  entity_id text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_logs_workspace_idx on public.audit_logs (workspace_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Task workflow enforcement in the database itself.
-- Mirrors packages/shared/src/tasks.ts. Runs for every client, including
-- direct API calls that bypass our server.
-- ---------------------------------------------------------------------------
create or replace function public.enforce_task_update()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  manager boolean := public.is_manager(old.workspace_id);
  actor uuid := auth.uid();
  allowed boolean;
begin
  -- Only managers may reassign, change reviewer or move a task between workspaces.
  if not manager and (
    new.workspace_id is distinct from old.workspace_id
    or new.assignee_id is distinct from old.assignee_id
    or new.reviewer_id is distinct from old.reviewer_id
    or new.created_by is distinct from old.created_by
  ) then
    raise exception 'Only a manager can reassign this task' using errcode = '42501';
  end if;

  if new.status is distinct from old.status then
    allowed := (old.status, new.status) in (
      ('assigned', 'in_progress'), ('assigned', 'blocked'),
      ('in_progress', 'submitted'), ('in_progress', 'blocked'),
      ('submitted', 'approved'), ('submitted', 'needs_revision'),
      ('needs_revision', 'in_progress'), ('needs_revision', 'blocked'),
      ('approved', 'completed'),
      ('blocked', 'in_progress')
    );
    if not allowed then
      raise exception 'Invalid status change from % to %', old.status, new.status using errcode = '22023';
    end if;

    -- Review decisions belong to the reviewer or a manager.
    if (old.status = 'submitted' or (old.status = 'approved' and new.status = 'completed'))
       and not (manager or actor = old.reviewer_id) then
      raise exception 'Only the reviewer or a manager can make review decisions' using errcode = '42501';
    end if;

    if new.status = 'needs_revision' then
      new.revision_count := old.revision_count + 1;
    end if;
    if new.status = 'completed' then
      new.completed_at := now();
    end if;

    insert into public.task_activity (workspace_id, task_id, actor_id, event, from_status, to_status)
    values (old.workspace_id, old.id, actor, 'status_changed', old.status, new.status);

    insert into public.audit_logs (workspace_id, actor_id, action, entity, entity_id, detail)
    values (old.workspace_id, actor, 'task.status_changed', 'task', old.id::text,
            jsonb_build_object('from', old.status, 'to', new.status));
  end if;

  return new;
end $$;

create trigger tasks_enforce_update before update on public.tasks
  for each row execute function public.enforce_task_update();

-- Audit role changes.
create or replace function public.audit_member_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_logs (workspace_id, actor_id, action, entity, entity_id, detail)
  values (
    coalesce(new.workspace_id, old.workspace_id),
    auth.uid(),
    'member.' || lower(tg_op),
    'workspace_member',
    coalesce(new.user_id, old.user_id)::text,
    jsonb_build_object('old_role', old.role, 'new_role', new.role)
  );
  return coalesce(new, old);
end $$;

create trigger workspace_members_audit after insert or update or delete on public.workspace_members
  for each row execute function public.audit_member_change();

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.brand_profiles enable row level security;
alter table public.tasks enable row level security;
alter table public.task_activity enable row level security;
alter table public.audit_logs enable row level security;

-- Profiles: you, and people who share a workspace with you.
create policy profiles_select on public.profiles for select using (
  id = auth.uid() or exists (
    select 1 from public.workspace_members me
    join public.workspace_members them on them.workspace_id = me.workspace_id
    where me.user_id = auth.uid() and them.user_id = profiles.id
  )
);
create policy profiles_update_self on public.profiles for update
  using (id = auth.uid()) with check (id = auth.uid());

-- Workspaces: members read; super admins edit. Creation goes through create_workspace().
create policy workspaces_select on public.workspaces for select using (public.is_member(id));
create policy workspaces_update on public.workspaces for update
  using (public.has_role(id, array['super_admin']::public.app_role[]))
  with check (public.has_role(id, array['super_admin']::public.app_role[]));
create policy workspaces_delete on public.workspaces for delete
  using (public.has_role(id, array['super_admin']::public.app_role[]));

-- Members: everyone in the workspace can see the roster; managers manage it,
-- but only a super admin can grant or change the super_admin role.
create policy members_select on public.workspace_members for select using (public.is_member(workspace_id));
create policy members_insert on public.workspace_members for insert with check (
  public.is_manager(workspace_id)
  and (role <> 'super_admin' or public.has_role(workspace_id, array['super_admin']::public.app_role[]))
);
create policy members_update on public.workspace_members for update
  using (public.is_manager(workspace_id))
  with check (
    public.is_manager(workspace_id)
    and (role <> 'super_admin' or public.has_role(workspace_id, array['super_admin']::public.app_role[]))
  );
create policy members_delete on public.workspace_members for delete using (
  public.is_manager(workspace_id)
  and (role <> 'super_admin' or public.has_role(workspace_id, array['super_admin']::public.app_role[]))
);

-- Brand profiles: members read; managers write.
create policy brand_select on public.brand_profiles for select using (public.is_member(workspace_id));
create policy brand_write on public.brand_profiles for all
  using (public.is_manager(workspace_id)) with check (public.is_manager(workspace_id));

-- Tasks: managers see all; members see tasks they own, review or collaborate on.
create policy tasks_select on public.tasks for select using (
  public.is_manager(workspace_id)
  or (public.is_member(workspace_id) and (
    assignee_id = auth.uid() or reviewer_id = auth.uid() or auth.uid() = any (collaborator_ids)
  ))
);
create policy tasks_insert on public.tasks for insert with check (public.is_manager(workspace_id));
create policy tasks_update on public.tasks for update
  using (
    public.is_manager(workspace_id)
    or (public.is_member(workspace_id) and (assignee_id = auth.uid() or reviewer_id = auth.uid()))
  )
  with check (public.is_member(workspace_id));
create policy tasks_delete on public.tasks for delete using (public.is_manager(workspace_id));

-- Task activity: visible with the task; members may add comments only as themselves.
create policy task_activity_select on public.task_activity for select using (
  exists (select 1 from public.tasks t where t.id = task_activity.task_id)
);
create policy task_activity_comment on public.task_activity for insert with check (
  event = 'comment'
  and actor_id = auth.uid()
  and exists (select 1 from public.tasks t where t.id = task_activity.task_id)
);

-- Audit log: managers read; nobody writes directly (triggers write it).
create policy audit_select on public.audit_logs for select using (public.is_manager(workspace_id));

-- MARKETING OS - Phase 4: targets and reporting
-- Company, platform and employee targets; manually entered metric values;
-- a protected function that supplies the facts calculated metrics are
-- counted from. Rules mirror packages/shared/src/target-model.ts and
-- packages/shared/src/metric-catalog.ts and are enforced here for every client.

-- ---------------------------------------------------------------------------
-- Tasks: what a task produces (for "designs completed" and similar targets)
-- ---------------------------------------------------------------------------
alter table public.tasks add column if not exists deliverable text
  check (deliverable in ('design', 'script', 'video_edit', 'caption', 'other'));

create or replace function public.protect_task_deliverable()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.deliverable is distinct from old.deliverable and not public.is_manager(old.workspace_id) then
    raise exception 'Only a manager can change task details' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger tasks_protect_deliverable before update on public.tasks
  for each row execute function public.protect_task_deliverable();

-- ---------------------------------------------------------------------------
-- Metric catalogue keys (must match packages/shared/src/metric-catalog.ts;
-- npm run test:db compares them)
-- ---------------------------------------------------------------------------
create or replace function public.metric_keys()
returns text[] language sql immutable as $$
  select array[
    'content_published', 'posts_published', 'reels_published', 'stories_published',
    'youtube_shorts_published', 'youtube_videos_published', 'tasks_completed', 'designs_completed',
    'scripts_completed', 'videos_edited', 'on_time_completion_rate', 'replies_sent',
    'followers_gained', 'followers_total', 'reach', 'impressions', 'video_views',
    'likes', 'comments', 'shares', 'saves', 'engagement_rate',
    'leads', 'enquiries', 'website_clicks', 'conversions',
    'unanswered_backlog', 'first_response_time', 'resolution_time'
  ]::text[];
$$;

-- Metrics that are entered by hand (the rest are calculated from stored data).
create or replace function public.manual_metric_keys()
returns text[] language sql immutable as $$
  select array[
    'replies_sent', 'followers_gained', 'followers_total', 'reach', 'impressions', 'video_views',
    'likes', 'comments', 'shares', 'saves', 'engagement_rate',
    'leads', 'enquiries', 'website_clicks', 'conversions',
    'unanswered_backlog', 'first_response_time', 'resolution_time'
  ]::text[];
$$;

create or replace function public.can_record_metrics(ws uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role(ws, array['super_admin', 'marketing_manager', 'social_media_executive']::public.app_role[]);
$$;

-- Personal (employee) targets and values are visible to the person and managers only.
create or replace function public.can_see_scoped(ws uuid, p_scope text, p_employee uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_member(ws) and (p_scope <> 'employee' or p_employee = auth.uid() or public.is_manager(ws));
$$;

-- ---------------------------------------------------------------------------
-- Targets
-- ---------------------------------------------------------------------------
create table public.targets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  scope text not null check (scope in ('company', 'platform', 'employee')),
  platform text check (platform in ('instagram', 'facebook', 'youtube')),
  employee_id uuid references auth.users (id) on delete cascade,
  metric_key text not null check (metric_key = any (public.metric_keys())),
  display_name text not null check (char_length(display_name) between 1 and 120),
  unit text not null check (char_length(unit) between 1 and 24),
  source text not null check (source in ('calculated', 'manual', 'platform_api')),
  calculation text not null default '' check (char_length(calculation) <= 1000),
  period_type text not null check (period_type in ('week', 'month', 'quarter', 'custom')),
  start_date date not null,
  end_date date not null,
  baseline numeric(16, 2) check (baseline >= 0),
  target_value numeric(16, 2) not null check (target_value > 0),
  owner_id uuid references auth.users (id) on delete set null,
  notes text not null default '' check (char_length(notes) <= 2000),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint targets_period check (end_date >= start_date and end_date - start_date <= 366),
  constraint targets_scope check (
    (scope = 'company' and platform is null and employee_id is null)
    or (scope = 'platform' and platform is not null and employee_id is null)
    or (scope = 'employee' and platform is null and employee_id is not null)
  ),
  constraint targets_source check (
    (source = 'manual') = (metric_key = any (public.manual_metric_keys())) or source = 'platform_api'
  )
);

create index targets_workspace_period_idx on public.targets (workspace_id, start_date, end_date);
create index targets_employee_idx on public.targets (employee_id);

create trigger targets_updated_at before update on public.targets
  for each row execute function public.set_updated_at();

create or replace function public.check_target()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
  else
    -- What is measured, and for whom, is fixed: make a new target instead.
    if new.workspace_id is distinct from old.workspace_id
       or new.scope is distinct from old.scope
       or new.platform is distinct from old.platform
       or new.employee_id is distinct from old.employee_id
       or new.metric_key is distinct from old.metric_key
       or new.source is distinct from old.source
       or new.created_by is distinct from old.created_by then
      raise exception 'The metric and scope of a target cannot change' using errcode = '42501';
    end if;
  end if;
  if new.employee_id is not null and not exists (
    select 1 from public.workspace_members m
    where m.workspace_id = new.workspace_id and m.user_id = new.employee_id and m.role <> 'viewer'
  ) then
    raise exception 'Employee targets need a team member of this workspace' using errcode = '23514';
  end if;
  if new.owner_id is not null and not exists (
    select 1 from public.workspace_members m
    where m.workspace_id = new.workspace_id and m.user_id = new.owner_id and m.role <> 'viewer'
  ) then
    raise exception 'The owner must be a team member of this workspace' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger targets_check before insert or update on public.targets
  for each row execute function public.check_target();

-- ---------------------------------------------------------------------------
-- Manually entered metric values
-- ---------------------------------------------------------------------------
create table public.metric_entries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  metric_key text not null check (metric_key = any (public.manual_metric_keys())),
  scope text not null check (scope in ('company', 'platform', 'employee')),
  platform text check (platform in ('instagram', 'facebook', 'youtube')),
  employee_id uuid references auth.users (id) on delete cascade,
  period_start date not null,
  period_end date not null,
  value numeric(16, 2) not null check (value >= 0),
  note text not null default '' check (char_length(note) <= 500),
  source text not null default 'manual' check (source = 'manual'),
  recorded_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  constraint metric_entries_period check (period_end >= period_start and period_end - period_start <= 366),
  constraint metric_entries_scope check (
    (scope = 'company' and platform is null and employee_id is null)
    or (scope = 'platform' and platform is not null and employee_id is null)
    or (scope = 'employee' and platform is null and employee_id is not null)
  )
);

create index metric_entries_lookup_idx on public.metric_entries (workspace_id, metric_key, period_end);

create or replace function public.check_metric_entry()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.recorded_by := auth.uid();
  new.source := 'manual';
  if new.employee_id is not null and not exists (
    select 1 from public.workspace_members m
    where m.workspace_id = new.workspace_id and m.user_id = new.employee_id and m.role <> 'viewer'
  ) then
    raise exception 'Employee values need a team member of this workspace' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger metric_entries_check before insert on public.metric_entries
  for each row execute function public.check_metric_entry();

-- ---------------------------------------------------------------------------
-- Audit log
-- ---------------------------------------------------------------------------
create or replace function public.audit_target_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'targets' then
    if tg_op = 'DELETE' then
      insert into public.audit_logs (workspace_id, actor_id, action, entity, entity_id, detail)
      values (old.workspace_id, auth.uid(), 'target.deleted', 'target', old.id::text,
              jsonb_build_object('metric', old.metric_key, 'scope', old.scope, 'target_value', old.target_value));
      return old;
    end if;
    insert into public.audit_logs (workspace_id, actor_id, action, entity, entity_id, detail)
    values (new.workspace_id, auth.uid(), 'target.' || case when tg_op = 'INSERT' then 'created' else 'updated' end,
            'target', new.id::text,
            jsonb_build_object('metric', new.metric_key, 'scope', new.scope, 'target_value', new.target_value,
                               'old_target_value', case when tg_op = 'UPDATE' then old.target_value end));
    return new;
  end if;
  if tg_op = 'DELETE' then
    insert into public.audit_logs (workspace_id, actor_id, action, entity, entity_id, detail)
    values (old.workspace_id, auth.uid(), 'metric_entry.deleted', 'metric_entry', old.id::text,
            jsonb_build_object('metric', old.metric_key, 'scope', old.scope, 'value', old.value));
    return old;
  end if;
  insert into public.audit_logs (workspace_id, actor_id, action, entity, entity_id, detail)
  values (new.workspace_id, auth.uid(), 'metric_entry.recorded', 'metric_entry', new.id::text,
          jsonb_build_object('metric', new.metric_key, 'scope', new.scope, 'value', new.value));
  return new;
end $$;

create trigger targets_audit after insert or update or delete on public.targets
  for each row execute function public.audit_target_change();
create trigger metric_entries_audit after insert or delete on public.metric_entries
  for each row execute function public.audit_target_change();

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
alter table public.targets enable row level security;
alter table public.metric_entries enable row level security;

create policy targets_select on public.targets for select
  using (public.can_see_scoped(workspace_id, scope, employee_id));
create policy targets_insert on public.targets for insert with check (public.is_manager(workspace_id));
create policy targets_update on public.targets for update
  using (public.is_manager(workspace_id)) with check (public.is_manager(workspace_id));
create policy targets_delete on public.targets for delete using (public.is_manager(workspace_id));

create policy metric_entries_select on public.metric_entries for select
  using (public.can_see_scoped(workspace_id, scope, employee_id));
create policy metric_entries_insert on public.metric_entries for insert with check (
  public.is_worker(workspace_id) and (
    public.is_manager(workspace_id)
    or (scope <> 'employee' and public.can_record_metrics(workspace_id))
    or (scope = 'employee' and employee_id = auth.uid())
  )
);
-- No update policy: values are corrected by deleting and re-recording, so history stays honest.
create policy metric_entries_delete on public.metric_entries for delete
  using (public.is_manager(workspace_id) or (recorded_by = auth.uid() and public.is_worker(workspace_id)));

-- ---------------------------------------------------------------------------
-- Facts for calculated metrics. Returns only what the counts need; task
-- identities are hidden from people who may not see those tasks.
-- ---------------------------------------------------------------------------
create or replace function public.metric_facts(p_workspace uuid, p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  sees_all boolean := public.is_manager(p_workspace);
  me uuid := auth.uid();
begin
  if not public.is_member(p_workspace) then
    raise exception 'Not a member of this workspace' using errcode = '42501';
  end if;
  if p_to <= p_from or p_to - p_from > interval '800 days' then
    raise exception 'Invalid date window' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'published', coalesce((
      select jsonb_agg(jsonb_build_object(
        'contentId', c.id, 'platform', v.platform, 'format', v.format, 'ownerId', c.owner_id, 'at', c.publish_at))
      from public.content_items c
      join public.content_variants v on v.content_id = c.id
      where c.workspace_id = p_workspace and c.status = 'published'
        and c.publish_at >= p_from and c.publish_at < p_to
    ), '[]'::jsonb),
    'completedTasks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'taskId', case when sees_all or t.assignee_id = me then t.id end,
        'assigneeId', case when sees_all or t.assignee_id = me then t.assignee_id end,
        'platform', t.platform, 'deliverable', t.deliverable,
        'completedAt', t.completed_at, 'dueAt', t.due_at, 'submittedAt', t.submitted_at))
      from public.tasks t
      where t.workspace_id = p_workspace and t.status = 'completed'
        and t.completed_at >= p_from and t.completed_at < p_to
    ), '[]'::jsonb)
  );
end $$;

-- ---------------------------------------------------------------------------
-- Team summary for reports. Managers get one row per person; everyone else
-- gets a single team-wide row (user_id null), so nobody can rank colleagues.
-- ---------------------------------------------------------------------------
create or replace function public.team_report(p_workspace uuid, p_from timestamptz, p_to timestamptz)
returns table (
  user_id uuid, completed bigint, with_due bigint, on_time bigint, revisions bigint, open bigint, overdue bigint
) language plpgsql stable security definer set search_path = public as $$
declare
  sees_all boolean := public.is_manager(p_workspace);
begin
  if not public.has_role(p_workspace, array['super_admin', 'marketing_manager', 'viewer']::public.app_role[]) then
    raise exception 'Reports are not available for your role' using errcode = '42501';
  end if;
  if p_to <= p_from or p_to - p_from > interval '800 days' then
    raise exception 'Invalid date window' using errcode = '22023';
  end if;
  return query
  with events as (
    select case when sees_all then t.assignee_id end as who,
      (t.status = 'completed' and t.completed_at >= p_from and t.completed_at < p_to)::int as completed,
      (t.status = 'completed' and t.completed_at >= p_from and t.completed_at < p_to
        and t.due_at is not null and t.submitted_at is not null)::int as with_due,
      (t.status = 'completed' and t.completed_at >= p_from and t.completed_at < p_to
        and t.due_at is not null and t.submitted_at is not null and t.submitted_at <= t.due_at)::int as on_time,
      0 as revisions,
      (t.status <> 'completed')::int as open,
      (t.status in ('assigned', 'in_progress', 'needs_revision', 'blocked') and t.due_at < now())::int as overdue
    from public.tasks t where t.workspace_id = p_workspace
    union all
    select case when sees_all then t.assignee_id end, 0, 0, 0, 1, 0, 0
    from public.task_activity a join public.tasks t on t.id = a.task_id
    where a.workspace_id = p_workspace and a.event = 'status_changed' and a.to_status = 'needs_revision'
      and a.created_at >= p_from and a.created_at < p_to
  )
  select e.who, sum(e.completed)::bigint, sum(e.with_due)::bigint, sum(e.on_time)::bigint,
         sum(e.revisions)::bigint, sum(e.open)::bigint, sum(e.overdue)::bigint
  from events e group by e.who;
end $$;

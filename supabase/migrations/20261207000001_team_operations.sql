-- MARKETING OS - Phase 2: team operations
-- Task attachments (proof of work), in-app notifications, richer activity
-- history, first-submission tracking for fair on-time measurement, and
-- private file storage for task files.

-- ---------------------------------------------------------------------------
-- Profiles: keep an email copy so teammates can be listed (auth.users is not
-- readable by clients).
-- ---------------------------------------------------------------------------
alter table public.profiles add column if not exists email text not null default '';

update public.profiles p set email = coalesce(u.email, '')
from auth.users u where u.id = p.id and p.email = '';

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, email)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', ''), coalesce(new.email, ''));
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Tasks and activity: new columns
-- ---------------------------------------------------------------------------
alter table public.tasks add column if not exists submitted_at timestamptz;

alter table public.task_activity add column if not exists detail jsonb not null default '{}'::jsonb;
alter table public.task_activity drop constraint if exists task_activity_event_check;
alter table public.task_activity add constraint task_activity_event_check
  check (event in ('created', 'status_changed', 'comment', 'assigned', 'file_added', 'updated'));

-- ---------------------------------------------------------------------------
-- Access helper: can the caller see this task? (mirrors tasks_select policy)
-- ---------------------------------------------------------------------------
create or replace function public.can_access_task(p_task uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.tasks t
    where t.id = p_task
      and (
        public.is_manager(t.workspace_id)
        or (public.is_member(t.workspace_id) and (
          t.assignee_id = auth.uid() or t.reviewer_id = auth.uid() or auth.uid() = any (t.collaborator_ids)
        ))
      )
  );
$$;

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('task_assigned', 'task_submitted', 'revision_requested', 'task_approved', 'task_comment')),
  task_id uuid references public.tasks (id) on delete cascade,
  actor_id uuid references auth.users (id) on delete set null,
  message text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index notifications_user_idx on public.notifications (user_id, created_at desc);
create index notifications_unread_idx on public.notifications (user_id) where read_at is null;

alter table public.notifications enable row level security;
create policy notifications_select on public.notifications for select using (user_id = auth.uid());
create policy notifications_update on public.notifications for update
  using (user_id = auth.uid()) with check (user_id = auth.uid());
-- No insert policy: only the triggers below create notifications.

create or replace function public.notify(
  p_ws uuid, p_user uuid, p_kind text, p_task uuid, p_actor uuid, p_message text
) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is null or p_user is not distinct from p_actor then
    return; -- nobody to tell, or you'd be notifying yourself
  end if;
  if not exists (select 1 from public.workspace_members where workspace_id = p_ws and user_id = p_user) then
    return;
  end if;
  insert into public.notifications (workspace_id, user_id, kind, task_id, actor_id, message)
  values (p_ws, p_user, p_kind, p_task, p_actor, p_message);
end $$;

create or replace function public.display_name(p_user uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(nullif(full_name, ''), nullif(email, ''), 'Someone') from public.profiles where id = p_user;
$$;

-- ---------------------------------------------------------------------------
-- Status changes with an optional note (used for revision requests).
-- The note is handed to the trigger through a transaction-local setting.
-- ---------------------------------------------------------------------------
create or replace function public.change_task_status(p_task uuid, p_status public.task_status, p_note text default null)
returns setof public.tasks language plpgsql security invoker set search_path = public as $$
begin
  perform set_config('mos.status_note', coalesce(p_note, ''), true);
  return query
    update public.tasks set status = p_status where id = p_task returning *;
end $$;

-- Replace the Phase 1 update trigger with the fuller version.
create or replace function public.enforce_task_update()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  manager boolean := public.is_manager(old.workspace_id);
  actor uuid := auth.uid();
  allowed boolean;
  note text := nullif(current_setting('mos.status_note', true), '');
  who text := coalesce(public.display_name(auth.uid()), 'Someone');
  changed text[] := '{}';
begin
  -- Only managers may change who/what/when; assignees may update progress.
  if not manager and (
    new.workspace_id is distinct from old.workspace_id
    or new.assignee_id is distinct from old.assignee_id
    or new.reviewer_id is distinct from old.reviewer_id
    or new.collaborator_ids is distinct from old.collaborator_ids
    or new.created_by is distinct from old.created_by
    or new.title is distinct from old.title
    or new.brief is distinct from old.brief
    or new.acceptance_criteria is distinct from old.acceptance_criteria
    or new.platform is distinct from old.platform
    or new.priority is distinct from old.priority
    or new.start_at is distinct from old.start_at
    or new.due_at is distinct from old.due_at
    or new.planned_effort_hours is distinct from old.planned_effort_hours
  ) then
    raise exception 'Only a manager can change task details' using errcode = '42501';
  end if;

  if new.progress is distinct from old.progress and not manager and actor is distinct from old.assignee_id then
    raise exception 'Only the assignee or a manager can update progress' using errcode = '42501';
  end if;

  -- System-managed columns cannot be set directly.
  new.revision_count := old.revision_count;
  new.submitted_at := old.submitted_at;
  new.completed_at := old.completed_at;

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

    if (old.status = 'submitted' or (old.status = 'approved' and new.status = 'completed')) then
      if not (manager or actor = old.reviewer_id) then
        raise exception 'Only the reviewer or a manager can make review decisions' using errcode = '42501';
      end if;
    elsif not (manager or actor = old.assignee_id) then
      raise exception 'Only the assignee or a manager can change this task' using errcode = '42501';
    end if;

    if new.status = 'needs_revision' and note is null then
      raise exception 'A revision request needs a note' using errcode = '22023';
    end if;

    if new.status = 'needs_revision' then
      new.revision_count := old.revision_count + 1;
    end if;
    if new.status = 'submitted' and old.submitted_at is null then
      new.submitted_at := now(); -- first submission: used for on-time measurement
    end if;
    if new.status = 'completed' then
      new.completed_at := now();
      new.progress := 100;
    end if;

    insert into public.task_activity (workspace_id, task_id, actor_id, event, from_status, to_status, comment)
    values (old.workspace_id, old.id, actor, 'status_changed', old.status, new.status, note);

    insert into public.audit_logs (workspace_id, actor_id, action, entity, entity_id, detail)
    values (old.workspace_id, actor, 'task.status_changed', 'task', old.id::text,
            jsonb_build_object('from', old.status, 'to', new.status));

    if new.status = 'submitted' then
      if old.reviewer_id is not null then
        perform public.notify(old.workspace_id, old.reviewer_id, 'task_submitted', old.id, actor,
          who || ' submitted "' || old.title || '" for review');
      else
        perform public.notify(old.workspace_id, m.user_id, 'task_submitted', old.id, actor,
          who || ' submitted "' || old.title || '" for review')
        from public.workspace_members m
        where m.workspace_id = old.workspace_id and m.role in ('super_admin', 'marketing_manager');
      end if;
    elsif new.status = 'needs_revision' then
      perform public.notify(old.workspace_id, old.assignee_id, 'revision_requested', old.id, actor,
        who || ' requested changes on "' || old.title || '": ' || left(note, 140));
    elsif new.status = 'approved' then
      perform public.notify(old.workspace_id, old.assignee_id, 'task_approved', old.id, actor,
        who || ' approved "' || old.title || '"');
    end if;
  end if;

  if new.assignee_id is distinct from old.assignee_id then
    insert into public.task_activity (workspace_id, task_id, actor_id, event, detail)
    values (old.workspace_id, old.id, actor, 'assigned',
            jsonb_build_object('from', old.assignee_id, 'to', new.assignee_id));
    perform public.notify(old.workspace_id, new.assignee_id, 'task_assigned', old.id, actor,
      who || ' assigned you "' || new.title || '"');
  end if;

  if new.title is distinct from old.title then changed := array_append(changed, 'title'); end if;
  if new.brief is distinct from old.brief then changed := array_append(changed, 'brief'); end if;
  if new.acceptance_criteria is distinct from old.acceptance_criteria then changed := array_append(changed, 'acceptance criteria'); end if;
  if new.platform is distinct from old.platform then changed := array_append(changed, 'platform'); end if;
  if new.priority is distinct from old.priority then changed := array_append(changed, 'priority'); end if;
  if new.start_at is distinct from old.start_at then changed := array_append(changed, 'start date'); end if;
  if new.due_at is distinct from old.due_at then changed := array_append(changed, 'due date'); end if;
  if new.reviewer_id is distinct from old.reviewer_id then changed := array_append(changed, 'reviewer'); end if;
  if new.collaborator_ids is distinct from old.collaborator_ids then changed := array_append(changed, 'collaborators'); end if;
  if new.planned_effort_hours is distinct from old.planned_effort_hours then changed := array_append(changed, 'planned effort'); end if;
  if new.progress is distinct from old.progress and new.status = old.status then changed := array_append(changed, 'progress'); end if;
  if array_length(changed, 1) > 0 then
    insert into public.task_activity (workspace_id, task_id, actor_id, event, detail)
    values (old.workspace_id, old.id, actor, 'updated', jsonb_build_object('fields', to_jsonb(changed)));
  end if;

  return new;
end $$;

-- New tasks: log creation and tell the assignee.
create or replace function public.on_task_created()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.task_activity (workspace_id, task_id, actor_id, event)
  values (new.workspace_id, new.id, auth.uid(), 'created');
  perform public.notify(new.workspace_id, new.assignee_id, 'task_assigned', new.id, auth.uid(),
    coalesce(public.display_name(auth.uid()), 'Someone') || ' assigned you "' || new.title || '"');
  return null;
end $$;

create trigger tasks_after_insert after insert on public.tasks
  for each row execute function public.on_task_created();

-- New tasks start clean regardless of what the client sends.
create or replace function public.sanitize_new_task()
returns trigger language plpgsql as $$
begin
  new.status := 'assigned';
  new.revision_count := 0;
  new.submitted_at := null;
  new.completed_at := null;
  new.created_by := auth.uid();
  return new;
end $$;

create trigger tasks_before_insert before insert on public.tasks
  for each row execute function public.sanitize_new_task();

-- Comments notify everyone on the task except the author.
create or replace function public.on_task_comment()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  t public.tasks;
  who text := coalesce(public.display_name(new.actor_id), 'Someone');
  recipient uuid;
begin
  if new.event <> 'comment' then
    return null;
  end if;
  select * into t from public.tasks where id = new.task_id;
  for recipient in
    select distinct u from unnest(array[t.assignee_id, t.reviewer_id] || t.collaborator_ids) as u where u is not null
  loop
    perform public.notify(t.workspace_id, recipient, 'task_comment', t.id, new.actor_id,
      who || ' commented on "' || t.title || '": ' || left(new.comment, 140));
  end loop;
  return null;
end $$;

create trigger task_activity_after_comment after insert on public.task_activity
  for each row execute function public.on_task_comment();

-- Tighten comment inserts: must be on a visible task, as yourself, with text.
drop policy if exists task_activity_comment on public.task_activity;
create policy task_activity_comment on public.task_activity for insert with check (
  event = 'comment'
  and actor_id = auth.uid()
  and comment is not null and char_length(comment) between 1 and 4000
  and public.can_access_task(task_id)
  and workspace_id = (select t.workspace_id from public.tasks t where t.id = task_id)
);

-- ---------------------------------------------------------------------------
-- Attachments: uploaded files (in Storage) and links
-- ---------------------------------------------------------------------------
create table public.task_attachments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  task_id uuid not null references public.tasks (id) on delete cascade,
  kind text not null check (kind in ('file', 'link')),
  name text not null check (char_length(name) between 1 and 200),
  url text check (url is null or url ~* '^https?://'),
  storage_path text,
  mime_type text,
  size_bytes bigint check (size_bytes is null or size_bytes between 0 and 26214400),
  uploaded_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  check ((kind = 'link' and url is not null and storage_path is null)
      or (kind = 'file' and storage_path is not null and url is null))
);

create index task_attachments_task_idx on public.task_attachments (task_id, created_at);

alter table public.task_attachments enable row level security;

create policy attachments_select on public.task_attachments for select using (public.can_access_task(task_id));
create policy attachments_insert on public.task_attachments for insert with check (
  public.can_access_task(task_id)
  and uploaded_by = auth.uid()
  and not public.has_role(workspace_id, array['viewer']::public.app_role[])
  and workspace_id = (select t.workspace_id from public.tasks t where t.id = task_id)
);
create policy attachments_delete on public.task_attachments for delete using (
  public.can_access_task(task_id) and (uploaded_by = auth.uid() or public.is_manager(workspace_id))
);

create or replace function public.on_attachment_added()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.task_activity (workspace_id, task_id, actor_id, event, detail)
  values (new.workspace_id, new.task_id, new.uploaded_by, 'file_added',
          jsonb_build_object('name', new.name, 'kind', new.kind));
  return null;
end $$;

create trigger task_attachments_after_insert after insert on public.task_attachments
  for each row execute function public.on_attachment_added();

-- ---------------------------------------------------------------------------
-- Private storage bucket for task files: <workspace_id>/<task_id>/<file>
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('task-files', 'task-files', false, 26214400)
on conflict (id) do nothing;

create policy task_files_read on storage.objects for select using (
  bucket_id = 'task-files' and public.can_access_task(((storage.foldername(name))[2])::uuid)
);
create policy task_files_write on storage.objects for insert with check (
  bucket_id = 'task-files'
  and public.can_access_task(((storage.foldername(name))[2])::uuid)
  and not public.has_role(((storage.foldername(name))[1])::uuid, array['viewer']::public.app_role[])
);
create policy task_files_delete on storage.objects for delete using (
  bucket_id = 'task-files' and public.can_access_task(((storage.foldername(name))[2])::uuid)
);

-- ---------------------------------------------------------------------------
-- Comment and attachment counts kept on the task for fast board rendering
-- ---------------------------------------------------------------------------
alter table public.tasks add column if not exists comment_count integer not null default 0;
alter table public.tasks add column if not exists attachment_count integer not null default 0;

create or replace function public.bump_task_counts()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'task_activity' then
    if tg_op = 'INSERT' and new.event = 'comment' then
      update public.tasks set comment_count = comment_count + 1 where id = new.task_id;
    end if;
  elsif tg_op = 'INSERT' then
    update public.tasks set attachment_count = attachment_count + 1 where id = new.task_id;
  elsif tg_op = 'DELETE' then
    update public.tasks set attachment_count = greatest(attachment_count - 1, 0) where id = old.task_id;
  end if;
  return null;
end $$;

create trigger task_activity_count after insert on public.task_activity
  for each row execute function public.bump_task_counts();
create trigger task_attachments_count after insert or delete on public.task_attachments
  for each row execute function public.bump_task_counts();

-- People on a task must belong to its workspace.
create or replace function public.check_task_people()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  person uuid;
begin
  -- Counts may only be changed by the triggers above, never by clients.
  if tg_op = 'UPDATE' and pg_trigger_depth() = 1 then
    new.comment_count := old.comment_count;
    new.attachment_count := old.attachment_count;
  elsif tg_op = 'INSERT' then
    new.comment_count := 0;
    new.attachment_count := 0;
  end if;
  for person in
    select u from unnest(array[new.assignee_id, new.reviewer_id] || new.collaborator_ids) as u where u is not null
  loop
    if not exists (select 1 from public.workspace_members where workspace_id = new.workspace_id and user_id = person) then
      raise exception 'Everyone on a task must be a member of the workspace' using errcode = '23514';
    end if;
  end loop;
  return new;
end $$;

create trigger tasks_check_people before insert or update on public.tasks
  for each row execute function public.check_task_people();

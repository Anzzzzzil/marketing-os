-- MARKETING OS - Phase 3: content planning
-- Campaigns, content items with platform versions, the media library,
-- content history, and the content workflow. Rules mirror
-- packages/shared/src/content-model.ts and are enforced here so they hold
-- for every client.

-- ---------------------------------------------------------------------------
-- Role groups
-- ---------------------------------------------------------------------------
create or replace function public.can_create_content(ws uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role(ws, array['super_admin', 'marketing_manager', 'content_creator']::public.app_role[]);
$$;

create or replace function public.can_publish(ws uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role(ws, array['super_admin', 'marketing_manager', 'social_media_executive']::public.app_role[]);
$$;

create or replace function public.is_worker(ws uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_member(ws) and not public.has_role(ws, array['viewer']::public.app_role[]);
$$;

-- ---------------------------------------------------------------------------
-- Campaigns
-- ---------------------------------------------------------------------------
create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  objective text not null default '',
  start_date date,
  end_date date,
  budget numeric(14, 2) check (budget is null or budget >= 0),
  status text not null default 'planned' check (status in ('planned', 'active', 'completed', 'archived')),
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (start_date is null or end_date is null or start_date <= end_date)
);
create index campaigns_workspace_idx on public.campaigns (workspace_id, status);
create trigger campaigns_updated_at before update on public.campaigns
  for each row execute function public.set_updated_at();

alter table public.campaigns enable row level security;
create policy campaigns_select on public.campaigns for select using (public.is_member(workspace_id));
create policy campaigns_write on public.campaigns for all
  using (public.is_manager(workspace_id)) with check (public.is_manager(workspace_id));

-- ---------------------------------------------------------------------------
-- Content items
-- ---------------------------------------------------------------------------
create type public.content_status as enum (
  'draft', 'planned', 'in_production', 'submitted', 'needs_revision', 'approved', 'scheduled', 'published', 'failed'
);

create table public.content_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  campaign_id uuid references public.campaigns (id) on delete set null,
  title text not null check (char_length(title) between 1 and 200),
  objective text not null default '',
  brief text not null default '',
  cta text not null default '',
  owner_id uuid references auth.users (id) on delete set null,
  reviewer_id uuid references auth.users (id) on delete set null,
  status public.content_status not null default 'draft',
  due_at timestamptz,
  publish_at timestamptz,
  revision_count integer not null default 0,
  published_url text check (published_url is null or published_url ~* '^https?://'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index content_items_workspace_publish_idx on public.content_items (workspace_id, publish_at);
create index content_items_workspace_status_idx on public.content_items (workspace_id, status);
create index content_items_campaign_idx on public.content_items (campaign_id);
create trigger content_items_updated_at before update on public.content_items
  for each row execute function public.set_updated_at();

create table public.content_activity (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  content_id uuid not null references public.content_items (id) on delete cascade,
  actor_id uuid references auth.users (id) on delete set null,
  event text not null check (event in ('created', 'status_changed', 'updated', 'rescheduled', 'variant_saved', 'variant_removed', 'duplicated', 'task_created')),
  comment text,
  from_status public.content_status,
  to_status public.content_status,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp()
);
create index content_activity_content_idx on public.content_activity (content_id, created_at);

-- Can the caller edit this content item's fields and versions?
create or replace function public.can_edit_content(p_content uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.content_items c
    where c.id = p_content
      and c.status <> 'published'
      and (
        public.is_manager(c.workspace_id)
        or (c.owner_id = auth.uid() and public.can_create_content(c.workspace_id)
            and c.status in ('draft', 'planned', 'in_production', 'needs_revision'))
      )
  );
$$;

-- New content starts clean.
create or replace function public.sanitize_new_content()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status not in ('draft', 'planned') then
    new.status := 'draft';
  end if;
  new.revision_count := 0;
  new.published_url := null;
  new.created_by := auth.uid();
  new.owner_id := coalesce(new.owner_id, auth.uid());
  return new;
end $$;
create trigger content_items_before_insert before insert on public.content_items
  for each row execute function public.sanitize_new_content();

-- Owners must be able to create content; reviewers must be working members;
-- the campaign must belong to the same workspace.
create or replace function public.check_content_refs()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.owner_id is not null and not exists (
    select 1 from public.workspace_members m where m.workspace_id = new.workspace_id and m.user_id = new.owner_id
      and m.role in ('super_admin', 'marketing_manager', 'content_creator')
  ) then
    raise exception 'The owner must be a member who can create content' using errcode = '23514';
  end if;
  if new.reviewer_id is not null and not exists (
    select 1 from public.workspace_members m where m.workspace_id = new.workspace_id and m.user_id = new.reviewer_id and m.role <> 'viewer'
  ) then
    raise exception 'The reviewer must be a working member of this workspace' using errcode = '23514';
  end if;
  if new.owner_id is not null and new.owner_id = new.reviewer_id then
    raise exception 'The reviewer must be someone other than the owner' using errcode = '23514';
  end if;
  if new.campaign_id is not null and not exists (
    select 1 from public.campaigns c where c.id = new.campaign_id and c.workspace_id = new.workspace_id
  ) then
    raise exception 'The campaign belongs to another workspace' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger content_items_check_refs before insert or update on public.content_items
  for each row execute function public.check_content_refs();

create or replace function public.on_content_created()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  source text := nullif(current_setting('mos.duplicated_from', true), '');
begin
  insert into public.content_activity (workspace_id, content_id, actor_id, event, detail)
  values (new.workspace_id, new.id, auth.uid(), case when source is null then 'created' else 'duplicated' end,
          case when source is null then '{}'::jsonb else jsonb_build_object('from', source) end);
  return null;
end $$;
create trigger content_items_after_insert after insert on public.content_items
  for each row execute function public.on_content_created();

-- Status changes with an optional note (revision requests) and URL (published).
create or replace function public.change_content_status(
  p_content uuid, p_status public.content_status, p_note text default null, p_url text default null
) returns setof public.content_items language plpgsql security invoker set search_path = public as $$
begin
  perform set_config('mos.status_note', coalesce(p_note, ''), true);
  perform set_config('mos.published_url', coalesce(p_url, ''), true);
  return query update public.content_items set status = p_status where id = p_content returning *;
end $$;

create or replace function public.enforce_content_update()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  actor uuid := auth.uid();
  manager boolean := public.is_manager(old.workspace_id);
  publisher boolean := public.can_publish(old.workspace_id);
  owner_can boolean := old.owner_id = auth.uid() and public.can_create_content(old.workspace_id)
                       and old.status in ('draft', 'planned', 'in_production', 'needs_revision');
  note text := nullif(current_setting('mos.status_note', true), '');
  url text := nullif(current_setting('mos.published_url', true), '');
  who text := coalesce(public.display_name(auth.uid()), 'Someone');
  changed text[] := '{}';
  allowed boolean;
  kind text;
begin
  -- System-managed columns.
  new.workspace_id := old.workspace_id;
  new.created_by := old.created_by;
  new.revision_count := old.revision_count;
  new.published_url := old.published_url;

  if old.status = 'published' then
    raise exception 'Published content can no longer be changed' using errcode = '42501';
  end if;

  -- Field edits
  if new.title is distinct from old.title then changed := array_append(changed, 'title'); end if;
  if new.campaign_id is distinct from old.campaign_id then changed := array_append(changed, 'campaign'); end if;
  if new.objective is distinct from old.objective then changed := array_append(changed, 'objective'); end if;
  if new.brief is distinct from old.brief then changed := array_append(changed, 'brief'); end if;
  if new.cta is distinct from old.cta then changed := array_append(changed, 'call to action'); end if;
  if new.reviewer_id is distinct from old.reviewer_id then changed := array_append(changed, 'reviewer'); end if;
  if new.due_at is distinct from old.due_at then changed := array_append(changed, 'due date'); end if;
  if new.owner_id is distinct from old.owner_id then changed := array_append(changed, 'owner'); end if;

  if array_length(changed, 1) > 0 then
    if new.owner_id is distinct from old.owner_id and not manager then
      raise exception 'Only a manager can change the owner' using errcode = '42501';
    end if;
    if not (manager or owner_can) then
      raise exception 'Only the owner (before submission) or a manager can edit this content' using errcode = '42501';
    end if;
    insert into public.content_activity (workspace_id, content_id, actor_id, event, detail)
    values (old.workspace_id, old.id, actor, 'updated', jsonb_build_object('fields', to_jsonb(changed)));
  end if;

  -- Rescheduling
  if new.publish_at is distinct from old.publish_at then
    if old.status in ('approved', 'scheduled', 'failed') then
      if not (manager or publisher) then
        raise exception 'Only the publishing team or a manager can reschedule approved content' using errcode = '42501';
      end if;
    elsif not (manager or owner_can) then
      raise exception 'Only the owner or a manager can change the publish date' using errcode = '42501';
    end if;
    if new.status = 'scheduled' and (new.publish_at is null or new.publish_at <= now()) then
      raise exception 'Scheduled content needs a future publish time' using errcode = '22023';
    end if;
    insert into public.content_activity (workspace_id, content_id, actor_id, event, detail)
    values (old.workspace_id, old.id, actor, 'rescheduled', jsonb_build_object('from', old.publish_at, 'to', new.publish_at));
  end if;

  -- Status changes
  if new.status is distinct from old.status then
    allowed := (old.status, new.status) in (
      ('draft', 'planned'), ('draft', 'in_production'), ('draft', 'submitted'),
      ('planned', 'draft'), ('planned', 'in_production'), ('planned', 'submitted'),
      ('in_production', 'planned'), ('in_production', 'submitted'),
      ('submitted', 'approved'), ('submitted', 'needs_revision'),
      ('needs_revision', 'in_production'), ('needs_revision', 'submitted'),
      ('approved', 'scheduled'), ('approved', 'in_production'),
      ('scheduled', 'approved'), ('scheduled', 'published'), ('scheduled', 'failed'),
      ('failed', 'scheduled'), ('failed', 'approved')
    );
    if not allowed then
      raise exception 'Invalid status change from % to %', old.status, new.status using errcode = '22023';
    end if;

    kind := case
      when old.status = 'submitted' then 'review'
      when old.status = 'approved' and new.status = 'in_production' then 'reopen'
      when new.status = 'scheduled' or old.status in ('scheduled', 'failed') then 'publishing'
      else 'authoring' end;

    if kind = 'review' and not (manager or actor = old.reviewer_id) then
      raise exception 'Only the reviewer or a manager can approve or request changes' using errcode = '42501';
    elsif kind = 'reopen' and not manager then
      raise exception 'Only a manager can reopen approved content' using errcode = '42501';
    elsif kind = 'publishing' and not publisher then
      raise exception 'Only the publishing team or a manager can schedule or publish' using errcode = '42501';
    elsif kind = 'authoring' and not (manager or (old.owner_id = actor and public.can_create_content(old.workspace_id))) then
      raise exception 'Only the owner or a manager can move this content' using errcode = '42501';
    end if;

    if new.status = 'needs_revision' and note is null then
      raise exception 'A revision request needs a note' using errcode = '22023';
    end if;
    if new.status = 'submitted' and not exists (select 1 from public.content_variants v where v.content_id = old.id) then
      raise exception 'Add at least one platform version before submitting' using errcode = '22023';
    end if;
    if new.status = 'scheduled' and (new.publish_at is null or new.publish_at <= now()) then
      raise exception 'Scheduled content needs a future publish time' using errcode = '22023';
    end if;
    if new.status = 'scheduled' and not exists (select 1 from public.content_variants v where v.content_id = old.id) then
      raise exception 'Add at least one platform version before scheduling' using errcode = '22023';
    end if;

    if new.status = 'needs_revision' then new.revision_count := old.revision_count + 1; end if;
    if new.status = 'published' then new.published_url := url; end if;

    insert into public.content_activity (workspace_id, content_id, actor_id, event, from_status, to_status, comment)
    values (old.workspace_id, old.id, actor, 'status_changed', old.status, new.status, note);

    insert into public.audit_logs (workspace_id, actor_id, action, entity, entity_id, detail)
    values (old.workspace_id, actor, 'content.status_changed', 'content', old.id::text,
            jsonb_build_object('from', old.status, 'to', new.status));

    if new.status = 'submitted' then
      if old.reviewer_id is not null then
        perform public.notify_content(old.workspace_id, old.reviewer_id, 'content_submitted', old.id, actor,
          who || ' submitted "' || old.title || '" for review');
      else
        perform public.notify_content(old.workspace_id, m.user_id, 'content_submitted', old.id, actor,
          who || ' submitted "' || old.title || '" for review')
        from public.workspace_members m
        where m.workspace_id = old.workspace_id and m.role in ('super_admin', 'marketing_manager');
      end if;
    elsif new.status = 'needs_revision' then
      perform public.notify_content(old.workspace_id, old.owner_id, 'content_revision_requested', old.id, actor,
        who || ' requested changes on "' || old.title || '": ' || left(note, 140));
    elsif new.status = 'approved' and old.status = 'submitted' then
      perform public.notify_content(old.workspace_id, old.owner_id, 'content_approved', old.id, actor,
        who || ' approved "' || old.title || '"');
    end if;
  end if;

  return new;
end $$;
create trigger content_items_enforce_update before update on public.content_items
  for each row execute function public.enforce_content_update();

alter table public.content_items enable row level security;
alter table public.content_activity enable row level security;

create policy content_select on public.content_items for select using (public.is_member(workspace_id));
create policy content_insert on public.content_items for insert with check (public.can_create_content(workspace_id));
create policy content_update on public.content_items for update
  using (
    public.is_manager(workspace_id) or public.can_publish(workspace_id)
    or owner_id = auth.uid() or reviewer_id = auth.uid()
  )
  with check (public.is_member(workspace_id));
create policy content_delete on public.content_items for delete using (
  public.is_manager(workspace_id) or (owner_id = auth.uid() and status = 'draft')
);
create policy content_activity_select on public.content_activity for select using (public.is_member(workspace_id));
-- No insert policy: history is written by triggers only.

-- ---------------------------------------------------------------------------
-- Platform versions
-- ---------------------------------------------------------------------------
create table public.content_variants (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  content_id uuid not null references public.content_items (id) on delete cascade,
  platform text not null check (platform in ('instagram', 'facebook', 'youtube')),
  format text not null check (
    (platform = 'instagram' and format in ('reel', 'post', 'carousel', 'story'))
    or (platform = 'facebook' and format in ('post', 'reel', 'story'))
    or (platform = 'youtube' and format in ('short', 'video'))
  ),
  title text not null default '' check (char_length(title) <= 300),
  caption text not null default '' check (char_length(caption) <= 63206),
  hashtags text[] not null default '{}' check (cardinality(hashtags) <= 30),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (content_id, platform, format)
);
create index content_variants_content_idx on public.content_variants (content_id);
create trigger content_variants_updated_at before update on public.content_variants
  for each row execute function public.set_updated_at();

create or replace function public.check_variant()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.content_id := old.content_id;
  end if;
  new.workspace_id := (select c.workspace_id from public.content_items c where c.id = new.content_id);
  return new;
end $$;
create trigger content_variants_check before insert or update on public.content_variants
  for each row execute function public.check_variant();

create or replace function public.log_variant_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v public.content_variants := coalesce(new, old);
begin
  insert into public.content_activity (workspace_id, content_id, actor_id, event, detail)
  select v.workspace_id, v.content_id, auth.uid(),
         case when tg_op = 'DELETE' then 'variant_removed' else 'variant_saved' end,
         jsonb_build_object('platform', v.platform, 'format', v.format)
  where exists (select 1 from public.content_items c where c.id = v.content_id);
  return null;
end $$;
create trigger content_variants_log after insert or update or delete on public.content_variants
  for each row execute function public.log_variant_change();

alter table public.content_variants enable row level security;
create policy variants_select on public.content_variants for select using (public.is_member(workspace_id));
create policy variants_write on public.content_variants for all
  using (public.can_edit_content(content_id)) with check (public.can_edit_content(content_id));

-- ---------------------------------------------------------------------------
-- Media library
-- ---------------------------------------------------------------------------
create table public.media_assets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  kind text not null check (kind in ('image', 'video', 'document')),
  mime_type text not null,
  size_bytes bigint not null check (size_bytes between 0 and 52428800),
  width integer check (width is null or width between 1 and 20000),
  height integer check (height is null or height between 1 and 20000),
  duration_seconds numeric(10, 2) check (duration_seconds is null or duration_seconds between 0 and 86400),
  tags text[] not null default '{}',
  alt_text text not null default '',
  rights_notes text not null default '',
  storage_path text not null,
  uploaded_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default now()
);
create index media_assets_workspace_idx on public.media_assets (workspace_id, created_at desc);
create trigger media_assets_updated_at before update on public.media_assets
  for each row execute function public.set_updated_at();

create or replace function public.protect_media_columns()
returns trigger language plpgsql as $$
begin
  new.workspace_id := old.workspace_id;
  new.storage_path := old.storage_path;
  new.uploaded_by := old.uploaded_by;
  new.mime_type := old.mime_type;
  new.size_bytes := old.size_bytes;
  new.kind := old.kind;
  return new;
end $$;
create trigger media_assets_protect before update on public.media_assets
  for each row execute function public.protect_media_columns();

alter table public.media_assets enable row level security;
create policy media_select on public.media_assets for select using (public.is_worker(workspace_id));
create policy media_insert on public.media_assets for insert
  with check (public.is_worker(workspace_id) and uploaded_by = auth.uid());
create policy media_update on public.media_assets for update
  using (uploaded_by = auth.uid() or public.is_manager(workspace_id))
  with check (public.is_worker(workspace_id));
create policy media_delete on public.media_assets for delete
  using (uploaded_by = auth.uid() or public.is_manager(workspace_id));

-- Which media each platform version uses, in order. Media in use can't be deleted.
create table public.variant_media (
  variant_id uuid not null references public.content_variants (id) on delete cascade,
  media_id uuid not null references public.media_assets (id) on delete restrict,
  position smallint not null default 0,
  primary key (variant_id, media_id)
);
create index variant_media_media_idx on public.variant_media (media_id);

create or replace function public.check_variant_media()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (
    select 1 from public.content_variants v join public.media_assets m on m.workspace_id = v.workspace_id
    where v.id = new.variant_id and m.id = new.media_id
  ) then
    raise exception 'Media must come from the same workspace' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger variant_media_check before insert or update on public.variant_media
  for each row execute function public.check_variant_media();

alter table public.variant_media enable row level security;
create policy variant_media_select on public.variant_media for select using (
  exists (select 1 from public.content_variants v where v.id = variant_id and public.is_member(v.workspace_id))
);
create policy variant_media_write on public.variant_media for all
  using (exists (select 1 from public.content_variants v where v.id = variant_id and public.can_edit_content(v.content_id)))
  with check (exists (select 1 from public.content_variants v where v.id = variant_id and public.can_edit_content(v.content_id)));

-- Private storage for the library: <workspace_id>/<file>
insert into storage.buckets (id, name, public, file_size_limit)
values ('media', 'media', false, 52428800)
on conflict (id) do nothing;

create policy media_files_read on storage.objects for select using (
  bucket_id = 'media' and public.is_worker(((storage.foldername(name))[1])::uuid)
);
create policy media_files_write on storage.objects for insert with check (
  bucket_id = 'media' and public.is_worker(((storage.foldername(name))[1])::uuid)
);
create policy media_files_delete on storage.objects for delete using (
  bucket_id = 'media'
  and (owner = auth.uid() or public.is_manager(((storage.foldername(name))[1])::uuid))
);

-- ---------------------------------------------------------------------------
-- Duplicating content (with its versions and media references)
-- ---------------------------------------------------------------------------
create or replace function public.duplicate_content(p_content uuid)
returns setof public.content_items language plpgsql security invoker set search_path = public as $$
declare
  src public.content_items;
  copy_id uuid;
  v record;
  new_variant uuid;
begin
  select * into src from public.content_items where id = p_content;
  if not found then
    raise exception 'Content not found' using errcode = 'P0002';
  end if;
  perform set_config('mos.duplicated_from', p_content::text, true);
  insert into public.content_items (workspace_id, campaign_id, title, objective, brief, cta, owner_id, reviewer_id, due_at, publish_at)
  values (src.workspace_id, src.campaign_id, left('Copy of ' || src.title, 200), src.objective, src.brief, src.cta,
          auth.uid(), case when src.reviewer_id = auth.uid() then null else src.reviewer_id end, null, null)
  returning id into copy_id;
  perform set_config('mos.duplicated_from', '', true);
  for v in select * from public.content_variants where content_id = p_content loop
    insert into public.content_variants (content_id, platform, format, title, caption, hashtags)
    values (copy_id, v.platform, v.format, v.title, v.caption, v.hashtags)
    returning id into new_variant;
    insert into public.variant_media (variant_id, media_id, position)
    select new_variant, media_id, position from public.variant_media where variant_id = v.id;
  end loop;
  return query select * from public.content_items where id = copy_id;
end $$;

-- ---------------------------------------------------------------------------
-- Tasks link to content; notifications can point at content
-- ---------------------------------------------------------------------------
update public.tasks set content_id = null where content_id is not null
  and not exists (select 1 from public.content_items c where c.id = content_id);
alter table public.tasks
  add constraint tasks_content_fk foreign key (content_id) references public.content_items (id) on delete set null;
create index tasks_content_idx on public.tasks (content_id);

create or replace function public.check_task_content()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.content_id is not null and not exists (
    select 1 from public.content_items c where c.id = new.content_id and c.workspace_id = new.workspace_id
  ) then
    raise exception 'The content item belongs to another workspace' using errcode = '23514';
  end if;
  if new.content_id is not null and (tg_op = 'INSERT' or new.content_id is distinct from old.content_id) then
    insert into public.content_activity (workspace_id, content_id, actor_id, event, detail)
    values (new.workspace_id, new.content_id, auth.uid(), 'task_created', jsonb_build_object('task', new.id, 'title', new.title));
  end if;
  return new;
end $$;
create trigger tasks_check_content before insert or update on public.tasks
  for each row execute function public.check_task_content();

alter table public.notifications add column if not exists content_id uuid references public.content_items (id) on delete cascade;
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'task_assigned', 'task_submitted', 'revision_requested', 'task_approved', 'task_comment',
  'content_submitted', 'content_revision_requested', 'content_approved'
));

create or replace function public.notify_content(
  p_ws uuid, p_user uuid, p_kind text, p_content uuid, p_actor uuid, p_message text
) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is null or p_user is not distinct from p_actor then
    return;
  end if;
  if not exists (select 1 from public.workspace_members where workspace_id = p_ws and user_id = p_user) then
    return;
  end if;
  insert into public.notifications (workspace_id, user_id, kind, content_id, actor_id, message)
  values (p_ws, p_user, p_kind, p_content, p_actor, p_message);
end $$;

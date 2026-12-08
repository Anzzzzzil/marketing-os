-- MARKETING OS - Phase 5 M2: AI content drafting
--
-- The API builds a review record for every draft variation (the exact text
-- "Use in Content Studio" would write, its SHA-256 hash, claim flags and
-- platform checks) and stores it here through service-role functions. People
-- acknowledge flags against a hash, and applying copies the stored text into a
-- Draft content item in one transaction. Nothing here publishes, schedules,
-- assigns or notifies.
--
-- Every SECURITY DEFINER function created or recreated here uses an empty
-- search_path (all names schema-qualified) and explicit EXECUTE grants.

-- ---------------------------------------------------------------------------
-- 1. Generations: request, lineage, edits, review records, apply record
-- ---------------------------------------------------------------------------
alter table public.ai_generations
  add column request jsonb,
  add column parent_id uuid references public.ai_generations (id) on delete set null,
  add column edited_output jsonb,
  add column edited_by uuid references auth.users (id) on delete set null,
  add column edited_at timestamptz,
  add column review_state jsonb not null default '[]'::jsonb check (jsonb_typeof(review_state) = 'array'),
  add column applied_by uuid references auth.users (id) on delete set null,
  add column applied_at timestamptz,
  add column applied_variation integer,
  add column applied_hash text,
  add column applied_refs jsonb;
create index ai_generations_parent_idx on public.ai_generations (parent_id);

-- ---------------------------------------------------------------------------
-- 2. Claim acknowledgements: one per person per variation, tied to a hash
-- ---------------------------------------------------------------------------
create table public.ai_flag_acknowledgements (
  generation_id uuid not null references public.ai_generations (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  variation_index integer not null check (variation_index between 0 and 19),
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  flag_ids text[] not null default '{}' check (cardinality(flag_ids) <= 200),
  acknowledged_by uuid not null references auth.users (id) on delete cascade,
  acknowledged_at timestamptz not null default clock_timestamp(),
  primary key (generation_id, variation_index, acknowledged_by)
);
alter table public.ai_flag_acknowledgements enable row level security;
-- Read only: your own, or all for managers. Written by ai_acknowledge_flags only.
create policy ai_ack_select on public.ai_flag_acknowledgements for select
  using (public.is_member(workspace_id) and (acknowledged_by = auth.uid() or public.is_manager(workspace_id)));

-- ---------------------------------------------------------------------------
-- 3. Content: permanent AI marker and YouTube tags
-- ---------------------------------------------------------------------------
alter table public.content_items
  add column ai_generation_id uuid references public.ai_generations (id);
alter table public.content_variants
  add column ai_generation_id uuid references public.ai_generations (id),
  add column tags text[] not null default '{}'
    check (cardinality(tags) <= 60 and char_length(array_to_string(tags, ',')) <= 500),
  add constraint content_variants_tags_youtube_only check (platform = 'youtube' or cardinality(tags) = 0);

-- Backstop against applying one generation twice, even under concurrency.
create unique index content_items_ai_generation_uidx on public.content_items (ai_generation_id) where ai_generation_id is not null;
create unique index content_variants_ai_generation_uidx on public.content_variants (ai_generation_id) where ai_generation_id is not null;

-- The marker can only be set by ai_apply_generation (which sets a
-- transaction-local flag naming the generation), must point at a generation
-- in the same workspace, and can never be removed.
create or replace function public.protect_ai_marker()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  allowed text := pg_catalog.current_setting('mos.ai_apply', true);
  previous uuid := case when tg_op = 'UPDATE' then old.ai_generation_id end;
begin
  if previous is not null and new.ai_generation_id is null then
    raise exception 'The AI-drafted marker cannot be removed' using errcode = '42501';
  end if;
  if new.ai_generation_id is distinct from previous then
    if allowed is null or allowed <> new.ai_generation_id::text then
      raise exception 'AI drafts can only be linked by using them from AI Studio' using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.ai_generations g where g.id = new.ai_generation_id and g.workspace_id = new.workspace_id
    ) then
      raise exception 'The AI draft belongs to another workspace' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
create trigger content_items_protect_ai before insert or update on public.content_items
  for each row execute function public.protect_ai_marker();
-- Runs after content_variants_check (alphabetical), which sets workspace_id.
create trigger content_variants_protect_ai before insert or update on public.content_variants
  for each row execute function public.protect_ai_marker();

-- ---------------------------------------------------------------------------
-- 4. Helpers (internal; not executable by API users)
-- ---------------------------------------------------------------------------
create or replace function public.ai_is_manager_of(p_workspace uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = p_workspace and m.user_id = p_user and m.role in ('super_admin', 'marketing_manager')
  );
$$;

-- ---------------------------------------------------------------------------
-- 5. Reserve (recreated): optional request and parent. Service role only.
--    Regenerating links to the parent and leaves the parent untouched.
-- ---------------------------------------------------------------------------
drop function public.ai_reserve(uuid, uuid, text, text, text, text, integer, bigint);
create function public.ai_reserve(
  p_workspace uuid,
  p_actor uuid,
  p_feature text,
  p_model text,
  p_language text,
  p_input_summary text,
  p_reserve integer,
  p_default_budget bigint,
  p_request jsonb default null,
  p_parent uuid default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  budget bigint;
  used bigint;
  held bigint;
  win record;
  parent public.ai_generations;
  new_id uuid;
begin
  -- Defence in depth: if a user session is present it must be the actor.
  if auth.uid() is not null and auth.uid() is distinct from p_actor then
    raise exception 'Actor does not match the signed-in user' using errcode = '42501';
  end if;
  if p_actor is null or not public.ai_can_use(p_workspace, p_actor) then
    raise exception 'This person cannot use AI in this workspace' using errcode = '42501';
  end if;
  if p_reserve is null or p_reserve <= 0 or p_reserve > 2000000 then
    raise exception 'Invalid reservation' using errcode = '22023';
  end if;
  if p_request is not null and jsonb_typeof(p_request) <> 'object' then
    raise exception 'Invalid request' using errcode = '22023';
  end if;
  if p_parent is not null then
    select * into parent from public.ai_generations g where g.id = p_parent;
    if not found or parent.workspace_id <> p_workspace then
      raise exception 'Generation not found' using errcode = 'P0002';
    end if;
    if parent.created_by is distinct from p_actor and not public.ai_is_manager_of(p_workspace, p_actor) then
      raise exception 'Only the person who generated this, or a manager, can regenerate it' using errcode = '42501';
    end if;
    if parent.feature <> p_feature or parent.status = 'pending' then
      raise exception 'This generation cannot be regenerated' using errcode = '22023';
    end if;
  end if;

  -- One settings row per workspace; locking it serialises reservations.
  insert into public.ai_settings (workspace_id, monthly_token_budget)
  values (p_workspace, greatest(coalesce(p_default_budget, 0), 0))
  on conflict (workspace_id) do nothing;
  select s.monthly_token_budget into budget from public.ai_settings s where s.workspace_id = p_workspace for update;

  with closed as (
    update public.ai_generations g
       set status = 'failed', usage_uncertain = true, settled_at = clock_timestamp(),
           error = 'The request did not finish; its reserved tokens were kept as used.'
     where g.workspace_id = p_workspace and g.status = 'pending' and g.created_at < clock_timestamp() - interval '10 minutes'
    returning g.id, g.created_by, g.feature, g.reserved_tokens
  )
  insert into public.audit_logs (workspace_id, actor_id, action, entity, entity_id, detail)
  select p_workspace, c.created_by, 'ai_generation.expired', 'ai_generation', c.id::text,
         jsonb_build_object('feature', c.feature, 'tokens_kept', c.reserved_tokens)
  from closed c;

  select * into win from public.ai_month_window(p_workspace);
  select coalesce(sum(public.ai_charged_tokens(g)), 0) into used
    from public.ai_generations g
   where g.workspace_id = p_workspace and g.status <> 'pending'
     and g.created_at >= win.month_start and g.created_at < win.month_end;
  select coalesce(sum(g.reserved_tokens), 0) into held
    from public.ai_generations g where g.workspace_id = p_workspace and g.status = 'pending';

  if used + held + p_reserve > budget then
    raise exception 'The workspace AI budget for this month is used up' using errcode = '53400';
  end if;

  insert into public.ai_generations (workspace_id, feature, model, language, input_summary, reserved_tokens, created_by, request, parent_id)
  values (p_workspace, p_feature, p_model, nullif(p_language, ''), left(coalesce(p_input_summary, ''), 500), p_reserve, p_actor,
          p_request, p_parent)
  returning id into new_id;
  return new_id;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Settle (recreated): also stores the review records. Service role only.
-- ---------------------------------------------------------------------------
drop function public.ai_settle(uuid, uuid, text, integer, integer, boolean, jsonb, jsonb, numeric, text, jsonb, text);
create function public.ai_settle(
  p_generation uuid,
  p_workspace uuid,
  p_status text,
  p_input_tokens integer,
  p_output_tokens integer,
  p_usage_uncertain boolean,
  p_output jsonb,
  p_flags jsonb,
  p_cost numeric,
  p_currency text,
  p_pricing jsonb,
  p_error text,
  p_review jsonb default null
) returns void language plpgsql security definer set search_path = '' as $$
declare
  g public.ai_generations;
begin
  if p_status not in ('draft', 'failed') then
    raise exception 'Invalid settlement status' using errcode = '22023';
  end if;
  if p_review is not null and jsonb_typeof(p_review) <> 'array' then
    raise exception 'Invalid review' using errcode = '22023';
  end if;
  select * into g from public.ai_generations x where x.id = p_generation for update;
  if not found or g.workspace_id <> p_workspace then
    raise exception 'Generation not found' using errcode = 'P0002';
  end if;
  if g.status <> 'pending' then
    raise exception 'This generation has already been settled' using errcode = '22023';
  end if;
  update public.ai_generations x
     set status = p_status,
         input_tokens = greatest(coalesce(p_input_tokens, 0), 0),
         output_tokens = greatest(coalesce(p_output_tokens, 0), 0),
         usage_uncertain = coalesce(p_usage_uncertain, false),
         output = case when p_status = 'draft' then p_output end,
         flags = coalesce(p_flags, '[]'::jsonb),
         review_state = case when p_status = 'draft' then coalesce(p_review, '[]'::jsonb) else '[]'::jsonb end,
         cost_estimate = p_cost,
         cost_currency = p_currency,
         pricing = p_pricing,
         error = left(p_error, 500),
         settled_at = clock_timestamp()
   where x.id = p_generation;
  insert into public.audit_logs (workspace_id, actor_id, action, entity, entity_id, detail)
  values (g.workspace_id, g.created_by, 'ai_generation.' || p_status, 'ai_generation', g.id::text,
          jsonb_build_object('feature', g.feature, 'model', g.model,
                             'tokens', greatest(coalesce(p_input_tokens, 0), 0) + greatest(coalesce(p_output_tokens, 0), 0),
                             'uncertain', coalesce(p_usage_uncertain, false), 'parent', g.parent_id));
end $$;

-- ---------------------------------------------------------------------------
-- 7. Save an edit. Service role only (the API re-validates the text and
--    builds the review). Only the creator, only drafts. Resets this
--    generation's acknowledgements, and no other generation's.
-- ---------------------------------------------------------------------------
create function public.ai_save_edit(
  p_generation uuid,
  p_workspace uuid,
  p_actor uuid,
  p_output jsonb,
  p_review jsonb,
  p_flags jsonb
) returns void language plpgsql security definer set search_path = '' as $$
declare
  g public.ai_generations;
  item jsonb;
begin
  if auth.uid() is not null and auth.uid() is distinct from p_actor then
    raise exception 'Actor does not match the signed-in user' using errcode = '42501';
  end if;
  if p_output is null or jsonb_typeof(p_output) <> 'object' or p_review is null or jsonb_typeof(p_review) <> 'array' then
    raise exception 'Invalid edit' using errcode = '22023';
  end if;
  for item in select * from jsonb_array_elements(p_review) loop
    if coalesce(item->>'hash', '') !~ '^[0-9a-f]{64}$' or jsonb_typeof(item->'payload') <> 'object' then
      raise exception 'Invalid review' using errcode = '22023';
    end if;
  end loop;
  select * into g from public.ai_generations x where x.id = p_generation for update;
  if not found or g.workspace_id <> p_workspace then
    raise exception 'Generation not found' using errcode = 'P0002';
  end if;
  if p_actor is null or g.created_by is distinct from p_actor or not public.ai_can_use(p_workspace, p_actor) then
    raise exception 'Only the person who generated this can edit it' using errcode = '42501';
  end if;
  if g.status <> 'draft' then
    raise exception 'MOS:not_draft:Only drafts can be edited' using errcode = 'P0001';
  end if;
  update public.ai_generations x
     set edited_output = p_output, edited_by = p_actor, edited_at = clock_timestamp(),
         review_state = p_review, flags = coalesce(p_flags, '[]'::jsonb)
   where x.id = p_generation;
  delete from public.ai_flag_acknowledgements a where a.generation_id = p_generation;
  insert into public.audit_logs (workspace_id, actor_id, action, entity, entity_id, detail)
  values (g.workspace_id, p_actor, 'ai_generation.edited', 'ai_generation', g.id::text,
          jsonb_build_object('feature', g.feature, 'variations', jsonb_array_length(p_review)));
end $$;

-- Exact set comparison of a review's flag ids with the acknowledged ids.
create or replace function public.ai_flag_ids(p_review jsonb)
returns text[] language sql immutable set search_path = '' as $$
  select coalesce(array_agg(f->>'id' order by f->>'id'), '{}')
  from jsonb_array_elements(coalesce(p_review->'flags', '[]'::jsonb)) f;
$$;

-- ---------------------------------------------------------------------------
-- 8. Acknowledge flags. Signed-in users; the actor is auth.uid().
-- ---------------------------------------------------------------------------
create function public.ai_acknowledge_flags(
  p_generation uuid,
  p_variation integer,
  p_hash text,
  p_flag_ids text[]
) returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  g public.ai_generations;
  r jsonb;
  expected text[];
  given text[];
begin
  if me is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  select * into g from public.ai_generations x where x.id = p_generation for update;
  if not found or not public.is_member(g.workspace_id) then
    raise exception 'Generation not found' using errcode = 'P0002';
  end if;
  if not (public.ai_is_manager_of(g.workspace_id, me) or (g.created_by = me and public.ai_can_use(g.workspace_id, me))) then
    raise exception 'Only the person who generated this, or a manager, can review it' using errcode = '42501';
  end if;
  if g.status <> 'draft' then
    raise exception 'MOS:not_draft:Only drafts can be reviewed' using errcode = 'P0001';
  end if;
  r := g.review_state -> p_variation;
  if p_variation is null or p_variation < 0 or r is null then
    raise exception 'MOS:variation_not_found:That variation does not exist' using errcode = 'P0001';
  end if;
  if r->>'hash' is distinct from p_hash then
    raise exception 'MOS:stale_content:This draft changed since you reviewed it' using errcode = 'P0001';
  end if;
  expected := public.ai_flag_ids(r);
  select coalesce(array_agg(distinct x order by x), '{}') into given from unnest(coalesce(p_flag_ids, '{}')) x;
  if given <> expected then
    raise exception 'MOS:flags_mismatch:Acknowledge exactly the current flags' using errcode = 'P0001';
  end if;
  insert into public.ai_flag_acknowledgements (generation_id, workspace_id, variation_index, content_hash, flag_ids, acknowledged_by)
  values (g.id, g.workspace_id, p_variation, p_hash, given, me)
  on conflict (generation_id, variation_index, acknowledged_by)
  do update set content_hash = excluded.content_hash, flag_ids = excluded.flag_ids, acknowledged_at = clock_timestamp();
  insert into public.audit_logs (workspace_id, actor_id, action, entity, entity_id, detail)
  values (g.workspace_id, me, 'ai_generation.flags_acknowledged', 'ai_generation', g.id::text,
          jsonb_build_object('variation', p_variation, 'flags', cardinality(given), 'hash', p_hash));
end $$;

-- ---------------------------------------------------------------------------
-- 9. Apply: copy the stored, reviewed text into a Draft. One transaction,
--    one use per generation. Signed-in users; the actor is auth.uid().
-- ---------------------------------------------------------------------------
create function public.ai_apply_generation(
  p_generation uuid,
  p_variation integer,
  p_hash text,
  p_target text,
  p_content uuid default null,
  p_title text default null,
  p_campaign uuid default null,
  p_replace boolean default false
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  g public.ai_generations;
  r jsonb;
  p jsonb;
  c public.content_items;
  v public.content_variants;
  new_content uuid;
  new_variant uuid;
  refs jsonb;
begin
  if me is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;

  -- Lock the generation: concurrent applies (and edits) wait here.
  select * into g from public.ai_generations x where x.id = p_generation for update;
  if not found or not public.is_member(g.workspace_id) then
    raise exception 'Generation not found' using errcode = 'P0002';
  end if;
  if not public.ai_can_use(g.workspace_id, me) then
    raise exception 'This person cannot use AI in this workspace' using errcode = '42501';
  end if;
  if g.created_by is distinct from me and not public.ai_is_manager_of(g.workspace_id, me) then
    raise exception 'Generation not found' using errcode = 'P0002';
  end if;
  if g.status = 'applied' then
    raise exception 'MOS:already_applied:This draft has already been used' using errcode = 'P0001';
  end if;
  if g.status <> 'draft' then
    raise exception 'MOS:not_draft:Only drafts can be used' using errcode = 'P0001';
  end if;

  r := g.review_state -> p_variation;
  if p_variation is null or p_variation < 0 or r is null then
    raise exception 'MOS:variation_not_found:That variation does not exist' using errcode = 'P0001';
  end if;
  if r->>'hash' is distinct from p_hash then
    raise exception 'MOS:stale_content:This draft changed since you reviewed it' using errcode = 'P0001';
  end if;
  if coalesce((r->>'blocked')::boolean, true) then
    raise exception 'MOS:apply_blocked:Fix the platform-rule errors first' using errcode = 'P0001';
  end if;
  if cardinality(public.ai_flag_ids(r)) > 0 and not exists (
    select 1 from public.ai_flag_acknowledgements a
    where a.generation_id = g.id and a.variation_index = p_variation and a.acknowledged_by = me
      and a.content_hash = p_hash and a.flag_ids = public.ai_flag_ids(r)
  ) then
    raise exception 'MOS:acknowledgement_required:Confirm every flagged claim first' using errcode = 'P0001';
  end if;

  p := r->'payload';
  -- Allow the AI marker for this generation only, for this transaction only.
  perform pg_catalog.set_config('mos.ai_apply', g.id::text, true);

  if p_target = 'new_content' then
    if not public.can_create_content(g.workspace_id) then
      raise exception 'You cannot create content in this workspace' using errcode = '42501';
    end if;
    if p_campaign is not null and not exists (
      select 1 from public.campaigns k where k.id = p_campaign and k.workspace_id = g.workspace_id
    ) then
      raise exception 'Campaign not found' using errcode = 'P0002';
    end if;
    -- Always a Draft; owner = the person applying (set by sanitize_new_content).
    -- No reviewer, due date, publish date or assignee.
    insert into public.content_items (workspace_id, campaign_id, title, brief, status, ai_generation_id)
    values (g.workspace_id, p_campaign,
            left(coalesce(nullif(btrim(p_title), ''), nullif(btrim(p->>'title'), ''), 'AI draft'), 200),
            left(coalesce(p->>'brief', ''), 5000), 'draft', g.id)
    returning id into new_content;
    if p->>'kind' = 'variant' then
      insert into public.content_variants (content_id, platform, format, title, caption, hashtags, tags, ai_generation_id)
      values (new_content, p->>'platform', p->>'format', coalesce(p->>'title', ''), coalesce(p->>'caption', ''),
              array(select jsonb_array_elements_text(coalesce(p->'hashtags', '[]'::jsonb))),
              array(select jsonb_array_elements_text(coalesce(p->'tags', '[]'::jsonb))), g.id)
      returning id into new_variant;
    end if;

  elsif p_target = 'existing_content' then
    if p->>'kind' <> 'variant' then
      raise exception 'MOS:invalid_target:Ideas can only be used as new content' using errcode = 'P0001';
    end if;
    select * into c from public.content_items k where k.id = p_content and k.workspace_id = g.workspace_id for update;
    if not found then
      raise exception 'Content not found' using errcode = 'P0002';
    end if;
    if c.status <> 'draft' then
      raise exception 'MOS:content_not_draft:Move this content back to Draft first' using errcode = 'P0001';
    end if;
    if not public.can_edit_content(c.id) then
      raise exception 'You cannot edit this content' using errcode = '42501';
    end if;
    select * into v from public.content_variants k
     where k.content_id = c.id and k.platform = p->>'platform' and k.format = p->>'format' for update;
    if found then
      if not coalesce(p_replace, false) then
        raise exception 'MOS:variant_exists:This content already has that platform version' using errcode = 'P0001';
      end if;
      update public.content_variants k
         set title = coalesce(p->>'title', ''), caption = coalesce(p->>'caption', ''),
             hashtags = array(select jsonb_array_elements_text(coalesce(p->'hashtags', '[]'::jsonb))),
             tags = array(select jsonb_array_elements_text(coalesce(p->'tags', '[]'::jsonb))),
             ai_generation_id = g.id
       where k.id = v.id;
      new_variant := v.id;
    else
      insert into public.content_variants (content_id, platform, format, title, caption, hashtags, tags, ai_generation_id)
      values (c.id, p->>'platform', p->>'format', coalesce(p->>'title', ''), coalesce(p->>'caption', ''),
              array(select jsonb_array_elements_text(coalesce(p->'hashtags', '[]'::jsonb))),
              array(select jsonb_array_elements_text(coalesce(p->'tags', '[]'::jsonb))), g.id)
      returning id into new_variant;
    end if;
    new_content := c.id;
  else
    raise exception 'Invalid target' using errcode = '22023';
  end if;

  refs := jsonb_build_object('contentId', new_content, 'variantId', new_variant);
  update public.ai_generations x
     set status = 'applied', applied_by = me, applied_at = clock_timestamp(), applied_variation = p_variation,
         applied_hash = p_hash, applied_refs = refs
   where x.id = g.id;
  insert into public.audit_logs (workspace_id, actor_id, action, entity, entity_id, detail)
  values (g.workspace_id, me, 'ai_generation.applied', 'ai_generation', g.id::text,
          jsonb_build_object('variation', p_variation, 'hash', p_hash, 'target', p_target) || refs);
  perform pg_catalog.set_config('mos.ai_apply', '', true);
  return refs;
end $$;

-- ---------------------------------------------------------------------------
-- 10. Execution rights. Supabase grants EXECUTE on new functions to anon and
--     authenticated by default, so every function is revoked first and then
--     granted to exactly one role (or none).
-- ---------------------------------------------------------------------------
do $$
declare
  fn text;
  internal text[] := array[
    'public.protect_ai_marker()',
    'public.ai_is_manager_of(uuid, uuid)',
    'public.ai_flag_ids(jsonb)'
  ];
  service text[] := array[
    'public.ai_reserve(uuid, uuid, text, text, text, text, integer, bigint, jsonb, uuid)',
    'public.ai_settle(uuid, uuid, text, integer, integer, boolean, jsonb, jsonb, numeric, text, jsonb, text, jsonb)',
    'public.ai_save_edit(uuid, uuid, uuid, jsonb, jsonb, jsonb)'
  ];
  users text[] := array[
    'public.ai_acknowledge_flags(uuid, integer, text, text[])',
    'public.ai_apply_generation(uuid, integer, text, text, uuid, text, uuid, boolean)'
  ];
  r text;
begin
  foreach fn in array internal || service || users loop
    execute format('revoke all on function %s from public', fn);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke all on function %s from %I', fn, r);
      end if;
    end loop;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    foreach fn in array service loop
      execute format('grant execute on function %s to service_role', fn);
    end loop;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    foreach fn in array users loop
      execute format('grant execute on function %s to authenticated', fn);
    end loop;
  end if;
end $$;

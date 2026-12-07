-- MARKETING OS - Phase 5 (M1): Claude assistant foundation
-- Brand profile fields, AI settings (monthly token budget), the AI generation
-- log, atomic budget reservation/settlement and usage summaries.
--
-- Security model:
--  * ai_generations has NO insert/update/delete policies: nobody writes it directly.
--  * ai_reserve / ai_settle are callable by the server's service role only.
--    They re-validate the actor's membership and role; the actor id is never
--    taken from a browser request.
--  * ai_reject runs as the signed-in user and uses auth.uid(), never a parameter.
-- Rules mirror packages/shared/src/ai-model.ts and apps/api/src/ai/*.

-- ---------------------------------------------------------------------------
-- Brand profile: extra fields, one default profile per workspace, audit
-- ---------------------------------------------------------------------------
alter table public.brand_profiles
  add column if not exists products jsonb not null default '[]'::jsonb,
  add column if not exists approved_ctas jsonb not null default '[]'::jsonb,
  add column if not exists hashtags jsonb not null default '[]'::jsonb,
  add column if not exists is_default boolean not null default true,
  add column if not exists updated_by uuid references auth.users (id) on delete set null;

alter table public.brand_profiles
  add constraint brand_profiles_languages check (languages <@ array['en', 'ml']::text[] and cardinality(languages) >= 1),
  add constraint brand_profiles_lists check (
    jsonb_typeof(approved_facts) = 'array' and jsonb_typeof(prohibited_claims) = 'array'
    and jsonb_typeof(products) = 'array' and jsonb_typeof(approved_ctas) = 'array' and jsonb_typeof(hashtags) = 'array'
  );

create unique index if not exists brand_profiles_one_default on public.brand_profiles (workspace_id) where is_default;

create or replace function public.stamp_brand_profile()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.updated_by := auth.uid();
  if tg_op = 'UPDATE' and new.workspace_id is distinct from old.workspace_id then
    raise exception 'A brand profile cannot move between workspaces' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger brand_profiles_stamp before insert or update on public.brand_profiles
  for each row execute function public.stamp_brand_profile();

create or replace function public.audit_brand_profile()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_logs (workspace_id, actor_id, action, entity, entity_id, detail)
  values (coalesce(new.workspace_id, old.workspace_id), auth.uid(), 'brand_profile.' || lower(tg_op), 'brand_profile',
          coalesce(new.id, old.id)::text, '{}'::jsonb);
  return coalesce(new, old);
end $$;

create trigger brand_profiles_audit after insert or update or delete on public.brand_profiles
  for each row execute function public.audit_brand_profile();

-- ---------------------------------------------------------------------------
-- AI settings: the workspace's monthly token budget. Model pricing is NOT
-- stored here - it is server configuration that managers cannot change.
-- ---------------------------------------------------------------------------
create table public.ai_settings (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  monthly_token_budget bigint not null check (monthly_token_budget between 0 and 1000000000),
  updated_by uuid default auth.uid() references auth.users (id) on delete set null,
  updated_at timestamptz not null default clock_timestamp()
);

create or replace function public.stamp_ai_settings()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  new.updated_at := clock_timestamp();
  return new;
end $$;

create trigger ai_settings_stamp before insert or update on public.ai_settings
  for each row execute function public.stamp_ai_settings();

create or replace function public.audit_ai_settings()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    insert into public.audit_logs (workspace_id, actor_id, action, entity, entity_id, detail)
    values (new.workspace_id, auth.uid(), 'ai_settings.updated', 'ai_settings', new.workspace_id::text,
            jsonb_build_object('monthly_token_budget', new.monthly_token_budget,
                               'previous', case when tg_op = 'UPDATE' then old.monthly_token_budget end));
  end if;
  return new;
end $$;

create trigger ai_settings_audit after insert or update on public.ai_settings
  for each row execute function public.audit_ai_settings();

-- ---------------------------------------------------------------------------
-- AI generations: every request, its usage and what happened to the draft
-- ---------------------------------------------------------------------------
create table public.ai_generations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  feature text not null check (feature ~ '^[a-z][a-z_]{1,39}$'),
  status text not null default 'pending' check (status in ('pending', 'draft', 'applied', 'rejected', 'failed')),
  model text not null check (char_length(model) between 1 and 100),
  language text check (language in ('en', 'ml')),
  input_summary text not null default '' check (char_length(input_summary) <= 500),
  output jsonb,
  flags jsonb not null default '[]'::jsonb,
  reserved_tokens integer not null check (reserved_tokens > 0),
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  usage_uncertain boolean not null default false,
  cost_estimate numeric(14, 6),
  cost_currency text,
  pricing jsonb,
  error text check (char_length(error) <= 500),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  settled_at timestamptz,
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  review_note text check (char_length(review_note) <= 500)
);

create index ai_generations_workspace_idx on public.ai_generations (workspace_id, created_at desc);
create index ai_generations_pending_idx on public.ai_generations (workspace_id) where status = 'pending';

alter table public.ai_settings enable row level security;
alter table public.ai_generations enable row level security;

create policy ai_settings_select on public.ai_settings for select using (public.is_member(workspace_id));
create policy ai_settings_insert on public.ai_settings for insert with check (public.is_manager(workspace_id));
create policy ai_settings_update on public.ai_settings for update
  using (public.is_manager(workspace_id)) with check (public.is_manager(workspace_id));

-- Read only: your own generations, or all of them for managers. No write policies.
create policy ai_generations_select on public.ai_generations for select
  using (public.is_member(workspace_id) and (created_by = auth.uid() or public.is_manager(workspace_id)));

-- Tokens a generation counts against the budget. A timed-out request keeps its
-- whole reservation, because the provider may still have billed it.
create or replace function public.ai_charged_tokens(g public.ai_generations)
returns bigint language sql immutable as $$
  select case
    when g.status = 'pending' then 0
    when g.usage_uncertain then greatest(g.reserved_tokens, g.input_tokens + g.output_tokens)
    else g.input_tokens + g.output_tokens
  end::bigint;
$$;

-- The workspace's current budget month as [start, end), in its own time zone.
create or replace function public.ai_month_window(p_workspace uuid, out month_start timestamptz, out month_end timestamptz)
language sql stable security definer set search_path = public as $$
  select (date_trunc('month', now() at time zone w.timezone) at time zone w.timezone),
         ((date_trunc('month', now() at time zone w.timezone) + interval '1 month') at time zone w.timezone)
  from public.workspaces w where w.id = p_workspace;
$$;

create or replace function public.ai_can_use(p_workspace uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = p_workspace and m.user_id = p_user
      and m.role in ('super_admin', 'marketing_manager', 'content_creator', 'social_media_executive')
  );
$$;

-- ---------------------------------------------------------------------------
-- Reserve budget atomically. Service role only.
-- ---------------------------------------------------------------------------
create or replace function public.ai_reserve(
  p_workspace uuid,
  p_actor uuid,
  p_feature text,
  p_model text,
  p_language text,
  p_input_summary text,
  p_reserve integer,
  p_default_budget bigint
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  budget bigint;
  used bigint;
  held bigint;
  win record;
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

  -- One settings row per workspace; locking it serialises reservations.
  insert into public.ai_settings (workspace_id, monthly_token_budget)
  values (p_workspace, greatest(coalesce(p_default_budget, 0), 0))
  on conflict (workspace_id) do nothing;
  select monthly_token_budget into budget from public.ai_settings where workspace_id = p_workspace for update;

  -- Requests stuck for 10 minutes (e.g. the server restarted) are closed out
  -- cautiously: the reservation is kept as spent.
  with closed as (
    update public.ai_generations
       set status = 'failed', usage_uncertain = true, settled_at = clock_timestamp(),
           error = 'The request did not finish; its reserved tokens were kept as used.'
     where workspace_id = p_workspace and status = 'pending' and created_at < clock_timestamp() - interval '10 minutes'
    returning id, created_by, feature, reserved_tokens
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

  insert into public.ai_generations (workspace_id, feature, model, language, input_summary, reserved_tokens, created_by)
  values (p_workspace, p_feature, p_model, nullif(p_language, ''), left(coalesce(p_input_summary, ''), 500), p_reserve, p_actor)
  returning id into new_id;
  return new_id;
end $$;

-- ---------------------------------------------------------------------------
-- Settle a reservation with actual usage. Service role only; once per row.
-- ---------------------------------------------------------------------------
create or replace function public.ai_settle(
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
  p_error text
) returns void language plpgsql security definer set search_path = public as $$
declare
  g public.ai_generations;
begin
  if p_status not in ('draft', 'failed') then
    raise exception 'Invalid settlement status' using errcode = '22023';
  end if;
  select * into g from public.ai_generations where id = p_generation for update;
  if not found or g.workspace_id <> p_workspace then
    raise exception 'Generation not found' using errcode = 'P0002';
  end if;
  if g.status <> 'pending' then
    raise exception 'This generation has already been settled' using errcode = '22023';
  end if;
  update public.ai_generations
     set status = p_status,
         input_tokens = greatest(coalesce(p_input_tokens, 0), 0),
         output_tokens = greatest(coalesce(p_output_tokens, 0), 0),
         usage_uncertain = coalesce(p_usage_uncertain, false),
         output = case when p_status = 'draft' then p_output end,
         flags = coalesce(p_flags, '[]'::jsonb),
         cost_estimate = p_cost,
         cost_currency = p_currency,
         pricing = p_pricing,
         error = left(p_error, 500),
         settled_at = clock_timestamp()
   where id = p_generation;
  insert into public.audit_logs (workspace_id, actor_id, action, entity, entity_id, detail)
  values (g.workspace_id, g.created_by, 'ai_generation.' || p_status, 'ai_generation', g.id::text,
          jsonb_build_object('feature', g.feature, 'model', g.model,
                             'tokens', greatest(coalesce(p_input_tokens, 0), 0) + greatest(coalesce(p_output_tokens, 0), 0),
                             'uncertain', coalesce(p_usage_uncertain, false)));
end $$;

-- ---------------------------------------------------------------------------
-- Reject a draft. Runs as the signed-in user; the actor is auth.uid().
-- ---------------------------------------------------------------------------
create or replace function public.ai_reject(p_generation uuid, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare
  g public.ai_generations;
  me uuid := auth.uid();
begin
  select * into g from public.ai_generations where id = p_generation for update;
  if not found or not public.is_member(g.workspace_id) then
    raise exception 'Generation not found' using errcode = 'P0002';
  end if;
  if not (public.is_manager(g.workspace_id) or (g.created_by = me and public.ai_can_use(g.workspace_id, me))) then
    raise exception 'Only the person who generated this, or a manager, can reject it' using errcode = '42501';
  end if;
  if g.status <> 'draft' then
    raise exception 'Only drafts can be rejected' using errcode = '22023';
  end if;
  update public.ai_generations
     set status = 'rejected', reviewed_by = me, reviewed_at = clock_timestamp(), review_note = left(coalesce(p_note, ''), 500)
   where id = p_generation;
  insert into public.audit_logs (workspace_id, actor_id, action, entity, entity_id, detail)
  values (g.workspace_id, me, 'ai_generation.rejected', 'ai_generation', g.id::text, jsonb_build_object('feature', g.feature));
end $$;

-- ---------------------------------------------------------------------------
-- Budget and usage summaries (aggregates only)
-- ---------------------------------------------------------------------------
create or replace function public.ai_budget(p_workspace uuid, p_default_budget bigint)
returns table (monthly_token_budget bigint, used_tokens bigint, reserved_tokens bigint)
language plpgsql stable security definer set search_path = public as $$
declare
  win record;
begin
  if not public.is_member(p_workspace) then
    raise exception 'Not a member of this workspace' using errcode = '42501';
  end if;
  select * into win from public.ai_month_window(p_workspace);
  return query
  select coalesce((select s.monthly_token_budget from public.ai_settings s where s.workspace_id = p_workspace), greatest(p_default_budget, 0)),
         coalesce((select sum(public.ai_charged_tokens(g)) from public.ai_generations g
                    where g.workspace_id = p_workspace and g.status <> 'pending'
                      and g.created_at >= win.month_start and g.created_at < win.month_end), 0)::bigint,
         coalesce((select sum(g.reserved_tokens) from public.ai_generations g
                    where g.workspace_id = p_workspace and g.status = 'pending'), 0)::bigint;
end $$;

create or replace function public.ai_usage_summary(p_workspace uuid)
returns table (
  user_id uuid, feature text, model text, requests bigint, failed bigint,
  input_tokens bigint, output_tokens bigint, cost_estimate numeric, currency text
) language plpgsql stable security definer set search_path = public as $$
declare
  win record;
begin
  if not public.is_manager(p_workspace) then
    raise exception 'Only managers can view AI usage' using errcode = '42501';
  end if;
  select * into win from public.ai_month_window(p_workspace);
  return query
  select g.created_by, g.feature, g.model, count(*), count(*) filter (where g.status = 'failed'),
         sum(case when g.usage_uncertain then greatest(g.reserved_tokens, g.input_tokens + g.output_tokens) else g.input_tokens end)::bigint,
         sum(g.output_tokens)::bigint,
         sum(g.cost_estimate), max(g.cost_currency)
  from public.ai_generations g
  where g.workspace_id = p_workspace and g.status <> 'pending'
    and g.created_at >= win.month_start and g.created_at < win.month_end
  group by g.created_by, g.feature, g.model;
end $$;

-- ---------------------------------------------------------------------------
-- Execution rights: ledger functions belong to the server's service role only.
-- ---------------------------------------------------------------------------
revoke all on function public.ai_reserve(uuid, uuid, text, text, text, text, integer, bigint) from public;
revoke all on function public.ai_settle(uuid, uuid, text, integer, integer, boolean, jsonb, jsonb, numeric, text, jsonb, text) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.ai_reserve(uuid, uuid, text, text, text, text, integer, bigint) to service_role';
    execute 'grant execute on function public.ai_settle(uuid, uuid, text, integer, integer, boolean, jsonb, jsonb, numeric, text, jsonb, text) to service_role';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.ai_reserve(uuid, uuid, text, text, text, text, integer, bigint) from authenticated';
    execute 'revoke all on function public.ai_settle(uuid, uuid, text, integer, integer, boolean, jsonb, jsonb, numeric, text, jsonb, text) from authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.ai_reserve(uuid, uuid, text, text, text, text, integer, bigint) from anon';
    execute 'revoke all on function public.ai_settle(uuid, uuid, text, integer, integer, boolean, jsonb, jsonb, numeric, text, jsonb, text) from anon';
  end if;
end $$;

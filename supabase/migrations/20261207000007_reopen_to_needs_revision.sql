-- MARKETING OS - "Reopen for changes" now sends approved content back for
-- revision: Approved -> Needs Revision (managers only, note required, revision
-- count +1, owner notified with the note). Approved -> In Production is no
-- longer allowed. Additive: replaces the Phase 3 trigger function with the same
-- body except the reopen pair. The trigger itself and all other rules are
-- unchanged; it creates no tasks.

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
      ('approved', 'scheduled'), ('approved', 'needs_revision'),
      ('scheduled', 'approved'), ('scheduled', 'published'), ('scheduled', 'failed'),
      ('failed', 'scheduled'), ('failed', 'approved')
    );
    if not allowed then
      raise exception 'Invalid status change from % to %', old.status, new.status using errcode = '22023';
    end if;

    kind := case
      when old.status = 'submitted' then 'review'
      when old.status = 'approved' and new.status = 'needs_revision' then 'reopen'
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

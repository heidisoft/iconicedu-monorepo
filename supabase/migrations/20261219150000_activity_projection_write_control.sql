-- Avoid creating a new tuple version when an activity projection is replayed
-- with exactly the same user-visible state. The projector remains allowed to
-- update a deduplicated row when its semantic content actually changes.

create or replace function public.upsert_activity_feed_projection(p_row jsonb)
returns table(item_id uuid, write_action text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.activity_feed_items;
begin
  v_row := pg_catalog.jsonb_populate_record(null::public.activity_feed_items, p_row);

  if v_row.org_id is null
     or v_row.recipient_profile_id is null
     or v_row.source_event_id is null
     or v_row.kind is null
     or v_row.occurred_at is null
     or v_row.tab_key is null
     or v_row.audience is null
     or v_row.verb is null
     or v_row.content is null then
    raise exception 'invalid activity feed projection';
  end if;

  if v_row.dedupe_key is not null then
    return query
    with written as (
      insert into public.activity_feed_items as current (
        org_id, recipient_profile_id, source_event_id, dedupe_key, kind,
        occurred_at, tab_key, audience, verb, actor_profile_id, refs, content,
        summary, preview, action_button, expanded_content, importance, is_read,
        read_at, metadata, created_at, created_by, updated_at, updated_by
      ) values (
        v_row.org_id, v_row.recipient_profile_id, v_row.source_event_id,
        v_row.dedupe_key, v_row.kind, v_row.occurred_at, v_row.tab_key,
        v_row.audience, v_row.verb, v_row.actor_profile_id, v_row.refs,
        v_row.content, v_row.summary, v_row.preview, v_row.action_button,
        v_row.expanded_content, v_row.importance, v_row.is_read, v_row.read_at,
        v_row.metadata, coalesce(v_row.created_at, now()), v_row.created_by,
        coalesce(v_row.updated_at, now()), v_row.updated_by
      )
      on conflict (recipient_profile_id, dedupe_key) do update set
        org_id = excluded.org_id,
        source_event_id = excluded.source_event_id,
        kind = excluded.kind,
        occurred_at = excluded.occurred_at,
        tab_key = excluded.tab_key,
        audience = excluded.audience,
        verb = excluded.verb,
        actor_profile_id = excluded.actor_profile_id,
        refs = excluded.refs,
        content = excluded.content,
        summary = excluded.summary,
        preview = excluded.preview,
        action_button = excluded.action_button,
        expanded_content = excluded.expanded_content,
        importance = excluded.importance,
        is_read = excluded.is_read,
        read_at = excluded.read_at,
        metadata = excluded.metadata,
        updated_at = excluded.updated_at,
        updated_by = excluded.updated_by
      where row(
        current.org_id, current.source_event_id, current.kind,
        current.occurred_at, current.tab_key, current.audience, current.verb,
        current.actor_profile_id, current.refs, current.content, current.summary,
        current.preview, current.action_button, current.expanded_content,
        current.importance, current.metadata - 'systemMarkedRead'
      ) is distinct from row(
        excluded.org_id, excluded.source_event_id, excluded.kind,
        excluded.occurred_at, excluded.tab_key, excluded.audience, excluded.verb,
        excluded.actor_profile_id, excluded.refs, excluded.content, excluded.summary,
        excluded.preview, excluded.action_button, excluded.expanded_content,
        excluded.importance, excluded.metadata - 'systemMarkedRead'
      )
      returning current.id, case when xmax = 0 then 'inserted' else 'updated' end as write_action
    )
    select written.id, written.write_action from written;
    if not found then
    return query
    select current.id, 'unchanged'::text
      from public.activity_feed_items current
     where current.recipient_profile_id = v_row.recipient_profile_id
       and current.dedupe_key = v_row.dedupe_key
     limit 1;
    end if;
  else
    return query
    with written as (
      insert into public.activity_feed_items as current (
        org_id, recipient_profile_id, source_event_id, dedupe_key, kind,
        occurred_at, tab_key, audience, verb, actor_profile_id, refs, content,
        summary, preview, action_button, expanded_content, importance, is_read,
        read_at, metadata, created_at, created_by, updated_at, updated_by
      ) values (
        v_row.org_id, v_row.recipient_profile_id, v_row.source_event_id,
        null, v_row.kind, v_row.occurred_at, v_row.tab_key, v_row.audience,
        v_row.verb, v_row.actor_profile_id, v_row.refs, v_row.content,
        v_row.summary, v_row.preview, v_row.action_button,
        v_row.expanded_content, v_row.importance, v_row.is_read, v_row.read_at,
        v_row.metadata, coalesce(v_row.created_at, now()), v_row.created_by,
        coalesce(v_row.updated_at, now()), v_row.updated_by
      )
      on conflict (recipient_profile_id, source_event_id) do update set
        org_id = excluded.org_id,
        kind = excluded.kind,
        occurred_at = excluded.occurred_at,
        tab_key = excluded.tab_key,
        audience = excluded.audience,
        verb = excluded.verb,
        actor_profile_id = excluded.actor_profile_id,
        refs = excluded.refs,
        content = excluded.content,
        summary = excluded.summary,
        preview = excluded.preview,
        action_button = excluded.action_button,
        expanded_content = excluded.expanded_content,
        importance = excluded.importance,
        is_read = excluded.is_read,
        read_at = excluded.read_at,
        metadata = excluded.metadata,
        updated_at = excluded.updated_at,
        updated_by = excluded.updated_by
      where row(
        current.org_id, current.kind, current.occurred_at, current.tab_key,
        current.audience, current.verb, current.actor_profile_id, current.refs,
        current.content, current.summary, current.preview, current.action_button,
        current.expanded_content, current.importance, current.metadata - 'systemMarkedRead'
      ) is distinct from row(
        excluded.org_id, excluded.kind, excluded.occurred_at, excluded.tab_key,
        excluded.audience, excluded.verb, excluded.actor_profile_id, excluded.refs,
        excluded.content, excluded.summary, excluded.preview, excluded.action_button,
        excluded.expanded_content, excluded.importance, excluded.metadata - 'systemMarkedRead'
      )
      returning current.id, case when xmax = 0 then 'inserted' else 'updated' end as write_action
    )
    select written.id, written.write_action from written;
    if not found then
    return query
    select current.id, 'unchanged'::text
      from public.activity_feed_items current
     where current.recipient_profile_id = v_row.recipient_profile_id
       and current.source_event_id = v_row.source_event_id
     limit 1;
    end if;
  end if;
end;
$$;

comment on function public.upsert_activity_feed_projection(jsonb) is
  'Upserts a projected activity row and skips unchanged conflict updates to avoid tuple churn.';

revoke all on function public.upsert_activity_feed_projection(jsonb)
  from public, anon, authenticated;
grant execute on function public.upsert_activity_feed_projection(jsonb)
  to service_role;

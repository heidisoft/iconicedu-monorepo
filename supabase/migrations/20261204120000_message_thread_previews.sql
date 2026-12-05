-- Thread previews: the newest replies of many threads in one query.
--
-- Opening a conversation used to cost one /messages/thread request per visible
-- thread (each repeating its own payload, reaction and permission lookups),
-- loaded after the parent list had already rendered. This function returns the
-- newest `p_per_parent` replies for every parent message on a page in a single
-- round trip, so the API can embed them in the parent response.
--
-- SECURITY INVOKER: the caller's messages RLS still decides which rows come
-- back. Audience filtering that lives in the API runs after this, so callers
-- over-fetch slightly and trim.

-- Each reply lookup reads one thread's newest rows in index order instead of
-- sorting every reply of that thread.
create index if not exists messages_thread_parent_recent_idx
  on public.messages (thread_parent_id, created_at desc)
  where deleted_at is null and thread_parent_id is not null;

create index if not exists messages_thread_recent_idx
  on public.messages (thread_id, created_at desc)
  where deleted_at is null and thread_id is not null;

create or replace function public.get_message_thread_previews(
  p_org_id uuid,
  p_channel_id uuid,
  p_parent_message_ids uuid[],
  p_per_parent integer default 2
)
returns setof public.messages
language sql
stable
security invoker
set search_path = ''
as $$
  with limits as (
    select least(greatest(coalesce(p_per_parent, 2), 1), 10) as per_parent
  ),
  parents as (
    select distinct parent_id
    from unnest(coalesce(p_parent_message_ids, '{}'::uuid[])) as parent(parent_id)
    limit 100
  )
  select m.*
  from parents p
  cross join limits l
  cross join lateral (
    -- Replies point at their parent through thread_parent_id, thread_id, or
    -- both (older rows carry only one), so take the newest of each and merge.
    select picked.id
    from (
      (
        select r.id, r.created_at
        from public.messages r
        where r.thread_parent_id = p.parent_id
          and r.org_id = p_org_id
          and r.channel_id = p_channel_id
          and r.deleted_at is null
          and r.id <> p.parent_id
        order by r.created_at desc
        limit l.per_parent
      )
      union
      (
        select r.id, r.created_at
        from public.threads t
        join public.messages r on r.thread_id = t.id
        where t.parent_message_id = p.parent_id
          and t.org_id = p_org_id
          and r.org_id = p_org_id
          and r.channel_id = p_channel_id
          and r.deleted_at is null
          and r.id <> p.parent_id
        order by r.created_at desc
        limit l.per_parent
      )
    ) picked
    order by picked.created_at desc
    limit l.per_parent
  ) newest
  join public.messages m on m.id = newest.id;
$$;

revoke all on function public.get_message_thread_previews(uuid, uuid, uuid[], integer)
  from public, anon;
grant execute on function public.get_message_thread_previews(uuid, uuid, uuid[], integer)
  to authenticated;

comment on function public.get_message_thread_previews(uuid, uuid, uuid[], integer) is
  'Newest replies (up to p_per_parent, max 10) for each parent message, for thread previews. Runs with the caller''s RLS.';

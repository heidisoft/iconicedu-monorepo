-- Dedicated staff hear first (ADR-029, phase 3).
--
-- * A new support question is owned from the start by its family's lead, or the first of the
--   team who can answer. With nothing assigned, tracking works as it did.
-- * Who is told is decided by apps/api (dedicated-recipients.ts), which knows every
--   permission. The database knows only the messaging and support ones.

-- The families these people belong to: a parent's own, and every family of a student.
-- Nobody else, such as a tutor, has one.
create or replace function public.profile_family_ids(_org_id uuid, _profile_ids uuid[])
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(distinct f.id order by f.id), '{}')
    from public.profiles p
    join public.family_links l
      on l.org_id = p.org_id and l.deleted_at is null
     and ((p.kind = 'guardian' and l.guardian_account_id = p.account_id)
          or (p.kind = 'child' and l.child_account_id = p.account_id))
    join public.families f on f.id = l.family_id and f.org_id = p.org_id and f.deleted_at is null
   where p.org_id = _org_id and p.id = any(_profile_ids) and p.deleted_at is null;
$$;

-- Who owns a new question. Someone in two families has an owner only when both would choose
-- the same person, so neither family's staff takes the other's. Never the person asking.
create or replace function public.dedicated_support_owner(_org_id uuid, _requester_profile_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  with families as (
    select unnest(public.profile_family_ids(_org_id, array[_requester_profile_id])) as id
  ), first_able as (
    select distinct on (s.family_id) s.family_id, s.staff_profile_id
      from public.dedicated_staff(_org_id, null, (select array_agg(id) from families))
           with ordinality as s(staff_profile_id, role, learning_space_id, family_id, place)
      join public.profiles p on p.id = s.staff_profile_id
      join public.accounts a on a.id = p.account_id
     where public.has_org_permission_for_user(_org_id, a.auth_user_id, 'support.answer')
       and a.id is distinct from
           (select account_id from public.profiles where id = _requester_profile_id)
     order by s.family_id, s.place
  )
  select (array_agg(staff_profile_id))[1]
    from first_able
  having count(distinct staff_profile_id) = 1
     and count(*) = (select count(*) from families);
$$;

-- Everyone in the families one staff member looks after, for their part of the support queue.
create or replace function public.assigned_family_profile_ids(_org_id uuid, _account_id uuid)
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(distinct p.id), '{}')
    from public.staff_assignments s
    join public.profiles me on me.id = s.staff_profile_id and me.account_id = _account_id
    join public.families f on f.id = s.family_id and f.deleted_at is null
    join public.family_links l on l.family_id = f.id and l.deleted_at is null
    join public.profiles p
      on p.org_id = _org_id
     and ((p.kind = 'guardian' and p.account_id = l.guardian_account_id)
          or (p.kind = 'child' and p.account_id = l.child_account_id))
   where s.org_id = _org_id and s.ended_at is null;
$$;

revoke all on function public.profile_family_ids(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.dedicated_support_owner(uuid, uuid) from public, anon, authenticated;
revoke all on function public.assigned_family_profile_ids(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.profile_family_ids(uuid, uuid[]) to service_role;
grant execute on function public.dedicated_support_owner(uuid, uuid) to service_role;
grant execute on function public.assigned_family_profile_ids(uuid, uuid) to service_role;

-- As in 20261226200000_support_requests.sql, except that a new request gets its owner.
create or replace function public.support_track_message(p_message_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  m record;
  ch record;
  req public.support_requests;
  v_next uuid;
  v_requester uuid;
  v_owner uuid;
  v_unowned boolean := false;
  v_status public.support_request_status;
  v_reopen_days constant integer := 14;
begin
  select id, org_id, channel_id, sender_profile_id, thread_parent_id, created_at
    into m
    from public.messages
   where id = p_message_id;
  if m.id is null then
    return null;
  end if;

  select id, purpose, created_by_profile_id into ch from public.channels where id = m.channel_id;
  if ch.purpose is distinct from 'support' and ch.purpose is distinct from 'chass-requests' then
    return null;
  end if;

  select r.* into req
    from public.support_request_messages srm
    join public.support_requests r on r.id = srm.request_id
   where srm.message_id = m.id;
  if req.id is not null then
    return req.id;
  end if;

  if ch.purpose = 'chass-requests' then
    select * into req from public.support_requests
     where channel_id = ch.id
     order by created_at desc
     limit 1;
  elsif m.thread_parent_id is not null then
    -- A reply belongs to its question; a question tracked before its replies always is.
    perform public.support_track_message(m.thread_parent_id);
    select r.* into req
      from public.support_request_messages srm
      join public.support_requests r on r.id = srm.request_id
     where srm.message_id = m.thread_parent_id;
    -- Follow the question to its latest continuation.
    while req.id is not null loop
      select id into v_next from public.support_requests
       where continued_from_request_id = req.id
       order by created_at desc
       limit 1;
      exit when v_next is null;
      select * into req from public.support_requests where id = v_next;
    end loop;
  else
    -- A follow-up sent before anyone answers joins the waiting question.
    select * into req from public.support_requests
     where channel_id = ch.id
       and requester_profile_id = m.sender_profile_id
       and status = 'new'
       and first_response_at is null
     order by created_at desc
     limit 1;
  end if;

  if req.id is null then
    v_requester := case
      when ch.purpose = 'chass-requests' then coalesce(ch.created_by_profile_id, m.sender_profile_id)
      else m.sender_profile_id
    end;
    insert into public.support_requests (
      org_id, channel_id, root_message_id, requester_profile_id, category, created_at, updated_at
    ) values (
      m.org_id, ch.id, m.id, v_requester,
      case when ch.purpose = 'chass-requests' then 'class_request' else 'general' end,
      m.created_at, m.created_at
    )
    returning * into req;
    insert into public.support_request_events (org_id, request_id, actor_profile_id, kind, to_value, created_at)
    values (m.org_id, req.id, m.sender_profile_id, 'created', 'new', m.created_at);
    v_unowned := true;
  elsif req.status = 'resolved' and m.sender_profile_id = req.requester_profile_id then
    if req.resolved_at >= m.created_at - make_interval(days => v_reopen_days) then
      update public.support_requests
         set status = 'open', resolved_at = null, updated_at = greatest(updated_at, m.created_at)
       where id = req.id;
      insert into public.support_request_events (
        org_id, request_id, actor_profile_id, kind, from_value, to_value, created_at
      ) values (m.org_id, req.id, m.sender_profile_id, 'status', 'resolved', 'open', m.created_at);
      select * into req from public.support_requests where id = req.id;
    else
      insert into public.support_requests (
        org_id, channel_id, root_message_id, requester_profile_id, category, priority,
        assignee_profile_id, continued_from_request_id, created_at, updated_at
      ) values (
        m.org_id, ch.id, m.id, req.requester_profile_id, req.category, req.priority,
        req.assignee_profile_id, req.id, m.created_at, m.created_at
      )
      returning * into req;
      insert into public.support_request_events (
        org_id, request_id, actor_profile_id, kind, from_value, to_value, created_at
      ) values (
        m.org_id, req.id, m.sender_profile_id, 'continued', req.continued_from_request_id::text,
        'new', m.created_at
      );
      v_unowned := req.assignee_profile_id is null and req.category <> 'confidential';
    end if;
  end if;

  -- Dedicated staff (ADR-029): the family's own lead owns it from the start. A confidential
  -- question may be about them, so it never goes to them.
  if v_unowned then
    v_owner := public.dedicated_support_owner(m.org_id, req.requester_profile_id);
    if v_owner is not null then
      update public.support_requests set assignee_profile_id = v_owner where id = req.id
      returning * into req;
      -- Just after it was asked, so its history reads in order.
      insert into public.support_request_events (org_id, request_id, kind, to_value, created_at)
      values (m.org_id, req.id, 'assigned', v_owner::text, m.created_at + interval '1 microsecond');
    end if;
  end if;

  insert into public.support_request_messages (message_id, request_id, org_id)
  values (m.id, req.id, m.org_id);

  if m.sender_profile_id = req.requester_profile_id then
    v_status := case when req.status = 'waiting' then 'open' else req.status end;
    update public.support_requests
       set last_requester_message_at = greatest(last_requester_message_at, m.created_at),
           status = v_status,
           updated_at = greatest(updated_at, m.created_at)
     where id = req.id;
  else
    -- Anyone else in a support conversation answers it.
    v_status := case when req.status in ('new', 'open') then 'waiting' else req.status end;
    update public.support_requests
       set first_response_at = coalesce(first_response_at, m.created_at),
           last_staff_message_at = greatest(last_staff_message_at, m.created_at),
           status = v_status,
           updated_at = greatest(updated_at, m.created_at)
     where id = req.id;
  end if;
  if v_status <> req.status then
    insert into public.support_request_events (
      org_id, request_id, actor_profile_id, kind, from_value, to_value, created_at
    ) values (m.org_id, req.id, m.sender_profile_id, 'status', req.status::text, v_status::text, m.created_at);
  end if;

  return req.id;
end;
$$;
revoke all on function public.support_track_message(uuid) from public, anon, authenticated;
grant execute on function public.support_track_message(uuid) to service_role;

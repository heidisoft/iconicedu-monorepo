-- ADR-043 §4: a case the app opens for someone, such as a tutor's rate in a currency with no
-- range. It is an ordinary support question that starts in its own category, so the team
-- the category is sent to hears about it from the start.

alter table public.messages
  add column support_category text
    constraint messages_support_category_check
    check (support_category is null or support_category in ('tutor_pay', 'billing'));
comment on column public.messages.support_category is
  'Set when the app asks support something for the sender. Used once, to open its request in that category or join the one still open.';

-- As in 20261227030000_staff_cover_and_handover.sql, except for messages with a category.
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
  v_unowned boolean := false;
  v_status public.support_request_status;
  v_reopen_days constant integer := 14;
begin
  select id, org_id, channel_id, sender_profile_id, thread_parent_id, created_at, is_confidential,
         support_category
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
  elsif m.support_category is not null then
    -- A case opened for them joins the one still open in its category, answered or not.
    select * into req from public.support_requests
     where channel_id = ch.id
       and requester_profile_id = m.sender_profile_id
       and category = m.support_category
       and status <> 'resolved'
     order by created_at desc
     limit 1;
  else
    -- A follow-up sent before anyone answers joins the waiting question. One marked
    -- confidential never joins an ordinary question, which more people can read.
    select * into req from public.support_requests
     where channel_id = ch.id
       and requester_profile_id = m.sender_profile_id
       and status = 'new'
       and first_response_at is null
       and (not m.is_confidential or category = 'confidential')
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
      case
        when ch.purpose = 'chass-requests' then 'class_request'
        when m.is_confidential then 'confidential'
        else coalesce(m.support_category, 'general')
      end,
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
      v_unowned := req.assignee_profile_id is not null
        and not public.is_available_org_staff(m.org_id, req.assignee_profile_id);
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
      v_unowned := req.assignee_profile_id is null
        or not public.is_available_org_staff(m.org_id, req.assignee_profile_id);
    end if;
  end if;

  -- Dedicated staff (ADR-029): the family's own lead owns it from the start, or whoever
  -- covers for them. Just after it was asked, so its history reads in order.
  if v_unowned then
    req := public.support_route_request(req.id, m.created_at + interval '1 microsecond');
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

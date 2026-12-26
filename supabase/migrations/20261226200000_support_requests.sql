-- The support queue (ADR-028 §9, TASK-029 and TASK-030).
--
-- A requester keeps a normal chat in the support channel; staff get a queue. Each question
-- is a support_requests row, holding its status, owner, category and response times.
-- Internal notes live in their own table, never as messages, so no audience setting can
-- show them to the requester.
--
-- Messages are linked to their request in support_request_messages by one function,
-- support_track_message(), which runs from a trigger for new messages and replayed the
-- existing ones below, so old and new questions follow the same rules:
--
--   a requester's new question               a new request ('new')
--   a follow-up before anyone answers        joins that request
--   a staff reply                            'waiting' on the requester
--   the requester's reply                    'open' again
--   a reply within 14 days of resolving      reopens it
--   a reply after that                       a new request, linked to the old one
--
-- Class request channels (chass-requests) are one request each, in the class_request
-- category (TASK-035).
--
-- Who may read support messages now follows the request, not the list of staff saved on
-- each message: the requester, and holders of support.answer at the time of reading.
-- Confidential requests also need support.confidential, which only the Owner holds by
-- default. Admins no longer read support by role: an organization ticks Answer support
-- questions for its Admin role if it wants them to.

-- builtin-role-defaults:begin
alter table public.builtin_role_default_permissions
  drop constraint builtin_role_default_permissions_permission_check;
alter table public.builtin_role_default_permissions
  add constraint builtin_role_default_permissions_permission_check
  check (
    permission in (
      'channels.announce',
      'messages.view',
      'messages.audit',
      'messages.post',
      'messages.moderate',
      'messages.review',
      'support.answer',
      'support.confidential',
      'sessions.host'
    )
  );

delete from public.builtin_role_default_permissions;
insert into public.builtin_role_default_permissions (role_key, permission) values
  ('owner', 'channels.announce'),
  ('owner', 'messages.view'),
  ('owner', 'messages.audit'),
  ('owner', 'messages.post'),
  ('owner', 'messages.moderate'),
  ('owner', 'messages.review'),
  ('owner', 'support.answer'),
  ('owner', 'support.confidential'),
  ('owner', 'sessions.host'),
  ('admin', 'channels.announce'),
  ('admin', 'messages.post'),
  ('admin', 'messages.moderate'),
  ('admin', 'messages.review'),
  ('admin', 'sessions.host'),
  ('staff', 'channels.announce'),
  ('staff', 'messages.view'),
  ('staff', 'messages.audit'),
  ('staff', 'messages.post'),
  ('staff', 'messages.moderate'),
  ('staff', 'messages.review'),
  ('staff', 'support.answer'),
  ('staff', 'sessions.host');
-- builtin-role-defaults:end

create type public.support_request_status as enum ('new', 'open', 'waiting', 'resolved');
create type public.support_request_priority as enum ('low', 'normal', 'high', 'urgent');

create table public.support_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  channel_id uuid not null references public.channels (id) on delete cascade,
  -- The message that opened it; a thread root, or a reply that continued an old request.
  root_message_id uuid references public.messages (id) on delete set null,
  requester_profile_id uuid not null references public.profiles (id) on delete cascade,
  status public.support_request_status not null default 'new',
  category text not null default 'general',
  priority public.support_request_priority not null default 'normal',
  assignee_profile_id uuid references public.profiles (id) on delete set null,
  continued_from_request_id uuid references public.support_requests (id) on delete set null,
  first_response_at timestamptz,
  last_requester_message_at timestamptz,
  last_staff_message_at timestamptz,
  resolved_at timestamptz,
  -- When everyone was reminded that nobody had answered in time; once per request.
  overdue_notified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint support_requests_category_check check (
    category in (
      'general', 'billing', 'scheduling', 'classes', 'technical', 'class_request',
      'confidential'
    )
  ),
  constraint support_requests_resolved_check check ((status = 'resolved') = (resolved_at is not null))
);
comment on table public.support_requests is
  'One support question and its handling (ADR-028 §9). Read and written by the API only.';
create unique index support_requests_root_idx on public.support_requests (root_message_id)
  where root_message_id is not null;
create index support_requests_queue_idx on public.support_requests (org_id, status, created_at desc);
create index support_requests_assignee_idx on public.support_requests (assignee_profile_id)
  where assignee_profile_id is not null;
create index support_requests_requester_idx on public.support_requests (requester_profile_id);
create index support_requests_channel_idx on public.support_requests (channel_id, created_at desc);
create index support_requests_unanswered_idx on public.support_requests (created_at)
  where first_response_at is null and overdue_notified_at is null and status <> 'resolved';
create index support_requests_continued_idx on public.support_requests (continued_from_request_id)
  where continued_from_request_id is not null;

create table public.support_request_messages (
  message_id uuid primary key references public.messages (id) on delete cascade,
  request_id uuid not null references public.support_requests (id) on delete cascade,
  org_id uuid not null references public.orgs (id) on delete cascade
);
comment on table public.support_request_messages is
  'Which request each support message belongs to. Written by support_track_message().';
create index support_request_messages_request_idx on public.support_request_messages (request_id);

create table public.support_request_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  request_id uuid not null references public.support_requests (id) on delete cascade,
  -- Null when the system acted (the backfill, or the 14-day rule).
  actor_profile_id uuid references public.profiles (id) on delete set null,
  kind text not null,
  from_value text,
  to_value text,
  created_at timestamptz not null default now(),
  constraint support_request_events_kind_check check (
    kind in ('created', 'continued', 'status', 'assigned', 'category', 'priority', 'note')
  )
);
comment on table public.support_request_events is
  'What happened to a support request, for its history and response times. Append only.';
create index support_request_events_request_idx on public.support_request_events (request_id, created_at);

create table public.support_request_notes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  request_id uuid not null references public.support_requests (id) on delete cascade,
  author_profile_id uuid references public.profiles (id) on delete set null,
  body text not null,
  created_at timestamptz not null default now(),
  constraint support_request_notes_body_check check (char_length(btrim(body)) between 1 and 4000)
);
comment on table public.support_request_notes is
  'Internal notes on a support request. Never messages, and never sent to the requester.';
create index support_request_notes_request_idx on public.support_request_notes (request_id, created_at);

create table public.support_request_followers (
  request_id uuid not null references public.support_requests (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  org_id uuid not null references public.orgs (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (request_id, profile_id)
);
comment on table public.support_request_followers is
  'Staff who asked to hear about a request they are not assigned to.';
create index support_request_followers_profile_idx on public.support_request_followers (profile_id);

alter table public.support_requests enable row level security;
alter table public.support_request_messages enable row level security;
alter table public.support_request_events enable row level security;
alter table public.support_request_notes enable row level security;
alter table public.support_request_followers enable row level security;
revoke all on public.support_requests from anon, authenticated;
revoke all on public.support_request_messages from anon, authenticated;
revoke all on public.support_request_events from anon, authenticated;
revoke all on public.support_request_notes from anon, authenticated;
revoke all on public.support_request_followers from anon, authenticated;
grant select, insert, update on public.support_requests to service_role;
grant select, insert, delete on public.support_request_messages to service_role;
grant select, insert on public.support_request_events to service_role;
grant select, insert on public.support_request_notes to service_role;
grant select, insert, delete on public.support_request_followers to service_role;

-- Links one message to its request and moves the request along. Safe to call twice.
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

create or replace function public.track_support_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.support_track_message(new.id);
  return null;
end;
$$;
revoke all on function public.track_support_message() from public, anon, authenticated;

create trigger messages_track_support
  after insert on public.messages
  for each row execute function public.track_support_message();

-- Staff actions, each with its history in the same transaction. The API checks who may act.
-- p_changes keys: assigneeProfileId (uuid or null), category, priority, status.
create or replace function public.update_support_request(
  p_request_id uuid,
  p_actor_profile_id uuid,
  p_changes jsonb
)
returns public.support_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  req public.support_requests;
  v_assignee uuid;
  v_status public.support_request_status;
  v_priority public.support_request_priority;
begin
  select * into req from public.support_requests where id = p_request_id for update;
  if req.id is null then
    return null;
  end if;

  if p_changes ? 'assigneeProfileId' then
    v_assignee := nullif(p_changes ->> 'assigneeProfileId', '')::uuid;
    if v_assignee is distinct from req.assignee_profile_id then
      update public.support_requests set assignee_profile_id = v_assignee, updated_at = now()
       where id = req.id;
      insert into public.support_request_events (org_id, request_id, actor_profile_id, kind, from_value, to_value)
      values (req.org_id, req.id, p_actor_profile_id, 'assigned', req.assignee_profile_id::text, v_assignee::text);
    end if;
  end if;

  if p_changes ? 'category' and (p_changes ->> 'category') is distinct from req.category then
    update public.support_requests set category = p_changes ->> 'category', updated_at = now()
     where id = req.id;
    insert into public.support_request_events (org_id, request_id, actor_profile_id, kind, from_value, to_value)
    values (req.org_id, req.id, p_actor_profile_id, 'category', req.category, p_changes ->> 'category');
  end if;

  if p_changes ? 'priority' then
    v_priority := (p_changes ->> 'priority')::public.support_request_priority;
    if v_priority is distinct from req.priority then
      update public.support_requests set priority = v_priority, updated_at = now() where id = req.id;
      insert into public.support_request_events (org_id, request_id, actor_profile_id, kind, from_value, to_value)
      values (req.org_id, req.id, p_actor_profile_id, 'priority', req.priority::text, v_priority::text);
    end if;
  end if;

  if p_changes ? 'status' then
    v_status := (p_changes ->> 'status')::public.support_request_status;
    if v_status is distinct from req.status then
      update public.support_requests
         set status = v_status,
             resolved_at = case when v_status = 'resolved' then now() end,
             updated_at = now()
       where id = req.id;
      insert into public.support_request_events (org_id, request_id, actor_profile_id, kind, from_value, to_value)
      values (req.org_id, req.id, p_actor_profile_id, 'status', req.status::text, v_status::text);
    end if;
  end if;

  select * into req from public.support_requests where id = p_request_id;
  return req;
end;
$$;

-- "Still need help": within 14 days of resolving the request reopens; after that a new one
-- starts, linked to it. Returns the request that is now open.
create or replace function public.reopen_support_request(p_request_id uuid, p_actor_profile_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  req public.support_requests;
  v_next uuid;
begin
  select * into req from public.support_requests where id = p_request_id for update;
  while req.id is not null loop
    select id into v_next from public.support_requests
     where continued_from_request_id = req.id
     order by created_at desc
     limit 1;
    exit when v_next is null;
    select * into req from public.support_requests where id = v_next for update;
  end loop;
  if req.id is null then
    return null;
  end if;
  if req.status <> 'resolved' then
    return req.id;
  end if;

  if req.resolved_at >= now() - interval '14 days' then
    update public.support_requests set status = 'open', resolved_at = null, updated_at = now()
     where id = req.id;
    insert into public.support_request_events (org_id, request_id, actor_profile_id, kind, from_value, to_value)
    values (req.org_id, req.id, p_actor_profile_id, 'status', 'resolved', 'open');
    return req.id;
  end if;

  insert into public.support_requests (
    org_id, channel_id, root_message_id, requester_profile_id, status, category, priority,
    assignee_profile_id, continued_from_request_id
  ) values (
    req.org_id, req.channel_id, null, req.requester_profile_id, 'open', req.category, req.priority,
    req.assignee_profile_id, req.id
  )
  returning id into v_next;
  insert into public.support_request_events (org_id, request_id, actor_profile_id, kind, from_value, to_value)
  values (req.org_id, v_next, p_actor_profile_id, 'continued', req.id::text, 'open');
  return v_next;
end;
$$;

create or replace function public.add_support_request_note(
  p_request_id uuid,
  p_author_profile_id uuid,
  p_body text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
  v_id uuid;
begin
  select org_id into v_org from public.support_requests where id = p_request_id;
  if v_org is null then
    return null;
  end if;
  insert into public.support_request_notes (org_id, request_id, author_profile_id, body)
  values (v_org, p_request_id, p_author_profile_id, btrim(p_body))
  returning id into v_id;
  insert into public.support_request_events (org_id, request_id, actor_profile_id, kind)
  values (v_org, p_request_id, p_author_profile_id, 'note');
  return v_id;
end;
$$;

revoke all on function public.update_support_request(uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.reopen_support_request(uuid, uuid) from public, anon, authenticated;
revoke all on function public.add_support_request_note(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.update_support_request(uuid, uuid, jsonb) to service_role;
grant execute on function public.reopen_support_request(uuid, uuid) to service_role;
grant execute on function public.add_support_request_note(uuid, uuid, text) to service_role;

-- Every existing question, in the order it was asked.
do $do$
declare
  r record;
begin
  for r in
    select m.id
      from public.messages m
      join public.channels c on c.id = m.channel_id
     where c.purpose in ('support', 'chass-requests')
     order by m.created_at, m.id
  loop
    perform public.support_track_message(r.id);
  end loop;
end
$do$;

-- Questions quiet for 14 days are resolved, as of their last message.
with quiet as (
  update public.support_requests r
     set status = 'resolved',
         resolved_at = greatest(r.created_at, r.last_requester_message_at, r.last_staff_message_at)
   where r.status <> 'resolved'
     and greatest(r.created_at, r.last_requester_message_at, r.last_staff_message_at)
         < now() - interval '14 days'
  returning r.id, r.org_id, r.resolved_at
)
insert into public.support_request_events (org_id, request_id, kind, to_value, created_at)
select org_id, id, 'status', 'resolved', resolved_at from quiet;

-- Who may read a support message: the requester, and those who answer support at the time
-- of reading. Confidential requests need support.confidential as well.
create or replace function public.can_access_support_message(_message_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.support_request_messages srm
      join public.support_requests r on r.id = srm.request_id
     where srm.message_id = _message_id
       and (
         public.is_profile_owner(r.requester_profile_id)
         or (
           public.has_org_permission(r.org_id, 'support.answer')
           and (
             r.category <> 'confidential'
             or public.has_org_permission(r.org_id, 'support.confidential')
           )
         )
       )
  );
$$;
revoke all on function public.can_access_support_message(uuid) from public, anon;
grant execute on function public.can_access_support_message(uuid) to authenticated;

create or replace function public.can_access_message(_message_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.messages m
    join public.channels c on c.id = m.channel_id
    where m.id = _message_id
      and m.deleted_at is null
      and c.deleted_at is null
      and (
        (
          c.purpose = 'support'
          and public.is_active_org_member(m.org_id)
          and public.can_access_support_message(m.id)
        )
        or (
          c.purpose is distinct from 'support'
          and public.is_channel_member(m.channel_id)
          and (
            m.visibility_type = 'all'
            or (
              m.visibility_type = 'sender-only'
              and public.is_profile_owner(m.sender_profile_id)
            )
            or (
              m.visibility_type = 'recipient-only'
              and m.visibility_user_id is not null
              and exists (
                select 1
                from public.profiles vp
                where vp.id = m.visibility_user_id
                  and vp.account_id = any(public.current_account_ids())
                  and vp.deleted_at is null
              )
            )
            or (
              m.visibility_type = 'specific-users'
              and exists (
                select 1
                from public.profiles vp
                where vp.id = any(coalesce(m.visibility_user_ids, '{}'::uuid[]))
                  and vp.account_id = any(public.current_account_ids())
                  and vp.deleted_at is null
              )
            )
          )
        )
      )
  );
$$;

-- Observers (messages.view) never read support through the staff list saved on a message:
-- support follows the request, above.
create or replace function public.can_staff_observe_message(_message_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.messages m
    join public.channels c on c.id = m.channel_id
    where m.id = _message_id
      and m.deleted_at is null
      and c.purpose is distinct from 'support'
      and public.can_staff_observe_channel(m.channel_id)
      and (
        m.visibility_type = 'all'
        or (
          m.visibility_type = 'sender-only'
          and public.is_profile_owner(m.sender_profile_id)
        )
        or (
          m.visibility_type = 'recipient-only'
          and exists (
            select 1 from public.profiles p
            where p.id = m.visibility_user_id
              and p.account_id = any(public.current_account_ids())
              and p.deleted_at is null
          )
        )
        or (
          m.visibility_type = 'specific-users'
          and exists (
            select 1 from public.profiles p
            where p.id = any(coalesce(m.visibility_user_ids, '{}'::uuid[]))
              and p.account_id = any(public.current_account_ids())
              and p.deleted_at is null
          )
        )
      )
  );
$$;

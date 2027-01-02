-- Cover and handover (ADR-029, phase 4): holidays and leavers don't lose anything.
--
-- * Someone away keeps their assignments and is skipped until they are back.
-- * Someone who leaves loses them: their families and classrooms need a lead again, and
--   their open support requests go to whoever covers the family, or back to Unassigned.
--   A suspension can end, so it only skips the person.
-- * A handover moves chosen families, classrooms and requests to someone else at once.

-- ─── Away ───

create table public.staff_away_periods (
  id uuid primary key default public.uuid_generate_v7(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  account_id uuid not null references public.accounts(id) on delete cascade,
  -- The first and last day away, as chosen.
  starts_on date not null,
  ends_on date not null,
  -- The same days in the person's own timezone when they were chosen. Compared instead of
  -- the dates, so a bad timezone can never stop a support message from being saved.
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  constraint staff_away_periods_order check (ends_on >= starts_on and ends_at > starts_at)
);
create index staff_away_periods_account_idx on public.staff_away_periods (account_id, ends_at);

alter table public.staff_away_periods enable row level security;
revoke all on public.staff_away_periods from public, anon, authenticated, service_role;
grant select on public.staff_away_periods to service_role;

-- The last day someone away now is away; null when they are here.
create or replace function public.staff_away_until(_org_id uuid, _profile_id uuid)
returns date
language sql
stable
security definer
set search_path = public
as $$
  select max(w.ends_on)
    from public.staff_away_periods w
    join public.profiles p on p.account_id = w.account_id and p.org_id = w.org_id
   where p.id = _profile_id and w.org_id = _org_id
     and w.starts_at <= now() and w.ends_at > now();
$$;

-- Someone who runs the organization, can act, and isn't away.
create or replace function public.is_available_org_staff(_org_id uuid, _profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_active_org_staff(_org_id, _profile_id)
     and public.staff_away_until(_org_id, _profile_id) is null;
$$;

-- As in 20261227000000_staff_assignments.sql, except that it leaves out people away.
create or replace function public.dedicated_staff(
  _org_id uuid,
  _learning_space_id uuid,
  _family_ids uuid[]
)
returns table (
  staff_profile_id uuid,
  role text,
  learning_space_id uuid,
  family_id uuid
)
language sql
stable
security definer
set search_path = public
as $$
  select s.staff_profile_id, s.role, s.learning_space_id, s.family_id
    from public.staff_assignments s
   where s.org_id = _org_id and s.ended_at is null
     and (s.learning_space_id = _learning_space_id or s.family_id = any(_family_ids))
     and public.is_available_org_staff(_org_id, s.staff_profile_id)
   order by s.learning_space_id is null,
            array_position(_family_ids, s.family_id),
            s.role <> 'lead',
            s.created_at,
            s.id;
$$;

create or replace function public.add_staff_away_period(
  p_org_id uuid,
  p_account_id uuid,
  p_starts_on date,
  p_ends_on date,
  p_actor_account_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile record;
  v_zone text;
  v_starts timestamptz;
  v_ends timestamptz;
  v_id uuid;
begin
  select p.id, p.timezone, p.display_name into v_profile
    from public.profiles p
   where p.org_id = p_org_id and p.account_id = p_account_id
     and public.is_active_org_staff(p_org_id, p.id)
   order by p.kind <> 'staff', p.created_at
   limit 1;
  if not found then
    raise exception 'Staff member not found' using errcode = 'P0002';
  end if;
  if p_ends_on < p_starts_on then
    raise exception 'The last day can''t be before the first' using errcode = 'P0001';
  end if;
  if p_ends_on - p_starts_on > 366 then
    raise exception 'Someone can be away for up to a year at a time' using errcode = 'P0001';
  end if;
  select z.name into v_zone from pg_timezone_names z where z.name = v_profile.timezone;
  v_zone := coalesce(v_zone, 'UTC');
  v_starts := p_starts_on::timestamp at time zone v_zone;
  v_ends := (p_ends_on + 1)::timestamp at time zone v_zone;
  if v_ends <= now() then
    raise exception 'Choose a last day that hasn''t passed' using errcode = 'P0001';
  end if;
  insert into public.staff_away_periods
    (org_id, account_id, starts_on, ends_on, starts_at, ends_at, created_by)
  values (p_org_id, p_account_id, p_starts_on, p_ends_on, v_starts, v_ends, p_actor_account_id)
  returning id into v_id;
  insert into public.org_audit_events
    (org_id, actor_account_id, action, target_type, target_id, details)
  values (p_org_id, p_actor_account_id, 'staff_away.added', 'account', p_account_id::text,
          jsonb_build_object('name', v_profile.display_name, 'from', p_starts_on, 'to', p_ends_on));
  return v_id;
end;
$$;

-- Returns false when it was already gone.
create or replace function public.remove_staff_away_period(
  p_org_id uuid,
  p_period_id uuid,
  p_actor_account_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_gone public.staff_away_periods;
begin
  delete from public.staff_away_periods
   where id = p_period_id and org_id = p_org_id
  returning * into v_gone;
  if v_gone.id is null then
    return false;
  end if;
  insert into public.org_audit_events
    (org_id, actor_account_id, action, target_type, target_id, details)
  values (p_org_id, p_actor_account_id, 'staff_away.removed', 'account', v_gone.account_id::text,
          jsonb_build_object(
            'name', (select p.display_name from public.profiles p
                      where p.org_id = p_org_id and p.account_id = v_gone.account_id
                      order by p.kind <> 'staff', p.created_at limit 1),
            'from', v_gone.starts_on, 'to', v_gone.ends_on));
  return true;
end;
$$;

-- ─── Support requests whose owner can't act ───

-- Gives a request to its family's dedicated staff, or to nobody when none can take it. A
-- confidential one may be about them, so it never goes to them.
create or replace function public.support_route_request(p_request_id uuid, p_at timestamptz)
returns public.support_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  req public.support_requests;
  v_owner uuid;
  v_before uuid;
begin
  select * into req from public.support_requests where id = p_request_id for update;
  if req.id is null then
    return null;
  end if;
  v_before := req.assignee_profile_id;
  if req.category <> 'confidential' then
    v_owner := public.dedicated_support_owner(req.org_id, req.requester_profile_id);
  end if;
  if v_owner is distinct from v_before then
    update public.support_requests set assignee_profile_id = v_owner where id = req.id
    returning * into req;
    insert into public.support_request_events
      (org_id, request_id, kind, from_value, to_value, created_at)
    values (req.org_id, req.id, 'assigned', v_before::text, v_owner::text, p_at);
  end if;
  return req;
end;
$$;

-- ─── Leaving ───

-- No longer staff here, for good: deleted, or without an owner, admin or staff role.
create or replace function public.has_left_org_staff(_org_id uuid, _profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (
    select 1
      from public.profiles p
      join public.accounts a on a.id = p.account_id
      join public.user_roles r on r.account_id = a.id and r.org_id = p.org_id
     where p.id = _profile_id and p.org_id = _org_id and p.deleted_at is null
       and a.status <> 'deleted' and a.deleted_at is null
       and r.role_key in ('owner', 'admin', 'staff') and r.deleted_at is null
  );
$$;

create or replace function public.end_staff_work(p_org_id uuid, p_profile_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request uuid;
begin
  -- An organization being deleted takes all of this with it.
  if not exists (select 1 from public.orgs where id = p_org_id) then
    return;
  end if;
  -- First, so nobody's requests go back to them.
  update public.staff_assignments set ended_at = now()
   where org_id = p_org_id and staff_profile_id = p_profile_id and ended_at is null;
  delete from public.support_request_followers where profile_id = p_profile_id;
  for v_request in
    select id from public.support_requests
     where org_id = p_org_id and assignee_profile_id = p_profile_id and status <> 'resolved'
     order by id
  loop
    perform public.support_route_request(v_request, clock_timestamp());
  end loop;
end;
$$;

create or replace function public.end_departed_staff_work()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile record;
begin
  if tg_table_name = 'profiles' then
    if tg_op = 'DELETE' then
      perform public.end_staff_work(old.org_id, old.id);
      return old;
    end if;
    perform public.end_staff_work(new.org_id, new.id);
    return null;
  end if;
  for v_profile in
    select p.id, p.org_id from public.profiles p
     where p.org_id = old.org_id
       and p.account_id = case when tg_table_name = 'accounts'
                               then (to_jsonb(old) ->> 'id')::uuid
                               else (to_jsonb(old) ->> 'account_id')::uuid end
  loop
    if public.has_left_org_staff(v_profile.org_id, v_profile.id) then
      perform public.end_staff_work(v_profile.org_id, v_profile.id);
    end if;
  end loop;
  return null;
end;
$$;

create trigger staff_role_ended
  after update or delete on public.user_roles
  for each row when (old.role_key in ('owner', 'admin', 'staff') and old.deleted_at is null)
  execute function public.end_departed_staff_work();
create trigger staff_account_deleted
  after update of status, deleted_at on public.accounts
  for each row when (
    (new.status = 'deleted' or new.deleted_at is not null)
    and (old.status, old.deleted_at) is distinct from (new.status, new.deleted_at)
  )
  execute function public.end_departed_staff_work();
create trigger staff_profile_deleted
  after update of deleted_at on public.profiles
  for each row when (old.deleted_at is null and new.deleted_at is not null)
  execute function public.end_departed_staff_work();
-- Before, while their requests still name them.
create trigger staff_profile_removed
  before delete on public.profiles
  for each row execute function public.end_departed_staff_work();

-- ─── Handover ───

-- Moves the chosen assignments and open support requests of one person to another. All or
-- nothing: PT409 when any of them is no longer that person's.
create or replace function public.hand_over_staff_work(
  p_org_id uuid,
  p_from_account_id uuid,
  p_to_profile_id uuid,
  p_assignment_ids uuid[],
  p_request_ids uuid[],
  p_actor_account_id uuid,
  p_actor_profile_id uuid
)
returns table (families integer, classrooms integer, requests integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_from uuid[];
  v_from_name text;
  v_to record;
  v_moved record;
  v_request record;
  v_held text;
begin
  select array_agg(p.id),
         (array_agg(p.display_name order by p.kind <> 'staff', p.created_at))[1]
    into v_from, v_from_name
    from public.profiles p
   where p.org_id = p_org_id and p.account_id = p_from_account_id;
  if v_from is null then
    raise exception 'Person not found' using errcode = 'P0002';
  end if;
  select p.display_name, a.id as account_id, a.auth_user_id into v_to
    from public.profiles p join public.accounts a on a.id = p.account_id
   where p.id = p_to_profile_id and p.org_id = p_org_id;
  if not found or not public.is_active_org_staff(p_org_id, p_to_profile_id) then
    raise exception 'Only active owners, admins and staff can be assigned' using errcode = 'P0001';
  end if;
  if v_to.account_id = p_from_account_id then
    raise exception 'Choose someone else to take this over' using errcode = 'P0001';
  end if;
  families := 0;
  classrooms := 0;
  requests := 0;

  -- The same locks as save_staff_assignments(), in one order, so the two take turns.
  perform 1 from public.families f
    where f.org_id = p_org_id and f.id in (
      select s.family_id from public.staff_assignments s where s.id = any(p_assignment_ids))
    order by f.id for no key update;
  perform 1 from public.learning_spaces l
    where l.org_id = p_org_id and l.id in (
      select s.learning_space_id from public.staff_assignments s where s.id = any(p_assignment_ids))
    order by l.id for no key update;
  if (select count(*) from public.staff_assignments s
       where s.id = any(p_assignment_ids) and s.org_id = p_org_id
         and s.staff_profile_id = any(v_from) and s.ended_at is null)
     <> (select count(distinct i) from unnest(p_assignment_ids) i) then
    raise exception 'What they look after has changed. Reload to see it now.' using errcode = 'PT409';
  end if;

  for v_moved in
    select s.* from public.staff_assignments s
     where s.id = any(p_assignment_ids)
     order by s.role <> 'lead', s.created_at, s.id
  loop
    select s.role into v_held from public.staff_assignments s
     where s.staff_profile_id = p_to_profile_id and s.ended_at is null
       and (s.family_id = v_moved.family_id or s.learning_space_id = v_moved.learning_space_id);
    -- Someone on the team who becomes the lead leaves the team.
    update public.staff_assignments s set ended_at = now(), ended_by = p_actor_account_id
     where s.id = v_moved.id
        or (v_moved.role = 'lead' and s.staff_profile_id = p_to_profile_id and s.ended_at is null
            and (s.family_id = v_moved.family_id or s.learning_space_id = v_moved.learning_space_id));
    if v_moved.role = 'lead' or v_held is null then
      insert into public.staff_assignments
        (org_id, staff_profile_id, role, family_id, learning_space_id, created_at, created_by)
      values (p_org_id, p_to_profile_id, v_moved.role, v_moved.family_id,
              v_moved.learning_space_id, clock_timestamp(), p_actor_account_id);
    end if;
    if v_moved.family_id is not null then
      families := families + 1;
    else
      classrooms := classrooms + 1;
    end if;
  end loop;

  if cardinality(p_request_ids) > 0 then
    if not public.has_org_permission_for_user(p_org_id, v_to.auth_user_id, 'support.answer') then
      raise exception '% can''t answer support questions, so can''t take over open requests',
        v_to.display_name using errcode = 'P0001';
    end if;
    for v_request in
      select r.* from public.support_requests r
       where r.id = any(p_request_ids) and r.org_id = p_org_id
         and r.assignee_profile_id = any(v_from) and r.status <> 'resolved'
       order by r.id for update
    loop
      if v_request.category = 'confidential'
         and not public.has_org_permission_for_user(p_org_id, v_to.auth_user_id, 'support.confidential') then
        raise exception '% can''t handle confidential requests', v_to.display_name
          using errcode = 'P0001';
      end if;
      update public.support_requests
         set assignee_profile_id = p_to_profile_id, updated_at = now()
       where id = v_request.id;
      insert into public.support_request_events
        (org_id, request_id, actor_profile_id, kind, from_value, to_value)
      values (p_org_id, v_request.id, p_actor_profile_id, 'assigned',
              v_request.assignee_profile_id::text, p_to_profile_id::text);
      requests := requests + 1;
    end loop;
    if requests <> (select count(distinct i) from unnest(p_request_ids) i) then
      raise exception 'Their open requests have changed. Reload to see them now.'
        using errcode = 'PT409';
    end if;
  end if;

  insert into public.org_audit_events
    (org_id, actor_account_id, action, target_type, target_id, details)
  values (p_org_id, p_actor_account_id, 'staff_assignments.handed_over', 'account',
          p_from_account_id::text,
          jsonb_build_object('fromName', v_from_name, 'toName', v_to.display_name,
                             'toProfileId', p_to_profile_id, 'families', families,
                             'classrooms', classrooms, 'requests', requests));
  return next;
end;
$$;

revoke all on function public.staff_away_until(uuid, uuid) from public, anon, authenticated;
revoke all on function public.is_available_org_staff(uuid, uuid) from public, anon, authenticated;
revoke all on function public.add_staff_away_period(uuid, uuid, date, date, uuid)
  from public, anon, authenticated;
revoke all on function public.remove_staff_away_period(uuid, uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.support_route_request(uuid, timestamptz)
  from public, anon, authenticated, service_role;
revoke all on function public.has_left_org_staff(uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.end_staff_work(uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.end_departed_staff_work()
  from public, anon, authenticated, service_role;
revoke all on function public.hand_over_staff_work(uuid, uuid, uuid, uuid[], uuid[], uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.staff_away_until(uuid, uuid) to service_role;
grant execute on function public.is_available_org_staff(uuid, uuid) to service_role;
grant execute on function public.add_staff_away_period(uuid, uuid, date, date, uuid) to service_role;
grant execute on function public.remove_staff_away_period(uuid, uuid, uuid) to service_role;
grant execute on function
  public.hand_over_staff_work(uuid, uuid, uuid, uuid[], uuid[], uuid, uuid) to service_role;

-- ─── Support tracking ───

-- As in 20261227020000_confidential_questions.sql, except that a question asked again
-- doesn't go back to an owner who is away or has left.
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
  select id, org_id, channel_id, sender_profile_id, thread_parent_id, created_at, is_confidential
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
        else 'general'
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

-- As in 20261226200000_support_requests.sql, with the same exception.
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
    if req.assignee_profile_id is not null
       and not public.is_available_org_staff(req.org_id, req.assignee_profile_id) then
      perform public.support_route_request(req.id, clock_timestamp());
    end if;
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
  if req.assignee_profile_id is null
     or not public.is_available_org_staff(req.org_id, req.assignee_profile_id) then
    perform public.support_route_request(v_next, clock_timestamp());
  end if;
  return v_next;
end;
$$;

-- Assignments and open requests left with people who had gone before this existed.
do $$
declare
  v_person record;
begin
  for v_person in
    select distinct w.org_id, w.profile_id from (
      select org_id, staff_profile_id as profile_id from public.staff_assignments where ended_at is null
      union
      select org_id, assignee_profile_id from public.support_requests
       where assignee_profile_id is not null and status <> 'resolved'
    ) w
    where public.has_left_org_staff(w.org_id, w.profile_id)
  loop
    perform public.end_staff_work(v_person.org_id, v_person.profile_id);
  end loop;
end;
$$;

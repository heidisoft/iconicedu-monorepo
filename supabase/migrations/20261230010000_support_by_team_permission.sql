-- ADR-037 step 3b: support follows team permissions, and a routed category can be kept to
-- its team (§6).
--
-- A request is open to its requester, to anyone with the permission from their role, and to
-- members of a team that gives it and either has the request's category routed to it or
-- looks after the requester (their family, or them as a tutor). Confidential requests stay
-- with the role (support.confidential). A category kept to its team is open only to that
-- team's members, owners and the requester: a family's home team, and the role's other
-- holders, no longer see what it says.

alter table public.support_category_teams
  add column kept_to_team boolean not null default false;

-- Billing and Tutor pay start kept to their team (§6).
update public.support_category_teams
   set kept_to_team = true
 where category in ('billing', 'tutor_pay');

-- Whether a person may use `_permission` (support.answer) on one request. The requester is
-- checked by the caller.
create or replace function public.support_request_permission_for_user(
  _org_id uuid,
  _auth_user_id uuid,
  _permission text,
  _request_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with req as (
    select r.id, r.category, r.requester_profile_id, p.kind as requester_kind
      from public.support_requests r
      left join public.profiles p on p.id = r.requester_profile_id
     where r.id = _request_id and r.org_id = _org_id
  ), routed as (
    select c.team_id, c.kept_to_team
      from public.support_category_teams c
      join req on req.category = c.category
      join public.staff_teams t
        on t.org_id = c.org_id and t.id = c.team_id and t.archived_at is null
     where c.org_id = _org_id and req.category <> 'confidential'
  ), mine as (
    select team_id, permissions
      from public.my_staff_teams_for_user(_org_id, _auth_user_id)
  ), by_role as (
    select public.has_org_permission_for_user(_org_id, _auth_user_id, _permission) as yes
  )
  select coalesce((
    select case
      when req.category = 'confidential' then
        (select yes from by_role)
        and public.has_org_permission_for_user(_org_id, _auth_user_id, 'support.confidential')
      when exists (select 1 from routed where kept_to_team) then
        exists (
          select 1 from public.user_roles ur
            join public.accounts a on a.id = ur.account_id
           where ur.org_id = _org_id and a.auth_user_id = _auth_user_id
             and ur.role_key = 'owner' and ur.deleted_at is null and a.deleted_at is null
             and a.status = 'active'
        )
        or exists (
          select 1 from mine join routed on routed.team_id = mine.team_id
           where _permission = any(mine.permissions) or (select yes from by_role)
        )
      else
        (select yes from by_role)
        or exists (
          select 1 from mine join routed on routed.team_id = mine.team_id
           where _permission = any(mine.permissions)
        )
        or exists (
          select 1
            from unnest(public.profile_family_ids(_org_id, array[req.requester_profile_id]))
                 as f(id)
           where public.has_permission_on_for_user(_org_id, _auth_user_id, _permission, 'family', f.id)
        )
        or (req.requester_kind = 'educator'
            and public.has_permission_on_for_user(
                  _org_id, _auth_user_id, _permission, 'tutor', req.requester_profile_id))
    end
      from req
  ), false);
$$;

-- The requests of these that a person may use `_permission` on, for the queue.
create or replace function public.support_requests_open_to_user(
  _org_id uuid,
  _auth_user_id uuid,
  _permission text,
  _request_ids uuid[]
)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select id
    from unnest(_request_ids) as id
   where public.support_request_permission_for_user(_org_id, _auth_user_id, _permission, id);
$$;

revoke all on function public.support_request_permission_for_user(uuid, uuid, text, uuid)
  from public, anon, authenticated;
grant execute on function public.support_request_permission_for_user(uuid, uuid, text, uuid)
  to service_role;
revoke all on function public.support_requests_open_to_user(uuid, uuid, text, uuid[])
  from public, anon, authenticated;
grant execute on function public.support_requests_open_to_user(uuid, uuid, text, uuid[])
  to service_role;

-- As in 20261226200000_support_requests.sql, with the request's own rule.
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
         or public.support_request_permission_for_user(
              r.org_id, auth.uid(), 'support.answer', r.id)
       )
  );
$$;
revoke all on function public.can_access_support_message(uuid) from public, anon;
grant execute on function public.can_access_support_message(uuid) to authenticated;

-- As in 20261229150000_staff_team_homes.sql: a family's lead answers it if their role or a
-- team that looks after the family lets them.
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
     where exists (
             select 1 from public.staff_assignments sa
              where sa.org_id = _org_id and sa.ended_at is null
                and sa.family_id = s.family_id and sa.staff_profile_id = s.staff_profile_id
           )
       -- From the role, or a team that looks after the family (ADR-037 step 3).
       and public.has_permission_on_for_user(
             _org_id, a.auth_user_id, 'support.answer', 'family', s.family_id)
       and a.id is distinct from
           (select account_id from public.profiles where id = _requester_profile_id)
     order by s.family_id, s.place
  )
  select (array_agg(staff_profile_id))[1]
    from first_able
  having count(distinct staff_profile_id) = 1
     and count(*) = (select count(*) from families);
$$;

-- As in 20261229150000_staff_team_homes.sql: the routed team's members follow a request if
-- their role or the team lets them answer.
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
  v_team uuid;
begin
  select * into req from public.support_requests where id = p_request_id for update;
  if req.id is null then
    return null;
  end if;
  v_before := req.assignee_profile_id;
  if req.category <> 'confidential' then
    v_team := public.support_category_team(req.org_id, req.category);
    if v_team is null then
      v_owner := public.dedicated_support_owner(req.org_id, req.requester_profile_id);
    else
      insert into public.support_request_followers (request_id, profile_id, org_id, created_at)
      select req.id, m.staff_profile_id, req.org_id, p_at
        from public.staff_team_members m
        join public.profiles p on p.id = m.staff_profile_id
        join public.accounts a on a.id = p.account_id
        join public.staff_teams t on t.id = m.team_id
       where m.org_id = req.org_id and m.team_id = v_team and m.ended_at is null
         and public.is_available_org_staff(req.org_id, m.staff_profile_id)
         -- From the role, or from this team (ADR-037 step 3).
         and (public.has_org_permission_for_user(req.org_id, a.auth_user_id, 'support.answer')
              or 'support.answer' = any(t.permissions))
         and a.id is distinct from
             (select account_id from public.profiles where id = req.requester_profile_id)
      on conflict do nothing;
      if v_before is not null and public.is_available_org_staff(req.org_id, v_before) then
        insert into public.support_request_followers (request_id, profile_id, org_id, created_at)
        values (req.id, v_before, req.org_id, p_at)
        on conflict do nothing;
      end if;
    end if;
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

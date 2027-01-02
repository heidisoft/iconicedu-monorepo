-- ADR-037 follow-up: whether someone may answer a request once it moves to another topic.
--
-- Moving a request into a topic kept to its team (20261230010000) changed who may see it,
-- but the API checked a new owner only by role, so it could hand the request to someone
-- outside that team who then could not open it. This asks the same question as
-- support_request_permission_for_user, for the topic the request is about to have; that
-- function now asks it for the topic it has, so the two can't drift.

create or replace function public.support_request_permission_in_category_for_user(
  _org_id uuid,
  _auth_user_id uuid,
  _permission text,
  _request_id uuid,
  _category text
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with req as (
    select r.id, coalesce(_category, r.category) as category, r.requester_profile_id, p.kind as requester_kind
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
  select public.support_request_permission_in_category_for_user(
    _org_id, _auth_user_id, _permission, _request_id, null);
$$;

revoke all on function public.support_request_permission_in_category_for_user(
  uuid, uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.support_request_permission_in_category_for_user(
  uuid, uuid, text, uuid, text) to service_role;
revoke all on function public.support_request_permission_for_user(uuid, uuid, text, uuid)
  from public, anon, authenticated;
grant execute on function public.support_request_permission_for_user(uuid, uuid, text, uuid)
  to service_role;

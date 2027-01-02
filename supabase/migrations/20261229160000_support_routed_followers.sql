-- Telling a team about a request moved into its category (ADR-036 §9).
--
-- As in 20261229150000_staff_team_homes.sql, except that route_support_request_to_team()
-- returns the people it made followers, and the team's name, so the API can tell them.
-- Nothing is returned for a category that isn't sent to a team.

drop function public.route_support_request_to_team(uuid);

create function public.route_support_request_to_team(p_request_id uuid)
returns table (profile_id uuid, team_name text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  req public.support_requests;
  v_team uuid;
  v_before uuid[];
begin
  select * into req from public.support_requests where id = p_request_id;
  if req.id is null then
    return;
  end if;
  v_team := public.support_category_team(req.org_id, req.category);
  if v_team is null then
    return;
  end if;
  v_before := array(
    select f.profile_id from public.support_request_followers f where f.request_id = req.id
  );
  perform public.support_route_request(req.id, clock_timestamp());
  return query
    select f.profile_id, t.name
      from public.support_request_followers f
      cross join public.staff_teams t
     where f.request_id = req.id and t.id = v_team
       and not (f.profile_id = any(v_before))
     order by f.created_at, f.profile_id;
end;
$$;

revoke all on function public.route_support_request_to_team(uuid)
  from public, anon, authenticated;
grant execute on function public.route_support_request_to_team(uuid) to service_role;

-- ADR-040 §8: staff teams are part of the Dedicated staff & teams add-on. While an
-- organization has it off, teams give no permissions or reach (ADR-037), new families
-- and tutors join no team, classrooms are added to no team, and support requests are
-- routed to no team. Teams, their members and leads are kept, and work again when it
-- is switched on.
--
-- Each team function below becomes <name>_core, and a wrapper under the old name asks
-- the add-on first. Other functions and the API call them by name, so they all go
-- through the wrapper. None is used by a policy or a trigger.

-- Read paths -----------------------------------------------------------------------

alter function public.team_permissions_for_user(uuid, uuid)
  rename to team_permissions_for_user_core;
create function public.team_permissions_for_user(_org_id uuid, _auth_user_id uuid)
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select case
    when public.org_has_add_on(_org_id, 'dedicated_staff')
      then public.team_permissions_for_user_core(_org_id, _auth_user_id)
    else '{}'::text[]
  end;
$$;

alter function public.team_scope_for_user(uuid, uuid, text, text)
  rename to team_scope_for_user_core;
create function public.team_scope_for_user(
  _org_id uuid,
  _auth_user_id uuid,
  _permission text,
  _target_kind text
)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select scope
    from public.team_scope_for_user_core(_org_id, _auth_user_id, _permission, _target_kind) scope
   where public.org_has_add_on(_org_id, 'dedicated_staff');
$$;

alter function public.my_staff_teams_for_user(uuid, uuid)
  rename to my_staff_teams_for_user_core;
create function public.my_staff_teams_for_user(_org_id uuid, _auth_user_id uuid)
returns table (team_id uuid, permissions text[])
language sql
stable
security definer
set search_path = public
as $$
  select * from public.my_staff_teams_for_user_core(_org_id, _auth_user_id)
   where public.org_has_add_on(_org_id, 'dedicated_staff');
$$;

-- Support routing asks this for the team a category goes to.
alter function public.support_category_team(uuid, text)
  rename to support_category_team_core;
create function public.support_category_team(_org_id uuid, _category text)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select case
    when public.org_has_add_on(_org_id, 'dedicated_staff')
      then public.support_category_team_core(_org_id, _category)
  end;
$$;

-- Automatic assignments ------------------------------------------------------------

alter function public.assign_default_family_team(uuid, uuid)
  rename to assign_default_family_team_core;
create function public.assign_default_family_team(p_org_id uuid, p_family_id uuid)
returns table (team_id uuid, team_name text)
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.org_has_add_on(p_org_id, 'dedicated_staff') then
    return query select * from public.assign_default_family_team_core(p_org_id, p_family_id);
  end if;
end;
$$;

alter function public.assign_default_tutor_team(uuid, uuid)
  rename to assign_default_tutor_team_core;
create function public.assign_default_tutor_team(p_org_id uuid, p_tutor_profile_id uuid)
returns table (team_id uuid, team_name text)
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.org_has_add_on(p_org_id, 'dedicated_staff') then
    return query
      select * from public.assign_default_tutor_team_core(p_org_id, p_tutor_profile_id);
  end if;
end;
$$;

alter function public.assign_family_lead_from_team(uuid, uuid)
  rename to assign_family_lead_from_team_core;
create function public.assign_family_lead_from_team(p_org_id uuid, p_family_id uuid)
returns table (assignment_id uuid, staff_profile_id uuid, target_name text, team_name text)
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.org_has_add_on(p_org_id, 'dedicated_staff') then
    return query
      select * from public.assign_family_lead_from_team_core(p_org_id, p_family_id);
  end if;
end;
$$;

alter function public.add_classroom_to_home_teams(uuid, uuid, uuid, uuid)
  rename to add_classroom_to_home_teams_core;
create function public.add_classroom_to_home_teams(
  p_org_id uuid,
  p_learning_space_id uuid,
  p_family_id uuid,
  p_tutor_profile_id uuid
)
returns table (assignment_id uuid, staff_profile_id uuid, target_name text)
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.org_has_add_on(p_org_id, 'dedicated_staff') then
    return query
      select * from public.add_classroom_to_home_teams_core(
        p_org_id, p_learning_space_id, p_family_id, p_tutor_profile_id);
  end if;
end;
$$;

-- Only the API calls these, as before.
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'team_permissions_for_user(uuid, uuid)',
    'team_scope_for_user(uuid, uuid, text, text)',
    'my_staff_teams_for_user(uuid, uuid)',
    'support_category_team(uuid, text)',
    'assign_default_family_team(uuid, uuid)',
    'assign_default_tutor_team(uuid, uuid)',
    'assign_family_lead_from_team(uuid, uuid)',
    'add_classroom_to_home_teams(uuid, uuid, uuid, uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
    execute format('grant execute on function public.%s to service_role', fn);
    execute format(
      'revoke all on function public.%s from public, anon, authenticated',
      replace(fn, '(', '_core(')
    );
    execute format('grant execute on function public.%s to service_role', replace(fn, '(', '_core('));
  end loop;
end;
$$;

-- A new family's lead from its team (ADR-036 §12).
--
-- * When a new family joins the team for new families (§11) and the lead for new families
--   (ADR-029) gave it nobody, the team's member who leads the fewest families becomes its
--   lead, as the Staff picker suggests (suggestFamilyLead()): only people who can answer the
--   family's questions (support.answer) and aren't away now, then by name. Nobody fits: the
--   family needs a lead, as before.
-- * So choosing a team alone gives a parent a named person at once, and new families are
--   spread across the team instead of all going to one person.
-- * Once, like the lead for new families: only a family that has never had staff.

-- Gives a new family a lead from its home teams. Returns the assignment it made, if any.
create function public.assign_family_lead_from_team(p_org_id uuid, p_family_id uuid)
returns table (assignment_id uuid, staff_profile_id uuid, target_name text, team_name text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_family record;
  v_pick record;
begin
  -- The same lock as assign_default_family_lead(), so the two take turns.
  select f.display_name into v_family from public.families f
   where f.id = p_family_id and f.org_id = p_org_id and f.deleted_at is null
     for no key update;
  if not found then
    return;
  end if;
  if exists (select 1 from public.staff_assignments s where s.family_id = p_family_id) then
    return;
  end if;
  -- New families on one team take turns, so two at once don't both go to the same person.
  perform 1 from public.staff_teams t
    join public.staff_team_families h on h.team_id = t.id
   where h.family_id = p_family_id and h.ended_at is null and t.archived_at is null
   order by t.id
     for no key update of t;

  select m.staff_profile_id as profile_id, t.name as team_name into v_pick
    from public.staff_team_families h
    join public.staff_teams t
      on t.id = h.team_id and t.org_id = p_org_id and t.archived_at is null
    join public.staff_team_members m on m.team_id = t.id and m.ended_at is null
    join public.profiles p on p.id = m.staff_profile_id
    join public.accounts a on a.id = p.account_id
   where h.family_id = p_family_id and h.org_id = p_org_id and h.ended_at is null
     and public.is_active_org_staff(p_org_id, m.staff_profile_id)
     and public.has_org_permission_for_user(p_org_id, a.auth_user_id, 'support.answer')
     and public.staff_away_until(p_org_id, m.staff_profile_id) is null
   order by
     (select count(*) from public.staff_assignments led
       where led.org_id = p_org_id and led.staff_profile_id = m.staff_profile_id
         and led.role = 'lead' and led.family_id is not null and led.ended_at is null),
     p.display_name,
     m.staff_profile_id
   limit 1;
  if v_pick.profile_id is null then
    return;
  end if;

  insert into public.staff_assignments as added (org_id, staff_profile_id, role, family_id)
  values (p_org_id, v_pick.profile_id, 'lead', p_family_id)
  returning added.id into assignment_id;
  insert into public.audit_events (source, org_id, action, target_type, target_id, details)
  values ('database',
    p_org_id, 'staff_assignments.updated', 'family', p_family_id::text,
    jsonb_build_object(
      'name', v_family.display_name, 'fromTeam', v_pick.team_name, 'before', '[]'::jsonb,
      'after', jsonb_build_array(
        jsonb_build_object('profileId', v_pick.profile_id, 'role', 'lead')))
  );
  staff_profile_id := v_pick.profile_id;
  target_name := v_family.display_name;
  team_name := v_pick.team_name;
  return next;
end;
$$;

revoke all on function public.assign_family_lead_from_team(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.assign_family_lead_from_team(uuid, uuid) to service_role;

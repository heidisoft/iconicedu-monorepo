-- The team for new tutors (ADR-036 §13).
--
-- * Like the team for new families (§11): an organization can choose a team that every new
--   tutor joins as their home team, when they sign up as a tutor. Their support questions
--   then go to that team (§10) from the start, and their first booking's classroom joins
--   it too (§8).
-- * Once: never a tutor who signed up before the choice, nor one who has ever had a home
--   team, so taking a tutor off a team by hand lasts.
-- * Archiving the team stops it (the API also clears the choice).
--
-- As before, nothing here gives a permission. Only the API reads and writes this table.

create table public.default_tutor_teams (
  org_id uuid primary key references public.orgs(id) on delete cascade,
  team_id uuid not null,
  -- Tutors who signed up before this choice are left alone.
  chosen_at timestamptz not null default now(),
  -- An account, as in audit_events: kept when the account goes.
  chosen_by uuid,
  foreign key (org_id, team_id) references public.staff_teams (org_id, id) on delete cascade
);

alter table public.default_tutor_teams enable row level security;
-- No policies: only the API reads and writes it.
revoke all on public.default_tutor_teams from public, anon, authenticated;

comment on table public.default_tutor_teams is
  'ADR-036 §13: the team every tutor who signs up from chosen_at on joins as their home team.';

-- Puts a new tutor on the team for new tutors, once. Returns the team they joined, if any.
create function public.assign_default_tutor_team(p_org_id uuid, p_tutor_profile_id uuid)
returns table (team_id uuid, team_name text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_tutor record;
  v_team record;
begin
  select p.display_name, p.first_name, p.created_at into v_tutor from public.profiles p
   where p.id = p_tutor_profile_id and p.org_id = p_org_id and p.kind = 'educator'
     and p.deleted_at is null
     for no key update;
  if not found then
    return;
  end if;
  select t.id, t.name into v_team
    from public.default_tutor_teams d
    join public.staff_teams t
      on t.org_id = d.org_id and t.id = d.team_id and t.archived_at is null
   where d.org_id = p_org_id and d.chosen_at <= v_tutor.created_at
     for no key update of t;
  if v_team.id is null or exists (
    select 1 from public.staff_team_tutors h where h.tutor_profile_id = p_tutor_profile_id
  ) then
    return;
  end if;
  insert into public.staff_team_tutors (org_id, team_id, tutor_profile_id)
  values (p_org_id, v_team.id, p_tutor_profile_id);
  -- A new version, so an editor opened before this can't quietly take the tutor off.
  update public.staff_teams set updated_at = now() where id = v_team.id;
  insert into public.audit_events (source, org_id, action, target_type, target_id, details)
  values ('database',
    p_org_id, 'staff_team.updated', 'staff_team', v_team.id::text,
    jsonb_build_object(
      'name', v_team.name, 'tutorProfileId', p_tutor_profile_id,
      -- At sign-up a tutor may have no name yet.
      'newTutor', coalesce(nullif(v_tutor.display_name, ''), v_tutor.first_name, 'a new tutor'))
  );
  team_id := v_team.id;
  team_name := v_team.name;
  return next;
end;
$$;

revoke all on function public.assign_default_tutor_team(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.assign_default_tutor_team(uuid, uuid) to service_role;

insert into public.audit_actions (action, category, visible_to_subjects, record_history) values
  ('staff_team.new_tutors', 'staffing', false, true);

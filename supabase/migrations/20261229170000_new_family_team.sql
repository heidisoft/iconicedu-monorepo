-- The team for new families (ADR-036 §11).
--
-- * An organization can choose a team that every new family joins as its home team, at the
--   moment the family is made (its first child), beside the lead for new families (ADR-029).
--   The family is then on a team before its first booking, so that booking's classroom joins
--   the team too (§8).
-- * Once: never a family made before the choice, nor one that has ever had a home team, so
--   taking a family off a team by hand lasts.
-- * Archiving the team stops it (the API also clears the choice).
--
-- As before, nothing here gives a permission. Only the API reads and writes this table.

create table public.default_family_teams (
  org_id uuid primary key references public.orgs(id) on delete cascade,
  team_id uuid not null,
  -- Families older than this choice are left alone.
  chosen_at timestamptz not null default now(),
  -- An account, as in audit_events: kept when the account goes.
  chosen_by uuid,
  foreign key (org_id, team_id) references public.staff_teams (org_id, id) on delete cascade
);

alter table public.default_family_teams enable row level security;
-- No policies: only the API reads and writes it.
revoke all on public.default_family_teams from public, anon, authenticated;

comment on table public.default_family_teams is
  'ADR-036 §11: the team every family made from chosen_at on joins as its home team.';

-- Puts a new family on the team for new families, once. Returns the team it joined, if any.
create function public.assign_default_family_team(p_org_id uuid, p_family_id uuid)
returns table (team_id uuid, team_name text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_family record;
  v_team record;
begin
  -- The same lock as assign_default_family_lead(), so the two take turns.
  select f.display_name, f.created_at into v_family from public.families f
   where f.id = p_family_id and f.org_id = p_org_id and f.deleted_at is null
     for no key update;
  if not found then
    return;
  end if;
  select t.id, t.name into v_team
    from public.default_family_teams d
    join public.staff_teams t
      on t.org_id = d.org_id and t.id = d.team_id and t.archived_at is null
   where d.org_id = p_org_id and d.chosen_at <= v_family.created_at
     for no key update of t;
  if v_team.id is null or exists (
    select 1 from public.staff_team_families f where f.family_id = p_family_id
  ) then
    return;
  end if;
  insert into public.staff_team_families (org_id, team_id, family_id)
  values (p_org_id, v_team.id, p_family_id);
  -- A new version, so an editor opened before this can't quietly take the family off.
  update public.staff_teams set updated_at = now() where id = v_team.id;
  insert into public.audit_events (source, org_id, action, target_type, target_id, details)
  values ('database',
    p_org_id, 'staff_team.updated', 'staff_team', v_team.id::text,
    jsonb_build_object('name', v_team.name, 'newFamily', v_family.display_name)
  );
  team_id := v_team.id;
  team_name := v_team.name;
  return next;
end;
$$;

revoke all on function public.assign_default_family_team(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.assign_default_family_team(uuid, uuid) to service_role;

insert into public.audit_actions (action, category, visible_to_subjects, record_history) values
  ('staff_team.new_families', 'staffing', false, true);

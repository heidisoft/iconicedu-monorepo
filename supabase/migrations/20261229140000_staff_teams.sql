-- Staff teams (ADR-036): named groups of staff that look after classrooms.
--
-- * A team's members count as the classroom's team, worked out in dedicated_staff() when
--   asked, never copied into staff_assignments. Joining or leaving a team changes every
--   classroom it has at once.
-- * A classroom can have several teams; it keeps its own lead (ADR-029).
-- * Like staff_assignments, this gives no permission: nothing in row-level security or
--   has_org_permission() reads these tables. Only the API reads and writes them.

create table public.staff_teams (
  id uuid primary key default public.uuid_generate_v7(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  description text check (description is null or char_length(description) <= 500),
  created_at timestamptz not null default now(),
  -- Accounts, as in audit_events: kept when the account goes.
  created_by uuid,
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  archived_by uuid,
  unique (org_id, id)
);

create unique index staff_teams_active_name_key
  on public.staff_teams (org_id, lower(btrim(name))) where archived_at is null;

create table public.staff_team_members (
  id uuid primary key default public.uuid_generate_v7(),
  org_id uuid not null,
  team_id uuid not null,
  staff_profile_id uuid not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  ended_at timestamptz,
  ended_by uuid,
  foreign key (org_id, team_id) references public.staff_teams (org_id, id) on delete cascade,
  foreign key (org_id, staff_profile_id) references public.profiles (org_id, id) on delete cascade
);

create unique index staff_team_members_person_key
  on public.staff_team_members (team_id, staff_profile_id) where ended_at is null;
create index staff_team_members_profile_idx
  on public.staff_team_members (org_id, staff_profile_id) where ended_at is null;

create table public.staff_team_classrooms (
  id uuid primary key default public.uuid_generate_v7(),
  org_id uuid not null,
  team_id uuid not null,
  learning_space_id uuid not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  ended_at timestamptz,
  ended_by uuid,
  foreign key (org_id, team_id) references public.staff_teams (org_id, id) on delete cascade,
  foreign key (org_id, learning_space_id)
    references public.learning_spaces (org_id, id) on delete cascade
);

create unique index staff_team_classrooms_classroom_key
  on public.staff_team_classrooms (team_id, learning_space_id) where ended_at is null;
create index staff_team_classrooms_space_idx
  on public.staff_team_classrooms (learning_space_id) where ended_at is null;

alter table public.staff_teams enable row level security;
alter table public.staff_team_members enable row level security;
alter table public.staff_team_classrooms enable row level security;
-- No policies: only the API reads and writes these.
revoke all on public.staff_teams from public, anon, authenticated;
revoke all on public.staff_team_members from public, anon, authenticated;
revoke all on public.staff_team_classrooms from public, anon, authenticated;

comment on table public.staff_teams is
  'ADR-036: a named group of staff that looks after classrooms. Archived, never deleted.';
comment on table public.staff_team_members is
  'ADR-036: who is on a team. Leaving ends the row, so there is a history.';
comment on table public.staff_team_classrooms is
  'ADR-036: the classrooms a team looks after; a classroom can have several teams.';

-- As in 20261227030000_staff_cover_and_handover.sql, plus the members of the classroom's
-- active teams, as `team`, after its own lead and team, each person once.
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
  with direct as (
    select s.staff_profile_id, s.role, s.learning_space_id, s.family_id, s.created_at,
           s.id, 0 as via_team
      from public.staff_assignments s
     where s.org_id = _org_id and s.ended_at is null
       and (s.learning_space_id = _learning_space_id or s.family_id = any(_family_ids))
  ), teams as (
    select distinct on (m.staff_profile_id)
           m.staff_profile_id, 'team'::text as role, c.learning_space_id,
           null::uuid as family_id, m.created_at, m.id, 1 as via_team
      from public.staff_team_classrooms c
      join public.staff_teams t
        on t.org_id = c.org_id and t.id = c.team_id and t.archived_at is null
      join public.staff_team_members m
        on m.org_id = c.org_id and m.team_id = c.team_id and m.ended_at is null
     where c.org_id = _org_id and c.learning_space_id = _learning_space_id
       and c.ended_at is null
       and not exists (
         select 1 from direct d
          where d.staff_profile_id = m.staff_profile_id
            and d.learning_space_id = _learning_space_id
       )
     order by m.staff_profile_id, m.created_at, m.id
  )
  select a.staff_profile_id, a.role, a.learning_space_id, a.family_id
    from (select * from direct union all select * from teams) a
   where public.is_available_org_staff(_org_id, a.staff_profile_id)
   order by a.learning_space_id is null,
            array_position(_family_ids, a.family_id),
            a.role <> 'lead',
            a.via_team,
            a.created_at,
            a.id;
$$;

-- As in 20261227030000_staff_cover_and_handover.sql, and someone who stops being staff
-- also leaves their teams.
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
  update public.staff_team_members set ended_at = now()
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

insert into public.audit_actions (action, category, visible_to_subjects, record_history) values
  ('staff_team.created', 'staffing', false, true),
  ('staff_team.updated', 'staffing', false, true),
  ('staff_team.archived', 'staffing', false, true);

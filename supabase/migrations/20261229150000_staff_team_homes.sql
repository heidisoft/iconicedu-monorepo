-- Home teams and specialist teams (ADR-036 §7–§10).
--
-- * A team can also look after families and tutors: their home team. A family's home-team
--   members count as the family's team in dedicated_staff(), after its own lead and team.
-- * A team never picks an owner: dedicated_support_owner() chooses only among people
--   assigned to the family directly.
-- * A booking adds its classroom to the family's and the tutor's home teams, and gives the
--   classroom the family's lead when it has none (add_classroom_to_home_teams()).
-- * An organization can send a support category to a team. Requests in it have no automatic
--   owner; the team's support staff follow them instead. Never for confidential requests.
-- * A new category, tutor_pay, for tutors' pay and payout questions.
--
-- As before, nothing here gives a permission. Only the API reads and writes these tables.

create table public.staff_team_families (
  id uuid primary key default public.uuid_generate_v7(),
  org_id uuid not null,
  team_id uuid not null,
  family_id uuid not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  ended_at timestamptz,
  ended_by uuid,
  foreign key (org_id, team_id) references public.staff_teams (org_id, id) on delete cascade,
  foreign key (org_id, family_id) references public.families (org_id, id) on delete cascade
);

create unique index staff_team_families_family_key
  on public.staff_team_families (team_id, family_id) where ended_at is null;
create index staff_team_families_family_idx
  on public.staff_team_families (family_id) where ended_at is null;

create table public.staff_team_tutors (
  id uuid primary key default public.uuid_generate_v7(),
  org_id uuid not null,
  team_id uuid not null,
  tutor_profile_id uuid not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  ended_at timestamptz,
  ended_by uuid,
  foreign key (org_id, team_id) references public.staff_teams (org_id, id) on delete cascade,
  foreign key (org_id, tutor_profile_id) references public.profiles (org_id, id) on delete cascade
);

create unique index staff_team_tutors_tutor_key
  on public.staff_team_tutors (team_id, tutor_profile_id) where ended_at is null;
create index staff_team_tutors_tutor_idx
  on public.staff_team_tutors (tutor_profile_id) where ended_at is null;

alter table public.support_requests drop constraint support_requests_category_check;
alter table public.support_requests add constraint support_requests_category_check check (
  category in (
    'general', 'billing', 'scheduling', 'classes', 'technical', 'tutor_pay', 'class_request',
    'confidential'
  )
);

create table public.support_category_teams (
  org_id uuid not null references public.orgs(id) on delete cascade,
  category text not null check (
    category in (
      'general', 'billing', 'scheduling', 'classes', 'technical', 'tutor_pay', 'class_request'
    )
  ),
  team_id uuid not null,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (org_id, category),
  foreign key (org_id, team_id) references public.staff_teams (org_id, id) on delete cascade
);

alter table public.staff_team_families enable row level security;
alter table public.staff_team_tutors enable row level security;
alter table public.support_category_teams enable row level security;
-- No policies: only the API reads and writes these.
revoke all on public.staff_team_families from public, anon, authenticated;
revoke all on public.staff_team_tutors from public, anon, authenticated;
revoke all on public.support_category_teams from public, anon, authenticated;

comment on table public.staff_team_families is
  'ADR-036 §7: the families a team looks after, as their home team.';
comment on table public.staff_team_tutors is
  'ADR-036 §7: the tutors a team looks after, as their home team. Tutors are never members.';
comment on table public.support_category_teams is
  'ADR-036 §9: the team that answers a support category. Never confidential.';

-- As in 20261229140000_staff_teams.sql, plus each family's home-team members, as `team`,
-- after the family's own lead and team, once per family.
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
  ), homes as (
    select distinct on (f.family_id, m.staff_profile_id)
           m.staff_profile_id, 'team'::text as role, null::uuid as learning_space_id,
           f.family_id, m.created_at, m.id, 1 as via_team
      from public.staff_team_families f
      join public.staff_teams t
        on t.org_id = f.org_id and t.id = f.team_id and t.archived_at is null
      join public.staff_team_members m
        on m.org_id = f.org_id and m.team_id = f.team_id and m.ended_at is null
     where f.org_id = _org_id and f.family_id = any(_family_ids) and f.ended_at is null
       and not exists (
         select 1 from direct d
          where d.staff_profile_id = m.staff_profile_id and d.family_id = f.family_id
       )
     order by f.family_id, m.staff_profile_id, m.created_at, m.id
  )
  select a.staff_profile_id, a.role, a.learning_space_id, a.family_id
    from (
      select * from direct union all select * from teams union all select * from homes
    ) a
   where public.is_available_org_staff(_org_id, a.staff_profile_id)
   order by a.learning_space_id is null,
            array_position(_family_ids, a.family_id),
            a.role <> 'lead',
            a.via_team,
            a.created_at,
            a.id;
$$;

-- As in 20261227010000_route_to_dedicated_staff.sql, choosing only among people assigned to
-- the families directly: a home team is told, and never picked for (ADR-036 §7).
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
       and public.has_org_permission_for_user(_org_id, a.auth_user_id, 'support.answer')
       and a.id is distinct from
           (select account_id from public.profiles where id = _requester_profile_id)
     order by s.family_id, s.place
  )
  select (array_agg(staff_profile_id))[1]
    from first_able
  having count(distinct staff_profile_id) = 1
     and count(*) = (select count(*) from families);
$$;

-- The available members of the tutor's home teams, in the order they joined (ADR-036 §10).
-- The caller checks what each of them may do.
create or replace function public.tutor_home_staff(_org_id uuid, _tutor_profile_id uuid)
returns table (staff_profile_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select x.staff_profile_id
    from (
      select distinct on (m.staff_profile_id) m.staff_profile_id, m.created_at, m.id
        from public.staff_team_tutors tt
        join public.staff_teams t
          on t.org_id = tt.org_id and t.id = tt.team_id and t.archived_at is null
        join public.staff_team_members m
          on m.org_id = tt.org_id and m.team_id = tt.team_id and m.ended_at is null
       where tt.org_id = _org_id and tt.tutor_profile_id = _tutor_profile_id
         and tt.ended_at is null
         and m.staff_profile_id <> _tutor_profile_id
       order by m.staff_profile_id, m.created_at, m.id
    ) x
   where public.is_available_org_staff(_org_id, x.staff_profile_id)
   order by x.created_at, x.id;
$$;

-- The team an organization sends this category to, when it is active. Never confidential.
create or replace function public.support_category_team(_org_id uuid, _category text)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select t.id
    from public.support_category_teams c
    join public.staff_teams t
      on t.org_id = c.org_id and t.id = c.team_id and t.archived_at is null
   where c.org_id = _org_id and c.category = _category and _category <> 'confidential';
$$;

-- As in 20261227030000_staff_cover_and_handover.sql, except that a request in a category an
-- organization sends to a team has no automatic owner: the team's members who answer
-- support follow it, and an available owner it had stays on as a follower (ADR-036 §9).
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
       where m.org_id = req.org_id and m.team_id = v_team and m.ended_at is null
         and public.is_available_org_staff(req.org_id, m.staff_profile_id)
         and public.has_org_permission_for_user(req.org_id, a.auth_user_id, 'support.answer')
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

-- For the API: after a request moves into a category sent to a team, route it there. Does
-- nothing, and says so, for any other category.
create or replace function public.route_support_request_to_team(p_request_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  req public.support_requests;
begin
  select * into req from public.support_requests where id = p_request_id;
  if req.id is null or public.support_category_team(req.org_id, req.category) is null then
    return false;
  end if;
  perform public.support_route_request(req.id, clock_timestamp());
  return true;
end;
$$;

revoke all on function public.route_support_request_to_team(uuid)
  from public, anon, authenticated;
grant execute on function public.route_support_request_to_team(uuid) to service_role;

-- A booking's classroom joins the active teams of its family and its tutor, and gets the
-- family's lead when it has none (ADR-036 §8). Safe to call again. Returns the lead it gave,
-- if any, so the caller can tell them.
create or replace function public.add_classroom_to_home_teams(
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
#variable_conflict use_column
declare
  v_title text;
  v_lead uuid;
begin
  -- The same lock as save_staff_assignments(), so the two take turns.
  select ls.title into v_title from public.learning_spaces ls
   where ls.id = p_learning_space_id and ls.org_id = p_org_id and ls.deleted_at is null
     for no key update;
  if not found then
    return;
  end if;

  insert into public.staff_team_classrooms (org_id, team_id, learning_space_id)
  select distinct p_org_id, homes.team_id, p_learning_space_id
    from (
      select f.team_id from public.staff_team_families f
       where f.org_id = p_org_id and f.family_id = p_family_id and f.ended_at is null
      union
      select tt.team_id from public.staff_team_tutors tt
       where tt.org_id = p_org_id and tt.tutor_profile_id = p_tutor_profile_id
         and tt.ended_at is null
    ) homes
    join public.staff_teams t
      on t.org_id = p_org_id and t.id = homes.team_id and t.archived_at is null
  on conflict do nothing;

  if exists (
    select 1 from public.staff_assignments s
     where s.learning_space_id = p_learning_space_id and s.role = 'lead' and s.ended_at is null
  ) then
    return;
  end if;
  select s.staff_profile_id into v_lead from public.staff_assignments s
   where s.org_id = p_org_id and s.family_id = p_family_id and s.role = 'lead'
     and s.ended_at is null;
  if v_lead is null or not public.is_active_org_staff(p_org_id, v_lead) then
    return;
  end if;
  -- They may already be on the classroom's team; then they stay as they are.
  insert into public.staff_assignments as added (org_id, staff_profile_id, role, learning_space_id)
  values (p_org_id, v_lead, 'lead', p_learning_space_id)
  on conflict do nothing
  returning added.id into assignment_id;
  if assignment_id is null then
    return;
  end if;
  insert into public.audit_events (source, org_id, action, target_type, target_id, details)
  values ('database',
    p_org_id, 'staff_assignments.updated', 'learning_space', p_learning_space_id::text,
    jsonb_build_object(
      'name', v_title, 'fromBooking', true, 'before', '[]'::jsonb,
      'after', jsonb_build_array(jsonb_build_object('profileId', v_lead, 'role', 'lead')))
  );
  staff_profile_id := v_lead;
  target_name := v_title;
  return next;
end;
$$;

revoke all on function public.tutor_home_staff(uuid, uuid) from public, anon, authenticated;
revoke all on function public.support_category_team(uuid, text) from public, anon, authenticated;
revoke all on function public.add_classroom_to_home_teams(uuid, uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.tutor_home_staff(uuid, uuid) to service_role;
grant execute on function public.support_category_team(uuid, text) to service_role;
grant execute on function public.add_classroom_to_home_teams(uuid, uuid, uuid, uuid)
  to service_role;

insert into public.audit_actions (action, category, visible_to_subjects, record_history) values
  ('support_routing.updated', 'staffing', false, true);

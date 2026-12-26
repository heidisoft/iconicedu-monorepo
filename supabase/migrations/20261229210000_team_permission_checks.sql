-- ADR-037 step 2: one check for "may this person do this, here?".
--
-- A permission holds on a record when the person's role grants it (everywhere), or when a
-- team they are an active member of grants it and looks after that record (only there).
-- A team looks after exactly its classroom, family and tutor rows; nothing is worked out
-- from them. Checks with no record keep using has_org_permission_for_user, so a team grant
-- never opens an organization-wide action.

-- The teams a person is an active member of, with what they grant.
create or replace function public.my_staff_teams_for_user(_org_id uuid, _auth_user_id uuid)
returns table (team_id uuid, permissions text[])
language sql
stable
security definer
set search_path = public
as $$
  select t.id, t.permissions
    from public.accounts a
    join public.profiles p on p.account_id = a.id and p.org_id = a.org_id
    join public.staff_team_members m
      on m.org_id = p.org_id and m.staff_profile_id = p.id and m.ended_at is null
    join public.staff_teams t
      on t.org_id = m.org_id and t.id = m.team_id and t.archived_at is null
   where a.org_id = _org_id
     and a.auth_user_id = _auth_user_id
     and a.status = 'active'
     and a.deleted_at is null
     and p.deleted_at is null
     and _auth_user_id is not null
     and public.is_active_org_staff(_org_id, p.id);
$$;

-- The records of one kind ('classroom', 'family' or 'tutor') the person may act on
-- through their teams with this permission. Role holders act everywhere; callers check
-- the role first.
create or replace function public.team_scope_for_user(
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
  with mine as (
    select team_id from public.my_staff_teams_for_user(_org_id, _auth_user_id)
     where _permission = any (permissions)
  )
  select c.learning_space_id from public.staff_team_classrooms c join mine using (team_id)
   where _target_kind = 'classroom' and c.org_id = _org_id and c.ended_at is null
  union
  select f.family_id from public.staff_team_families f join mine using (team_id)
   where _target_kind = 'family' and f.org_id = _org_id and f.ended_at is null
  union
  select s.tutor_profile_id from public.staff_team_tutors s join mine using (team_id)
   where _target_kind = 'tutor' and s.org_id = _org_id and s.ended_at is null;
$$;

create or replace function public.has_permission_on_for_user(
  _org_id uuid,
  _auth_user_id uuid,
  _permission text,
  _target_kind text,
  _target_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.has_org_permission_for_user(_org_id, _auth_user_id, _permission)
      or (
        _target_id is not null
        and _target_id in (
          select public.team_scope_for_user(_org_id, _auth_user_id, _permission, _target_kind)
        )
      );
$$;

-- For RLS and Realtime: the signed-in person.
create or replace function public.has_permission_on(
  _org_id uuid,
  _permission text,
  _target_kind text,
  _target_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.has_permission_on_for_user(
    _org_id, auth.uid(), _permission, _target_kind, _target_id
  );
$$;

-- The keys a person holds through at least one team, whatever it looks after. Used to open
-- an area whose records are then filtered by team_scope_for_user.
create or replace function public.team_permissions_for_user(_org_id uuid, _auth_user_id uuid)
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(distinct key order by key), '{}')
    from public.my_staff_teams_for_user(_org_id, _auth_user_id) t,
         unnest(t.permissions) as key;
$$;

revoke all on function public.my_staff_teams_for_user(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.team_scope_for_user(uuid, uuid, text, text)
  from public, anon, authenticated;
revoke all on function public.has_permission_on_for_user(uuid, uuid, text, text, uuid)
  from public, anon, authenticated;
revoke all on function public.has_permission_on(uuid, text, text, uuid)
  from public, anon;
revoke all on function public.team_permissions_for_user(uuid, uuid)
  from public, anon, authenticated;

grant execute on function public.my_staff_teams_for_user(uuid, uuid) to service_role;
grant execute on function public.team_scope_for_user(uuid, uuid, text, text) to service_role;
grant execute on function
  public.has_permission_on_for_user(uuid, uuid, text, text, uuid) to service_role;
grant execute on function public.has_permission_on(uuid, text, text, uuid)
  to authenticated, service_role;
grant execute on function public.team_permissions_for_user(uuid, uuid) to service_role;

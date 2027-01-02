-- Dedicated staff (ADR-029): who looks after a family or a classroom.
--
-- * An assignment says who is responsible. It gives no permission: nothing in row-level
--   security or has_org_permission() reads this table.
-- * One lead and any number of team members for each family and each classroom. Changing
--   someone's part ends their row and adds another, so the rows that ended are a history.
-- * dedicated_staff() is the one place that says who can act for a target now. The caller
--   still checks the permission the work needs.
-- * staff.assign, the permission to change this, is checked by apps/api only.

-- An organization that chose its own Admin set keeps the default's meaning: its admins
-- who change people can also say who looks after them.
update public.org_builtin_role_permissions
   set permissions = permissions || '["staff.assign"]'::jsonb, updated_at = now()
 where role_key = 'admin' and permissions ? 'users.update'
   and not permissions ? 'staff.assign';

create table public.staff_assignments (
  id uuid primary key default public.uuid_generate_v7(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  staff_profile_id uuid not null,
  role text not null check (role in ('lead', 'team')),
  family_id uuid,
  learning_space_id uuid,
  created_at timestamptz not null default now(),
  -- Accounts, as in org_audit_events: kept when the account goes.
  created_by uuid,
  ended_at timestamptz,
  ended_by uuid,
  constraint staff_assignments_one_target check (num_nonnulls(family_id, learning_space_id) = 1),
  -- Each pair is checked together, so nobody is assigned across organizations.
  foreign key (org_id, staff_profile_id) references public.profiles (org_id, id) on delete cascade,
  foreign key (org_id, family_id) references public.families (org_id, id) on delete cascade,
  foreign key (org_id, learning_space_id)
    references public.learning_spaces (org_id, id) on delete cascade
);

create unique index staff_assignments_family_lead_key
  on public.staff_assignments (family_id) where role = 'lead' and ended_at is null;
create unique index staff_assignments_classroom_lead_key
  on public.staff_assignments (learning_space_id) where role = 'lead' and ended_at is null;
create unique index staff_assignments_family_person_key
  on public.staff_assignments (family_id, staff_profile_id) where ended_at is null;
create unique index staff_assignments_classroom_person_key
  on public.staff_assignments (learning_space_id, staff_profile_id) where ended_at is null;
create index staff_assignments_person_idx
  on public.staff_assignments (org_id, staff_profile_id) where ended_at is null;

alter table public.staff_assignments enable row level security;
-- No policies: only the API reads this, and only save_staff_assignments() writes it.
revoke all on public.staff_assignments from public, anon, authenticated, service_role;
grant select on public.staff_assignments to service_role;

-- Someone who runs the organization and can act today.
create or replace function public.is_active_org_staff(_org_id uuid, _profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.profiles p
      join public.accounts a on a.id = p.account_id
      join public.user_roles r on r.account_id = a.id and r.org_id = p.org_id
     where p.id = _profile_id and p.org_id = _org_id and p.deleted_at is null
       and a.status = 'active' and a.deleted_at is null
       and r.role_key in ('owner', 'admin', 'staff') and r.deleted_at is null
  );
$$;

-- The people who can act, in the order to try them: the classroom's, then each family's;
-- the lead first, then the team by when they were added. Someone may appear once for each
-- target, so the caller can tell whose staff they are.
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
  select s.staff_profile_id, s.role, s.learning_space_id, s.family_id
    from public.staff_assignments s
   where s.org_id = _org_id and s.ended_at is null
     and (s.learning_space_id = _learning_space_id or s.family_id = any(_family_ids))
     and public.is_active_org_staff(_org_id, s.staff_profile_id)
   order by s.learning_space_id is null,
            array_position(_family_ids, s.family_id),
            s.role <> 'lead',
            s.created_at,
            s.id;
$$;

-- Replaces the staff of one target, and records it. Refused when the assignments are not
-- the ones the caller was looking at (PT409). Returns who was given a new part.
create or replace function public.save_staff_assignments(
  p_org_id uuid,
  p_family_id uuid,
  p_learning_space_id uuid,
  p_lead uuid,
  p_team uuid[],
  p_expected uuid[],
  p_actor_account_id uuid
)
returns table (assignment_id uuid, staff_profile_id uuid, role text, target_name text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_name text;
  v_current uuid[];
  v_expected uuid[];
  v_before jsonb;
  v_after jsonb;
  v_person record;
begin
  if num_nonnulls(p_family_id, p_learning_space_id) <> 1 then
    raise exception 'Choose one family or classroom' using errcode = 'P0001';
  end if;
  -- Holding the target makes two saves take turns, also when it has nobody yet.
  if p_family_id is not null then
    select f.display_name into v_name from public.families f
     where f.id = p_family_id and f.org_id = p_org_id and f.deleted_at is null
       for no key update;
  else
    select l.title into v_name from public.learning_spaces l
     where l.id = p_learning_space_id and l.org_id = p_org_id and l.deleted_at is null
       for no key update;
  end if;
  if not found then
    raise exception 'Family or classroom not found' using errcode = 'P0002';
  end if;

  select coalesce(array_agg(s.id order by s.id), '{}'),
         coalesce(jsonb_agg(jsonb_build_object('profileId', s.staff_profile_id, 'role', s.role)
                            order by s.role <> 'lead', s.created_at, s.id), '[]')
    into v_current, v_before
    from public.staff_assignments s
   where s.org_id = p_org_id and s.ended_at is null
     and (s.family_id = p_family_id or s.learning_space_id = p_learning_space_id);
  select coalesce(array_agg(distinct e order by e), '{}') into v_expected
    from unnest(p_expected) e;
  if v_current <> v_expected then
    raise exception 'Someone else changed these staff. Reload to see who is assigned now.'
      using errcode = 'PT409';
  end if;

  update public.staff_assignments s
     set ended_at = now(), ended_by = p_actor_account_id
   where s.id = any(v_current)
     and not coalesce(
       (s.role = 'lead' and s.staff_profile_id = p_lead)
       or (s.role = 'team' and s.staff_profile_id = any(p_team)), false);

  for v_person in
    select w.profile_id, w.part
      from (
        select p_lead as profile_id, 'lead' as part, 0::bigint as place
        union all
        select t.profile_id, 'team', t.place
          from unnest(p_team) with ordinality as t(profile_id, place)
      ) w
     where w.profile_id is not null
       and not exists (
         select 1 from public.staff_assignments s
          where s.id = any(v_current) and s.ended_at is null
            and s.staff_profile_id = w.profile_id and s.role = w.part
       )
     order by w.place
  loop
    -- Someone already assigned may stay while suspended, but gets no new part.
    if not public.is_active_org_staff(p_org_id, v_person.profile_id) then
      raise exception 'Only active owners, admins and staff can be assigned'
        using errcode = 'P0001';
    end if;
    insert into public.staff_assignments as added
      (org_id, staff_profile_id, role, family_id, learning_space_id, created_at, created_by)
    values
      (p_org_id, v_person.profile_id, v_person.part, p_family_id, p_learning_space_id,
       -- Not now(): the team keeps the order it was given in.
       clock_timestamp(), p_actor_account_id)
    returning added.id into assignment_id;
    staff_profile_id := v_person.profile_id;
    role := v_person.part;
    target_name := v_name;
    return next;
  end loop;

  select coalesce(jsonb_agg(jsonb_build_object('profileId', s.staff_profile_id, 'role', s.role)
                            order by s.role <> 'lead', s.created_at, s.id), '[]')
    into v_after
    from public.staff_assignments s
   where s.org_id = p_org_id and s.ended_at is null
     and (s.family_id = p_family_id or s.learning_space_id = p_learning_space_id);
  if v_after is distinct from v_before then
    insert into public.org_audit_events
      (org_id, actor_account_id, action, target_type, target_id, details)
    values (
      p_org_id, p_actor_account_id, 'staff_assignments.updated',
      case when p_family_id is not null then 'family' else 'learning_space' end,
      coalesce(p_family_id, p_learning_space_id)::text,
      jsonb_build_object('name', v_name, 'before', v_before, 'after', v_after)
    );
  end if;
end;
$$;

revoke all on function public.is_active_org_staff(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.dedicated_staff(uuid, uuid, uuid[])
  from public, anon, authenticated;
revoke all on function public.save_staff_assignments(uuid, uuid, uuid, uuid, uuid[], uuid[], uuid)
  from public, anon, authenticated;
grant execute on function public.is_active_org_staff(uuid, uuid) to service_role;
grant execute on function public.dedicated_staff(uuid, uuid, uuid[]) to service_role;
grant execute on function
  public.save_staff_assignments(uuid, uuid, uuid, uuid, uuid[], uuid[], uuid) to service_role;

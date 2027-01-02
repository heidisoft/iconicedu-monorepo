-- Families see their contact (ADR-029, phase 5): the lead of their family, and the leads of
-- their children's classrooms.
--
-- * What they see is a setting with three values, strictest first:
--     hidden   no contact is shown;
--     support  shown, and messages go through support;
--     direct   shown, and the family may also start a direct message.
-- * The organization's choice is policies.messaging.familyContact (hidden when it isn't
--   set). A family or a classroom can have its own. When both have one, the stricter
--   applies to that classroom's contact.
-- * family_contacts() is the one place that decides, for the screens and for who may be
--   messaged, so the two can't disagree.

create table public.family_contact_rules (
  id uuid primary key default public.uuid_generate_v7(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  family_id uuid unique,
  learning_space_id uuid unique,
  rule text not null check (rule in ('hidden', 'support', 'direct')),
  updated_at timestamptz not null default now(),
  -- An account, as in org_audit_events: kept when the account goes.
  updated_by uuid,
  constraint family_contact_rules_one_target check (num_nonnulls(family_id, learning_space_id) = 1),
  foreign key (org_id, family_id) references public.families (org_id, id) on delete cascade,
  foreign key (org_id, learning_space_id)
    references public.learning_spaces (org_id, id) on delete cascade
);
alter table public.family_contact_rules enable row level security;
-- No policies: a parent must not learn that a contact is hidden from them.
revoke all on public.family_contact_rules from public, anon, authenticated, service_role;
grant select on public.family_contact_rules to service_role;

create or replace function public.org_family_contact_rule(_org_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select o.policies #>> '{messaging,familyContact}'
      from public.org_member_policies o
     where o.org_id = _org_id
       and o.policies #>> '{messaging,familyContact}' in ('support', 'direct')
  ), 'hidden');
$$;

-- The strictest of the rules set for these targets, or the organization's when none is.
create or replace function public.family_contact_rule(
  _org_id uuid,
  _learning_space_id uuid,
  _family_ids uuid[]
)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select r.rule from public.family_contact_rules r
     where r.org_id = _org_id
       and (r.learning_space_id = _learning_space_id or r.family_id = any(_family_ids))
     order by array_position(array['hidden', 'support', 'direct'], r.rule)
     limit 1
  ), public.org_family_contact_rule(_org_id));
$$;

-- The contacts one parent sees. While one is away their messages go through support, where
-- someone covers. A tutor is messaged only through a class they teach, whatever this says.
create or replace function public.family_contacts(_org_id uuid, _guardian_profile_id uuid)
returns table (
  staff_profile_id uuid,
  family_id uuid,
  learning_space_id uuid,
  messaging text,
  away_until date,
  cover_profile_id uuid
)
language sql
stable
security definer
set search_path = public
as $$
  with me as (
    select p.account_id from public.profiles p
     where p.id = _guardian_profile_id and p.org_id = _org_id
       and p.kind = 'guardian' and p.deleted_at is null
  ),
  links as (
    select l.family_id, l.child_account_id
      from public.family_links l join me on me.account_id = l.guardian_account_id
     where l.org_id = _org_id and l.deleted_at is null
  ),
  targets as (
    select l.family_id, null::uuid as learning_space_id,
           public.family_contact_rule(_org_id, null, array[l.family_id]) as rule
      from links l group by l.family_id
    union all
    select null, ls.id, public.family_contact_rule(_org_id, ls.id, array_agg(distinct l.family_id))
      from links l
      join public.profiles child
        on child.account_id = l.child_account_id and child.org_id = _org_id
       and child.kind = 'child' and child.deleted_at is null
      join public.learning_space_participants sp
        on sp.profile_id = child.id and sp.org_id = _org_id and sp.deleted_at is null
      join public.learning_spaces ls
        on ls.id = sp.learning_space_id and ls.org_id = _org_id
       and not public.is_learning_space_archived(ls.status, ls.archived_at, ls.deleted_at)
     group by ls.id
  )
  select s.staff_profile_id, t.family_id, t.learning_space_id,
         case when t.rule = 'direct' and away.until is null
                   and lead.kind not in ('educator', 'child')
              then 'direct' else 'support' end,
         away.until,
         case when away.until is not null then (
           select d.staff_profile_id
             from public.dedicated_staff(_org_id, t.learning_space_id, array[t.family_id]) d
            limit 1
         ) end
    from targets t
    join public.staff_assignments s
      on s.org_id = _org_id and s.role = 'lead' and s.ended_at is null
     and (s.family_id = t.family_id or s.learning_space_id = t.learning_space_id)
    join public.profiles lead on lead.id = s.staff_profile_id
    cross join lateral (select public.staff_away_until(_org_id, s.staff_profile_id) as until) away
   where t.rule <> 'hidden'
     and public.is_active_org_staff(_org_id, s.staff_profile_id)
     -- Someone who is also a parent isn't their own contact.
     and lead.account_id not in (select account_id from me)
   order by t.family_id is null, s.created_at, s.id;
$$;

-- The parents who see this person as the contact of any of these families and classrooms.
create or replace function public.parents_with_contact(
  _org_id uuid,
  _staff_profile_id uuid,
  _family_ids uuid[],
  _learning_space_ids uuid[]
)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select parent.id
    from public.profiles parent
   where parent.org_id = _org_id and parent.kind = 'guardian' and parent.deleted_at is null
     and exists (
       select 1 from public.family_links l
        where l.org_id = _org_id and l.guardian_account_id = parent.account_id
          and l.deleted_at is null
          and (l.family_id = any(_family_ids) or exists (
            select 1 from public.profiles child
              join public.learning_space_participants sp
                on sp.profile_id = child.id and sp.deleted_at is null
             where child.account_id = l.child_account_id and child.org_id = _org_id
               and sp.learning_space_id = any(_learning_space_ids)
          ))
     )
     and exists (
       select 1 from public.family_contacts(_org_id, parent.id) c
        where c.staff_profile_id = _staff_profile_id
          and (c.family_id = any(_family_ids) or c.learning_space_id = any(_learning_space_ids))
     );
$$;

-- Sets one target's own rule, or removes it (null) so the organization's applies.
create or replace function public.set_family_contact_rule(
  p_org_id uuid,
  p_family_id uuid,
  p_learning_space_id uuid,
  p_rule text,
  p_actor_account_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_before text;
begin
  if num_nonnulls(p_family_id, p_learning_space_id) <> 1 then
    raise exception 'Choose one family or classroom' using errcode = 'P0001';
  end if;
  -- Locked, so two saves take turns and the audit log is right about what came before.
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
  select r.rule into v_before from public.family_contact_rules r
   where r.family_id = p_family_id or r.learning_space_id = p_learning_space_id;
  if v_before is not distinct from p_rule then
    return;
  end if;
  delete from public.family_contact_rules r
   where r.family_id = p_family_id or r.learning_space_id = p_learning_space_id;
  if p_rule is not null then
    insert into public.family_contact_rules (org_id, family_id, learning_space_id, rule, updated_by)
    values (p_org_id, p_family_id, p_learning_space_id, p_rule, p_actor_account_id);
  end if;
  insert into public.org_audit_events
    (org_id, actor_account_id, action, target_type, target_id, details)
  values (p_org_id, p_actor_account_id, 'family_contact.updated',
          case when p_family_id is not null then 'family' else 'classroom' end,
          coalesce(p_family_id, p_learning_space_id)::text,
          jsonb_build_object('name', v_name, 'before', v_before, 'after', p_rule));
end;
$$;

-- As in 20261214140000_direct_message_connections.sql, plus the contacts a parent may
-- message directly.
CREATE OR REPLACE FUNCTION public.direct_message_connected_profile_ids(p_org_id uuid, p_profile_id uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with me as (
    select p.id, p.org_id, p.kind, p.account_id
    from public.profiles p
    where p.id = p_profile_id and p.org_id = p_org_id and p.deleted_at is null
  ),
  family as (
    select p.id, p.kind
    from me
    join public.family_links fl
      on fl.org_id = me.org_id
     and fl.deleted_at is null
     and (
       (me.kind = 'guardian' and fl.guardian_account_id = me.account_id)
       or (me.kind = 'child' and fl.child_account_id = me.account_id)
     )
    join public.profiles p
      on p.org_id = me.org_id
     and p.deleted_at is null
     and (
       (me.kind = 'guardian' and p.kind = 'child' and p.account_id = fl.child_account_id)
       or (me.kind = 'child' and p.kind = 'guardian' and p.account_id = fl.guardian_account_id)
     )
  ),
  -- A parent's classes are their children's, whether or not the parent was added too.
  class_people as (
    select id from me
    union
    select id from family where kind = 'child'
  ),
  classes as (
    select ls.id
    from public.learning_spaces ls
    where ls.org_id = p_org_id
      and not public.is_learning_space_archived(ls.status, ls.archived_at, ls.deleted_at)
      and ls.id in (
        select lsp.learning_space_id
        from public.learning_space_participants lsp
        join class_people on class_people.id = lsp.profile_id
        where lsp.org_id = p_org_id and lsp.deleted_at is null
        union
        select coalesce(lsc.learning_space_id, c.primary_entity_id)
        from public.channel_members cm
        join class_people on class_people.id = cm.profile_id
        join public.channels c on c.id = cm.channel_id and c.kind = 'channel'
        left join public.learning_space_channels lsc on lsc.channel_id = c.id
        where cm.org_id = p_org_id and cm.deleted_at is null
      )
  )
  select id from family
  union
  select p.id
  from classes
  cross join lateral public.learning_space_member_profile_ids(classes.id) member(profile_id)
  join public.profiles p on p.id = member.profile_id
  where p.org_id = p_org_id
    and p.deleted_at is null
    and p.kind in ('educator', 'staff')
    and p.id <> p_profile_id
  union
  select pair.contact_profile_id
  from classes
  cross join lateral public.learning_space_tutor_contact_pairs(classes.id) pair
  where pair.educator_profile_id = p_profile_id
  union
  select contact.staff_profile_id
  from public.family_contacts(p_org_id, p_profile_id) contact
  where contact.messaging = 'direct'
$function$;

revoke all on function public.org_family_contact_rule(uuid) from public, anon, authenticated;
revoke all on function public.family_contact_rule(uuid, uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.family_contacts(uuid, uuid) from public, anon, authenticated;
revoke all on function public.parents_with_contact(uuid, uuid, uuid[], uuid[]) from public, anon, authenticated;
revoke all on function public.set_family_contact_rule(uuid, uuid, uuid, text, uuid)
  from public, anon, authenticated;
grant execute on function public.org_family_contact_rule(uuid) to service_role;
grant execute on function public.family_contact_rule(uuid, uuid, uuid[]) to service_role;
grant execute on function public.family_contacts(uuid, uuid) to service_role;
grant execute on function public.parents_with_contact(uuid, uuid, uuid[], uuid[]) to service_role;
grant execute on function public.set_family_contact_rule(uuid, uuid, uuid, text, uuid) to service_role;

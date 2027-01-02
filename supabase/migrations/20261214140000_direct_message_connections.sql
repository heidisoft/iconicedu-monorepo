-- Who a tutor, parent or student can start a direct message with: people connected to
-- them by an active class, and their own family. Read by GET /channels/dm-contacts.
-- Organization messaging rules are applied on top of this in apps/api.
--
-- Other families in a group class are left out on purpose: a parent or student is never
-- offered another family's parents or children.
create or replace function public.direct_message_connected_profile_ids(
  p_org_id uuid,
  p_profile_id uuid
)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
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
$$;

revoke all on function public.direct_message_connected_profile_ids(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.direct_message_connected_profile_ids(uuid, uuid)
  to service_role;

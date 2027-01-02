-- Group messages (ADR-028 §6). A direct message is never turned into a group: adding
-- someone starts a new conversation that remembers where it came from.
-- apps/api decides who may be in one; these functions keep each change whole.

alter table public.channels
  add column if not exists continued_from_channel_id uuid
    references public.channels (id) on delete set null;
comment on column public.channels.continued_from_channel_id is
  'The direct or group message this group was started from. Shown only to people who were in it.';
create index if not exists channels_continued_from_idx
  on public.channels (continued_from_channel_id)
  where continued_from_channel_id is not null;

-- Each tutor in the group still teaches someone in it, the rule it was started under.
-- A group without parents or students isn't tied to a class.
create or replace function public.group_message_has_active_class(p_channel_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with people as (
    select p.id, p.org_id, p.kind
      from public.channel_members cm
      join public.profiles p on p.id = cm.profile_id and p.deleted_at is null
     where cm.channel_id = p_channel_id and cm.deleted_at is null
  )
  select not exists (select 1 from people where kind in ('child', 'guardian'))
      or not exists (
        select 1 from people tutor
         where tutor.kind = 'educator'
           and not exists (
             select 1 from people contact
              where contact.kind in ('child', 'guardian')
                and public.tutor_contact_has_active_class(tutor.org_id, tutor.id, contact.id)
           )
      );
$$;
revoke all on function public.group_message_has_active_class(uuid)
  from public, anon, authenticated;

/*
 * Opens the group these people already have, or starts one, in one step. The caller has
 * checked who may be in it. One the class lifecycle archived is reopened; one archived by
 * hand stays closed.
 */
create or replace function public.start_group_message(
  p_org_id uuid,
  p_actor_profile_id uuid,
  p_profile_ids uuid[],
  p_continued_from_channel_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  member_ids uuid[];
  group_key text;
  group_id uuid;
begin
  select array_agg(distinct id order by id) into member_ids from unnest(p_profile_ids) id;
  if coalesce(array_length(member_ids, 1), 0) not between 3 and 9
     or not (p_actor_profile_id = any(member_ids))
     or (select count(*) from public.profiles p
          where p.id = any(member_ids) and p.org_id = p_org_id and p.deleted_at is null)
        <> array_length(member_ids, 1) then
    raise exception 'A group needs three to nine people from one academy' using errcode = '22023';
  end if;
  group_key := 'gdm:' || encode(sha256(convert_to(array_to_string(member_ids, ','), 'UTF8')), 'hex');

  insert into public.channels (
    org_id, kind, topic, visibility, purpose, status, dm_key, posting_policy_kind,
    allow_threads, allow_reactions, continued_from_channel_id, ui_defaults,
    created_by_profile_id, created_by, updated_by
  )
  values (
    p_org_id, 'group_dm', 'Group message', 'private', 'general', 'active', group_key,
    'members-only', true, true, p_continued_from_channel_id,
    '{"messageUiThemeKey": "classic", "defaultRightPanelOpen": false, "defaultRightPanelKey": "channel_info"}',
    p_actor_profile_id, p_actor_profile_id, p_actor_profile_id
  )
  on conflict (org_id, dm_key) where dm_key is not null and deleted_at is null do nothing
  returning id into group_id;

  if group_id is not null then
    insert into public.channel_members (org_id, channel_id, profile_id, joined_at, created_by, updated_by)
    select p_org_id, group_id, id, now(), p_actor_profile_id, p_actor_profile_id
      from unnest(member_ids) id;
    return jsonb_build_object('channelId', group_id, 'created', true);
  end if;

  select c.id into group_id from public.channels c
   where c.org_id = p_org_id and c.dm_key = group_key and c.deleted_at is null;
  update public.channels c
     set status = 'active', archived_at = null, updated_at = now(), updated_by = p_actor_profile_id
   where c.id = group_id and c.status = 'archived'
     and public.is_class_lifecycle_archive_stamp(c.org_id, c.archived_at);
  return jsonb_build_object('channelId', group_id, 'created', false);
end;
$$;

/*
 * Takes someone out of a group. A student is never left without one of their guardians,
 * so the last one is told 'needs_guardian' instead. The key changes, so the same people
 * can start again later; a group with one person left is closed.
 */
create or replace function public.leave_group_message(
  p_org_id uuid,
  p_channel_id uuid,
  p_profile_id uuid
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  leaver_account uuid;
begin
  -- Two parents leaving at once are taken one after the other.
  perform 1 from public.channels c
   where c.id = p_channel_id and c.org_id = p_org_id and c.kind = 'group_dm'
     and c.deleted_at is null
   for update;
  if not found or not exists (
    select 1 from public.channel_members cm
     where cm.channel_id = p_channel_id and cm.profile_id = p_profile_id and cm.deleted_at is null
  ) then
    return 'not_member';
  end if;

  select account_id into leaver_account from public.profiles where id = p_profile_id;
  if exists (
    select 1
      from public.channel_members cm
      join public.profiles child
        on child.id = cm.profile_id and child.kind = 'child' and child.deleted_at is null
      join public.family_links mine
        on mine.org_id = p_org_id and mine.child_account_id = child.account_id
       and mine.guardian_account_id = leaver_account and mine.deleted_at is null
     where cm.channel_id = p_channel_id and cm.deleted_at is null
       and not exists (
         select 1
           from public.channel_members other
           join public.profiles guardian
             on guardian.id = other.profile_id and guardian.deleted_at is null
           join public.family_links fl
             on fl.org_id = p_org_id and fl.child_account_id = child.account_id
            and fl.guardian_account_id = guardian.account_id and fl.deleted_at is null
          where other.channel_id = p_channel_id and other.deleted_at is null
            and other.profile_id <> p_profile_id
       )
  ) then
    return 'needs_guardian';
  end if;

  update public.channel_members
     set deleted_at = now(), deleted_by = p_profile_id
   where channel_id = p_channel_id and profile_id = p_profile_id and deleted_at is null;
  update public.channels c
     set dm_key = 'gdm:' || gen_random_uuid(),
         status = case when remaining.people < 2 then 'archived' else c.status end,
         archived_at = case when remaining.people < 2 then coalesce(c.archived_at, now())
                            else c.archived_at end
    from (select count(*) as people from public.channel_members cm
           where cm.channel_id = p_channel_id and cm.deleted_at is null) remaining
   where c.id = p_channel_id;
  update public.scheduled_messages
     set status = 'canceled', lease_owner = null, lease_until = null, updated_at = now()
   where channel_id = p_channel_id and sender_profile_id = p_profile_id
     and status = 'pending' and deleted_at is null;
  return 'left';
end;
$$;

revoke all on function public.start_group_message(uuid, uuid, uuid[], uuid)
  from public, anon, authenticated;
revoke all on function public.leave_group_message(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.start_group_message(uuid, uuid, uuid[], uuid) to service_role;
grant execute on function public.leave_group_message(uuid, uuid, uuid) to service_role;

/*
 * When a class ends, a group that depended on it becomes read-only, as a direct message
 * does, and opens again with the class. Runs after sync_learning_space_archive_state
 * (triggers fire in name order), which has already changed the class's memberships.
 */
create or replace function public.sync_learning_space_group_messages()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  was_closed boolean := public.is_learning_space_archived(old.status, old.archived_at, old.deleted_at);
  is_closed boolean := public.is_learning_space_archived(new.status, new.archived_at, new.deleted_at);
  stamp timestamptz := coalesce(new.archived_at, new.deleted_at, now());
  group_id uuid;
begin
  if was_closed = is_closed then
    return null;
  end if;
  for group_id in
    select c.id
      from public.channels c
     where c.org_id = new.org_id and c.kind = 'group_dm' and c.deleted_at is null
       and c.status = case when is_closed then 'active' else 'archived' end::public.channel_status
       and exists (
         select 1
           from public.channel_members cm
           join public.profiles tutor on tutor.id = cm.profile_id and tutor.kind = 'educator'
          where cm.channel_id = c.id and cm.deleted_at is null
            and (
              exists (
                select 1 from public.learning_space_participants lsp
                 where lsp.learning_space_id = new.id and lsp.profile_id = tutor.id
              )
              or exists (
                select 1 from public.channel_members class_member
                 where class_member.profile_id = tutor.id
                   and class_member.channel_id in (
                     select public.learning_space_class_channel_ids(new.id)
                   )
              )
            )
       )
     order by c.id
     for update of c
  loop
    if is_closed and not public.group_message_has_active_class(group_id) then
      update public.channels set status = 'archived', archived_at = stamp where id = group_id;
      update public.scheduled_messages
         set status = 'canceled', lease_owner = null, lease_until = null, updated_at = now()
       where channel_id = group_id and status = 'pending' and deleted_at is null;
    elsif not is_closed and public.group_message_has_active_class(group_id) then
      update public.channels c set status = 'active', archived_at = null
       where c.id = group_id
         and (
           c.archived_at = coalesce(old.archived_at, old.deleted_at)
           or public.is_class_lifecycle_archive_stamp(c.org_id, c.archived_at)
         );
    end if;
  end loop;
  return null;
end;
$$;
revoke all on function public.sync_learning_space_group_messages()
  from public, anon, authenticated;

create trigger sync_learning_space_group_messages
  after update of status, archived_at, deleted_at on public.learning_spaces
  for each row execute function public.sync_learning_space_group_messages();

-- Old read positions of a long-closed group are cleared like a direct message's.
create or replace function public.archived_class_channel_ids_due_for_purge(p_include_archived boolean)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select ch.id
  from public.learning_spaces ls
  cross join lateral public.learning_space_class_channel_ids(ls.id) as ch(id)
  where ls.deleted_at is not null
    and ls.deleted_at < now() - interval '30 days'
  union
  select ch.id
  from public.learning_spaces ls
  cross join lateral public.learning_space_class_channel_ids(ls.id) as ch(id)
  where p_include_archived
    and ls.deleted_at is null
    and ls.archived_at is not null
    and ls.archived_at < now() - interval '365 days'
  union
  select c.id
  from public.channels c
  where p_include_archived
    and c.kind in ('dm', 'group_dm')
    and c.status = 'archived'
    and c.deleted_at is null
    and c.archived_at < now() - interval '365 days'
$$;
revoke all on function public.archived_class_channel_ids_due_for_purge(boolean)
  from public, anon, authenticated, service_role;

-- Who a channel is for, and how they come to be in it (ADR-028 §1, §8).
--
-- join_mode    invite     only the people staff add
--              open       listed in Browse channels for its audience, who join and leave
--              automatic  everyone in the audience is a member, kept in step below
-- audience_kinds  the kinds of people it is for; null means everyone
--
-- Announcements used to reach only the people added by hand, so a new parent never saw
-- them. Unread counts, notifications and mentions all read channel_members, so an
-- automatic channel fills those rows rather than being implied.

create type public.channel_join_mode as enum ('invite', 'open', 'automatic');

alter table public.channels
  add column join_mode public.channel_join_mode not null default 'invite',
  add column audience_kinds public.profile_kind[];

comment on column public.channels.join_mode is
  'invite: chosen members; open: its audience may join and leave; automatic: its audience are its members.';
comment on column public.channels.audience_kinds is
  'The kinds of people a channel is for. Null means everyone.';

-- Open channels were the public ones. Announcements are filled automatically for the
-- kinds of people already in them, so nobody new is reached by surprise: one with only
-- staff in it stays a staff channel.
update public.channels
   set join_mode = 'open'
 where kind = 'channel' and visibility = 'public'
   and purpose not in ('support', 'chass-requests', 'learning-space')
   and coalesce(primary_entity_kind, '') <> 'learning_space';

update public.channels c
   set join_mode = 'automatic',
       visibility = 'private',
       audience_kinds = (
         select case
                  when count(distinct p.kind) = 0
                    or count(distinct p.kind) filter (where p.kind <> 'system') = 4 then null
                  else array_agg(distinct p.kind) filter (where p.kind <> 'system')
                end
           from public.channel_members cm
           join public.profiles p on p.id = cm.profile_id and p.deleted_at is null
          where cm.channel_id = c.id and cm.deleted_at is null
       )
 where c.kind = 'channel' and c.purpose = 'announcements';

alter table public.channels
  add constraint channels_join_mode_fits_kind check (
    join_mode = 'invite' or (
      kind = 'channel'
      and purpose not in ('support', 'chass-requests', 'learning-space')
    )
  ),
  add constraint channels_audience_fits_join_mode check (
    audience_kinds is null
    or (cardinality(audience_kinds) > 0 and not ('system' = any(audience_kinds)))
  );

create index channels_automatic_idx on public.channels (org_id)
  where join_mode = 'automatic' and deleted_at is null;

-- Someone counts once they have finished signing up and while their account is active.
create or replace function public.is_channel_audience_member(
  _audience public.profile_kind[],
  _kind public.profile_kind,
  _account_status public.account_status,
  _onboarded_at timestamptz
)
returns boolean
language sql
immutable
as $$
  select _kind <> 'system'
     and _account_status = 'active'
     and _onboarded_at is not null
     and (_audience is null or _kind = any(_audience))
$$;

/*
 * Makes the members of automatic channels match their audience. With no arguments it
 * repairs everything; triggers pass one channel or one profile. People who leave the
 * audience keep their history: their row is marked deleted, and comes back if they do.
 */
create or replace function public.sync_automatic_channel_members(
  p_channel_id uuid default null,
  p_profile_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_added bigint;
  v_removed bigint;
begin
  with wanted as (
    select c.org_id, c.id as channel_id, p.id as profile_id
      from public.channels c
      join public.profiles p on p.org_id = c.org_id and p.deleted_at is null
      join public.accounts a on a.id = p.account_id and a.deleted_at is null
     where c.join_mode = 'automatic' and c.status = 'active' and c.deleted_at is null
       and (p_channel_id is null or c.id = p_channel_id)
       and (p_profile_id is null or p.id = p_profile_id)
       and public.is_channel_audience_member(
             c.audience_kinds, p.kind, a.status, a.onboarding_completed_at)
  )
  insert into public.channel_members (org_id, channel_id, profile_id, joined_at)
  select org_id, channel_id, profile_id, now() from wanted
  on conflict (org_id, channel_id, profile_id) do update
     set deleted_at = null, deleted_by = null, joined_at = now()
   where public.channel_members.deleted_at is not null;
  get diagnostics v_added = row_count;

  update public.channel_members cm
     set deleted_at = now(), deleted_by = null
    from public.channels c, public.profiles p
    left join public.accounts a on a.id = p.account_id
   where c.id = cm.channel_id and p.id = cm.profile_id
     and cm.deleted_at is null
     and c.join_mode = 'automatic' and c.status = 'active' and c.deleted_at is null
     and (p_channel_id is null or c.id = p_channel_id)
     and (p_profile_id is null or p.id = p_profile_id)
     and not (
       p.deleted_at is null and a.deleted_at is null and a.id is not null
       and public.is_channel_audience_member(
             c.audience_kinds, p.kind, a.status, a.onboarding_completed_at)
     );
  get diagnostics v_removed = row_count;
  return jsonb_build_object('added', v_added, 'removed', v_removed);
end;
$$;
revoke all on function public.sync_automatic_channel_members(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.sync_automatic_channel_members(uuid, uuid) to service_role;

create or replace function public.sync_automatic_members_for_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.channels c
              where c.org_id = new.org_id and c.join_mode = 'automatic' and c.deleted_at is null) then
    perform public.sync_automatic_channel_members(null, new.id);
  end if;
  return null;
end;
$$;

create or replace function public.sync_automatic_members_for_account()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile uuid;
begin
  if not exists (select 1 from public.channels c
                  where c.org_id = new.org_id and c.join_mode = 'automatic' and c.deleted_at is null) then
    return null;
  end if;
  for v_profile in select id from public.profiles where account_id = new.id loop
    perform public.sync_automatic_channel_members(null, v_profile);
  end loop;
  return null;
end;
$$;

create or replace function public.sync_automatic_members_for_channel()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.join_mode = 'automatic' then
    perform public.sync_automatic_channel_members(new.id, null);
  end if;
  return null;
end;
$$;

revoke all on function public.sync_automatic_members_for_profile() from public, anon, authenticated;
revoke all on function public.sync_automatic_members_for_account() from public, anon, authenticated;
revoke all on function public.sync_automatic_members_for_channel() from public, anon, authenticated;

create trigger profiles_sync_automatic_channels
  after insert or update of kind, deleted_at on public.profiles
  for each row execute function public.sync_automatic_members_for_profile();
create trigger accounts_sync_automatic_channels
  after update of status, deleted_at, onboarding_completed_at on public.accounts
  for each row
  when (old.status is distinct from new.status
        or old.deleted_at is distinct from new.deleted_at
        or old.onboarding_completed_at is distinct from new.onboarding_completed_at)
  execute function public.sync_automatic_members_for_account();
create trigger channels_sync_automatic_members
  after insert or update of join_mode, audience_kinds, status, deleted_at on public.channels
  for each row execute function public.sync_automatic_members_for_channel();

select public.sync_automatic_channel_members();

-- A nightly repair, for anything a trigger couldn't see (a restored backup, a bulk fix).
do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'automatic-channel-members',
      '53 3 * * *',
      'select public.sync_automatic_channel_members();'
    );
  end if;
end
$do$;

-- An open channel is found only by its audience.
create or replace function public.can_find_open_channel(_channel_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.channels c
      join public.accounts a
        on a.org_id = c.org_id and a.auth_user_id = auth.uid()
       and a.status = 'active' and a.deleted_at is null
      join public.profiles p on p.account_id = a.id and p.deleted_at is null
     where c.id = _channel_id and c.join_mode = 'open'
       and (c.audience_kinds is null or p.kind = any(c.audience_kinds))
  )
$$;
revoke all on function public.can_find_open_channel(uuid) from public, anon;
grant execute on function public.can_find_open_channel(uuid) to authenticated;

drop policy "channels select by membership or public" on public.channels;
create policy "channels select by membership or open"
  on public.channels
  for select
  to authenticated
  using (
    deleted_at is null
    and is_org_member(org_id)
    and (
      is_channel_member(id)
      or can_find_open_channel(id)
      -- Support channels are open to everyone; each person sees only their own questions.
      or (purpose = 'support' and visibility = 'public')
    )
  );

create or replace function public.resolve_conversation_access(
  _org_id uuid,
  _channel_id uuid,
  _auth_user_id uuid,
  _profile_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  ch public.channels%rowtype;
  my_account uuid;
  account_status public.account_status;
  own_profile boolean := false;
  is_member boolean := false;
  member_role text;
  profile_kind public.profile_kind;
  is_dm boolean;
  is_class boolean;
  is_public boolean;
  in_kinds boolean;
  may_announce boolean;
  may_moderate boolean;
  is_manager boolean;
  is_operational boolean := false;
  is_inside boolean;
  in_audience boolean;
  mode text := 'none';
  reason text;
  can_read boolean := false;
  can_post boolean := false;
  can_reply boolean := false;
begin
  select * into ch
    from public.channels c
   where c.id = _channel_id and c.org_id = _org_id and c.deleted_at is null;
  select a.id, a.status into my_account, account_status
    from public.accounts a
   where a.org_id = _org_id and a.auth_user_id = _auth_user_id and a.deleted_at is null;
  select p.kind, p.account_id = my_account into profile_kind, own_profile
    from public.profiles p
   where p.id = _profile_id and p.org_id = _org_id and p.deleted_at is null
     and (
       p.account_id = my_account
       or exists (
         select 1 from public.family_links fl
          where fl.org_id = _org_id
            and fl.child_account_id = p.account_id
            and fl.guardian_account_id = my_account
            and fl.deleted_at is null
       )
     );

  if ch.id is null or my_account is null or profile_kind is null then
    reason := 'no_access';
  elsif account_status <> 'active' then
    reason := 'inactive_account';
  end if;
  if reason is not null then
    return jsonb_build_object(
      'mode', 'none', 'reason', reason, 'isMember', false,
      'canRead', false, 'canPost', false, 'canReply', false, 'canReact', false,
      'canUpload', false, 'canPin', false, 'canModerate', false,
      'canAddPeople', false, 'canJoin', false, 'canLeave', false
    );
  end if;

  is_dm := ch.kind in ('dm', 'group_dm');
  is_class := ch.purpose = 'learning-space'
    or coalesce(ch.primary_entity_kind = 'learning_space', false);
  -- Open channels are for their audience only; a null audience means everyone.
  in_kinds := ch.audience_kinds is null or profile_kind = any(ch.audience_kinds);
  is_public := ch.join_mode = 'open' and ch.kind = 'channel' and in_kinds;
  select true, cm.role_in_channel into is_member, member_role
    from public.channel_members cm
   where cm.org_id = _org_id and cm.channel_id = _channel_id
     and cm.profile_id = _profile_id and cm.deleted_at is null
   limit 1;
  is_member := coalesce(is_member, false);
  is_manager := is_member and coalesce(member_role = 'manager', false);

  -- Staff permissions belong to the person, not to a child they act for.
  may_announce := own_profile
    and public.has_org_permission_for_user(_org_id, _auth_user_id, 'channels.announce');
  may_moderate := own_profile and not is_dm
    and public.has_org_permission_for_user(_org_id, _auth_user_id, 'messages.moderate');
  if own_profile and is_class and not is_member then
    is_operational := public.has_org_permission_for_user(_org_id, _auth_user_id, 'messages.post');
  end if;

  if is_member then
    mode := 'member';
  elsif ch.purpose = 'support' then
    mode := 'support';
  elsif own_profile and not is_dm
    and public.has_org_permission_for_user(_org_id, _auth_user_id, 'messages.view') then
    mode := 'observer';
  elsif is_dm and own_profile and exists (
    select 1
      from public.channel_members cm
      join public.profiles child on child.id = cm.profile_id and child.deleted_at is null
      join public.family_links fl
        on fl.org_id = _org_id
       and fl.child_account_id = child.account_id
       and fl.guardian_account_id = my_account
       and fl.deleted_at is null
     where cm.channel_id = _channel_id and cm.deleted_at is null
  ) then
    mode := 'supervisor';
  elsif is_public then
    mode := 'visitor';
  end if;
  -- Staff who post announcements or in classes don't have to join first.
  is_inside := is_member or is_operational
    or (ch.purpose = 'announcements' and may_announce);
  can_read := mode in ('member', 'support', 'observer', 'supervisor');
  in_audience := is_inside or is_public;

  if ch.status <> 'active' then
    -- Someone outside isn't told even that much.
    reason := case when mode = 'none' and not is_inside then 'no_access' else 'archived' end;
  elsif ch.purpose = 'support' then
    can_post := true;
    can_reply := true;
  elsif is_dm then
    can_post := is_member;
    can_reply := is_member;
  else
    can_post := case ch.posting_policy_kind
      when 'everyone' then in_audience
      when 'members-only' then is_inside
      when 'staff-only' then in_audience and (may_announce or is_manager or is_operational)
      when 'owners_only' then in_audience and own_profile and exists (
        select 1 from public.user_roles ur
         where ur.org_id = _org_id and ur.account_id = my_account
           and ur.role_key = 'owner' and ur.deleted_at is null
      )
      else false
    end;
    -- Members may answer an announcement when its threads are switched on.
    can_reply := coalesce(ch.allow_threads, true)
      and (can_post or (ch.purpose = 'announcements' and is_member
                        and ch.posting_policy_kind <> 'read-only'));
  end if;

  if reason is null and not can_post then
    reason := case
      when mode = 'none' then 'no_access'
      when is_dm or not in_audience then mode
      when ch.posting_policy_kind = 'read-only' then 'system_only'
      when ch.posting_policy_kind = 'owners_only' then 'owners_only'
      when ch.posting_policy_kind = 'staff-only' then 'staff_only'
      else 'join_first'
    end;
  end if;

  return jsonb_build_object(
    'mode', mode,
    'reason', reason,
    'isMember', is_member,
    'canRead', can_read,
    'canPost', can_post,
    'canReply', can_reply,
    'canReact', ch.status = 'active'
      and (is_member or mode = 'support')
      and (is_dm or ch.purpose = 'support' or coalesce(ch.allow_reactions, true)),
    -- Students attach files only where the organization allows it.
    'canUpload', can_post and (
      profile_kind <> 'child'
      or coalesce((
        select (o.policies #>> '{messaging,studentAttachments}')::boolean
          from public.org_member_policies o where o.org_id = _org_id
      ), true)
    ),
    'canPin', ch.status = 'active' and (
      (may_moderate and can_read)
      or (is_member and (is_manager or profile_kind = 'educator'))
    ),
    'canModerate', may_moderate and can_read,
    'canAddPeople', is_dm and is_member and ch.status = 'active',
    'canJoin', ch.status = 'active' and is_public and not is_member and not is_class
      and ch.purpose not in ('support', 'chass-requests'),
    -- Members of an automatic channel are its audience, so only open channels can be left.
    'canLeave', is_member and own_profile and (
      ch.kind = 'group_dm'
      or (ch.kind = 'channel' and ch.join_mode = 'open')
    )
  );
end;
$$;



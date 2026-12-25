-- ADR-037 step 2: messages and live sessions follow the same rule as classrooms. In a
-- classroom's channel, messages.view, messages.post, messages.moderate and sessions.host
-- come from the role or from a team that looks after the classroom; anywhere else, from
-- the role only. RLS and Realtime read through these functions, so they follow too.
--
-- The three functions below are restated whole from 20261226230000_community_channels.sql
-- and 20261212140000_review_and_host_permissions_in_database.sql; only the permission
-- checks named above change.

-- The classroom a channel belongs to, if any.
create or replace function public.channel_classroom(_channel_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select lsc.learning_space_id
    from public.learning_space_channels lsc
   where lsc.channel_id = _channel_id
     and lsc.deleted_at is null
   order by lsc.is_primary desc, lsc.created_at
   limit 1;
$$;

-- A permission in a channel: the role, or a team that looks after the channel's classroom.
create or replace function public.channel_permission_for_user(
  _org_id uuid,
  _auth_user_id uuid,
  _permission text,
  _channel_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.has_permission_on_for_user(
    _org_id, _auth_user_id, _permission, 'classroom', public.channel_classroom(_channel_id)
  );
$$;

revoke all on function public.channel_classroom(uuid) from public, anon, authenticated;
revoke all on function public.channel_permission_for_user(uuid, uuid, text, uuid)
  from public, anon, authenticated;
grant execute on function public.channel_classroom(uuid) to service_role;
grant execute on function public.channel_permission_for_user(uuid, uuid, text, uuid)
  to service_role;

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
  profile_account uuid;
  is_restricted boolean;
  is_community boolean;
  runs_community boolean := false;
  is_verified boolean := true;
  has_agreed boolean := true;
  is_blocked boolean := false;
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
  select p.kind, p.account_id = my_account, p.account_id
    into profile_kind, own_profile, profile_account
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
  is_community := ch.purpose = 'community';
  -- A community is joined by adults for themselves, never on a child's behalf.
  is_public := ch.join_mode = 'open' and ch.kind = 'channel' and in_kinds
    and (not is_community or own_profile);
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
    and public.channel_permission_for_user(_org_id, _auth_user_id, 'messages.moderate', _channel_id);
  if is_community then
    -- Whoever moderates the community reads and posts in it without joining.
    runs_community := own_profile
      and public.has_org_permission_for_user(_org_id, _auth_user_id, 'community.moderate');
    may_moderate := may_moderate or runs_community;
    is_verified := public.is_verified_adult(my_account, profile_kind);
    has_agreed := profile_kind = 'staff'
      or public.has_agreed_to_community_rules(_org_id, my_account);
  end if;
  if ch.kind = 'dm' then
    is_blocked := exists (
      select 1
        from public.channel_members cm
        join public.profiles other on other.id = cm.profile_id
        join public.member_blocks b
          on b.org_id = _org_id
         and ((b.blocker_account_id = profile_account and b.blocked_account_id = other.account_id)
           or (b.blocked_account_id = profile_account and b.blocker_account_id = other.account_id))
       where cm.channel_id = _channel_id and cm.deleted_at is null
    );
  end if;
  if own_profile and is_class and not is_member then
    is_operational := public.channel_permission_for_user(_org_id, _auth_user_id, 'messages.post', _channel_id);
  end if;

  if is_member then
    mode := 'member';
  elsif ch.purpose = 'support' then
    mode := 'support';
  elsif runs_community or (own_profile and not is_dm
    and public.channel_permission_for_user(_org_id, _auth_user_id, 'messages.view', _channel_id)) then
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
  is_inside := is_member or is_operational or runs_community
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

  -- Neither is told who blocked whom.
  if is_blocked and can_post then
    reason := coalesce(reason, 'blocked');
    can_post := false;
    can_reply := false;
  end if;
  if is_community and not runs_community and (can_post or can_reply) then
    if not is_verified then
      reason := coalesce(reason, 'verify_first');
    elsif not has_agreed then
      reason := coalesce(reason, 'agree_first');
    end if;
    if reason is not null then
      can_post := false;
      can_reply := false;
    end if;
  end if;

  -- A pause covers the person acting and whoever they act for. Support stays open, so
  -- they can ask about it.
  is_restricted := ch.purpose not in ('support', 'chass-requests') and (
    public.is_posting_restricted(_org_id, my_account)
    or public.is_posting_restricted(_org_id, profile_account)
  );
  if is_restricted then
    if can_post or can_reply then
      reason := coalesce(reason, 'restricted');
    end if;
    can_post := false;
    can_reply := false;
  end if;

  if reason is null and not can_post then
    reason := case
      when mode = 'none' then 'no_access'
      when is_dm or not in_audience then mode
      when is_community and not is_verified then 'verify_first'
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
    'canReact', ch.status = 'active' and not is_restricted and not is_blocked
      and (not is_community or runs_community or (is_verified and has_agreed))
      and (is_member or mode = 'support')
      and (is_dm or ch.purpose = 'support' or coalesce(ch.allow_reactions, true)),
    -- Students attach files only where the organization allows it.
    -- Nobody shares files in a community, where strangers would open them.
    'canUpload', can_post and not is_community and (
      profile_kind <> 'child'
      or coalesce((
        select (o.policies #>> '{messaging,studentAttachments}')::boolean
          from public.org_member_policies o where o.org_id = _org_id
      ), true)
    ),
    'canPin', ch.status = 'active' and not is_restricted and (
      (may_moderate and can_read)
      or (is_member and (is_manager or profile_kind = 'educator'))
    ),
    'canModerate', may_moderate and can_read,
    'canAddPeople', is_dm and is_member and ch.status = 'active' and not is_restricted,
    'canJoin', ch.status = 'active' and is_public and not is_member and not is_class
      and ch.purpose not in ('support', 'chass-requests')
      and is_verified and not is_restricted,
    'needsAgreement', is_community and not has_agreed,
    -- Members of an automatic channel are its audience, so only open channels can be left.
    'canLeave', is_member and own_profile and (
      ch.kind = 'group_dm'
      or (ch.kind = 'channel' and ch.join_mode = 'open')
    )
  );
end;
$$;

create or replace function public.can_staff_observe_channel(_channel_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.channels c
    where c.id = _channel_id
      and c.deleted_at is null
      and c.kind not in ('dm', 'group_dm')
      and (
        public.has_permission_on(
          c.org_id, 'messages.view', 'classroom', public.channel_classroom(c.id)
        )
        or (c.purpose = 'community'
            and public.has_org_permission(c.org_id, 'community.moderate'))
      )
      and not public.is_channel_member(c.id)
  );
$$;

create or replace function public.live_session_can_host(p_session uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.channel_live_sessions s
    join public.orgs o on o.id = s.org_id and o.deleted_at is null
    join public.channels c on c.id = s.channel_id and c.org_id = s.org_id and c.deleted_at is null
    join public.accounts a on a.org_id = s.org_id and a.auth_user_id = p_user
      and a.deleted_at is null and a.status = 'active'
    join public.profiles p on p.account_id = a.id and p.org_id = s.org_id and p.deleted_at is null
    where s.id = p_session and s.deleted_at is null and s.provider = 'zoom'
      and s.status in ('starting', 'live')
      and (p.id = s.started_by_profile_id
        or public.channel_permission_for_user(s.org_id, p_user, 'sessions.host', s.channel_id)
        or (
        p.kind = 'educator' and exists (
          select 1 from public.channel_members m where m.org_id = s.org_id
            and m.channel_id = s.channel_id and m.profile_id = p.id and m.deleted_at is null
        )
      ))
  );
$$;

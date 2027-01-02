-- One answer to "what may this person do in this conversation?" (ADR-028 §3).
--
-- apps/api writes with the service role, which skips row-level security, so it asks this
-- before every write and returns the answer to web and mobile. Posting policy, threads
-- and reactions were saved on channels but nothing read them until now.

-- A class's tutors are its managers, so "Staff and managers can post" gives a tutor a
-- quiet classroom. A trigger covers every writer: the class editor, booking
-- provisioning and the enrollment sync.
create or replace function public.mark_class_tutor_as_manager()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role_in_channel is null and exists (
    select 1
    from public.channels c
    join public.profiles p on p.id = new.profile_id and p.kind = 'educator'
    where c.id = new.channel_id
      and (c.purpose = 'learning-space' or c.primary_entity_kind = 'learning_space')
  ) then
    new.role_in_channel := 'manager';
  end if;
  return new;
end;
$$;
revoke all on function public.mark_class_tutor_as_manager() from public, anon, authenticated;

create trigger channel_members_class_tutor_manager
  before insert on public.channel_members
  for each row execute function public.mark_class_tutor_as_manager();

update public.channel_members cm
   set role_in_channel = 'manager'
  from public.channels c, public.profiles p
 where c.id = cm.channel_id
   and p.id = cm.profile_id
   and p.kind = 'educator'
   and (c.purpose = 'learning-space' or c.primary_entity_kind = 'learning_space')
   and cm.role_in_channel is null
   and cm.deleted_at is null;

/*
 * `_profile_id` is who they act as: their own profile, or a linked child's.
 *
 * mode      member      in it
 *           support     a support channel, where each person sees their own questions
 *           supervisor  a guardian reading a linked child's direct message
 *           observer    staff reading a channel without being in it (messages.view);
 *                       never a direct or group message, which is audited through the API
 *           visitor     a public channel they haven't joined
 *           none        no access
 * reason    why posting is refused; null when they can post
 *
 * is_operational is staff posting in a class without joining it (messages.post).
 */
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
      'canAddPeople', false, 'canJoin', false
    );
  end if;

  is_dm := ch.kind in ('dm', 'group_dm');
  is_class := ch.purpose = 'learning-space'
    or coalesce(ch.primary_entity_kind = 'learning_space', false);
  is_public := ch.visibility = 'public' and not is_dm;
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
      and ch.kind = 'channel' and ch.purpose <> 'support'
  );
end;
$$;

-- It answers about any user, so only the API may ask.
revoke all on function public.resolve_conversation_access(uuid, uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.resolve_conversation_access(uuid, uuid, uuid, uuid)
  to service_role;

create or replace function public.can_post_to_channel_as_profile(
  _org_id uuid,
  _channel_id uuid,
  _profile_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (public.resolve_conversation_access(
    _org_id, _channel_id, auth.uid(), _profile_id
  ) ->> 'canPost')::boolean;
$$;

-- Support questions close with the account, like every other conversation.
create or replace function public.can_access_message(_message_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.messages m
    join public.channels c on c.id = m.channel_id
    where m.id = _message_id
      and m.deleted_at is null
      and c.deleted_at is null
      and (
        (
          (
            public.is_channel_member(m.channel_id)
            or (c.purpose = 'support' and public.is_active_org_member(m.org_id))
          )
          and (
            m.visibility_type = 'all'
            or (
              m.visibility_type = 'sender-only'
              and public.is_profile_owner(m.sender_profile_id)
            )
            or (
              m.visibility_type = 'recipient-only'
              and m.visibility_user_id is not null
              and exists (
                select 1
                from public.profiles vp
                where vp.id = m.visibility_user_id
                  and vp.account_id = any(public.current_account_ids())
                  and vp.deleted_at is null
              )
            )
            or (
              m.visibility_type = 'specific-users'
              and exists (
                select 1
                from public.profiles vp
                where vp.id = any(coalesce(m.visibility_user_ids, '{}'::uuid[]))
                  and vp.account_id = any(public.current_account_ids())
                  and vp.deleted_at is null
              )
            )
          )
        )
        or (
          c.purpose = 'support'
          and exists (
            select 1
            from public.accounts a
            left join public.user_roles ur
              on ur.org_id = a.org_id
             and ur.account_id = a.id
             and ur.role_key in ('owner', 'admin', 'staff')
             and ur.deleted_at is null
            left join public.profiles p
              on p.org_id = a.org_id
             and p.account_id = a.id
             and p.deleted_at is null
            where a.org_id = m.org_id
              and a.auth_user_id = auth.uid()
              and a.status = 'active'
              and a.deleted_at is null
              and (
                ur.id is not null
                or p.kind = 'staff'
                or a.primary_role in ('owner', 'admin', 'staff')
              )
          )
        )
      )
  );
$$;

-- Nothing calls these since direct writes were removed (20261226100000).
drop function public.can_mutate_message(uuid);
drop function public.can_manage_channel(uuid);
drop function public.can_self_join_channel(uuid, uuid, uuid);
drop function public.can_operationally_post_to_classroom_channel(uuid, uuid, uuid);
drop function public.can_insert_message(uuid, uuid, uuid, public.message_type);

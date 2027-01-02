-- Browse channels (ADR-028 §8, TASK-027): open channels people can find, join and leave.
--
-- A channel is listed to someone when it is open, active, and they are in its audience.
-- Joining goes through resolve_conversation_access's canJoin, which applies the same
-- rule; leaving is allowed only from open channels, since an automatic channel's members
-- are its audience.

create or replace function public.channel_directory(p_org_id uuid, p_profile_id uuid)
returns table (
  channel_id uuid,
  topic text,
  description text,
  icon_key text,
  ui_theme_key text,
  audience_kinds public.profile_kind[],
  member_count bigint,
  is_member boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select c.id, c.topic, c.description, c.icon_key, c.ui_theme_key, c.audience_kinds,
         (select count(*) from public.channel_members cm
           where cm.channel_id = c.id and cm.deleted_at is null),
         exists (select 1 from public.channel_members cm
                  where cm.channel_id = c.id and cm.profile_id = p_profile_id
                    and cm.deleted_at is null)
    from public.channels c
    join public.profiles p on p.id = p_profile_id and p.org_id = p_org_id and p.deleted_at is null
   where c.org_id = p_org_id and c.kind = 'channel' and c.join_mode = 'open'
     and c.status = 'active' and c.deleted_at is null
     and (c.audience_kinds is null or p.kind = any(c.audience_kinds))
   order by lower(c.topic), c.id
$$;
revoke all on function public.channel_directory(uuid, uuid) from public, anon, authenticated;
grant execute on function public.channel_directory(uuid, uuid) to service_role;

/*
 * Leaves an open channel. Their history stays; their pending scheduled messages there
 * are cancelled, as when leaving a group. Returns 'left', 'not_member' or 'not_open'.
 */
create or replace function public.leave_open_channel(
  p_org_id uuid,
  p_channel_id uuid,
  p_profile_id uuid
)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.channels
                  where id = p_channel_id and org_id = p_org_id and kind = 'channel'
                    and join_mode = 'open' and deleted_at is null) then
    return 'not_open';
  end if;
  update public.channel_members
     set deleted_at = now(), deleted_by = p_profile_id, updated_at = now(), updated_by = p_profile_id
   where org_id = p_org_id and channel_id = p_channel_id and profile_id = p_profile_id
     and deleted_at is null;
  if not found then
    return 'not_member';
  end if;
  update public.scheduled_messages
     set status = 'canceled', lease_owner = null, lease_until = null, updated_at = now()
   where channel_id = p_channel_id and sender_profile_id = p_profile_id
     and status = 'pending' and deleted_at is null;
  return 'left';
end;
$$;
revoke all on function public.leave_open_channel(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.leave_open_channel(uuid, uuid, uuid) to service_role;

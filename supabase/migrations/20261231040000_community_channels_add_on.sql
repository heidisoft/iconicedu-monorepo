-- ADR-040 §8: community channels are the Community channels add-on. While an
-- organization has it off, nobody can read, post in, join or moderate its community
-- channels. Their messages and members are kept, and come back when it is switched on.
--
-- Every conversation check, in the API and in SQL, asks resolve_conversation_access by
-- name. The existing function becomes resolve_conversation_access_core, and a wrapper
-- under the old name answers "no access" for a community channel while the add-on is off.

-- Whether an organization has an add-on switched on. A missing row is off.
create function public.org_has_add_on(_org_id uuid, _add_on text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select enabled from public.org_add_ons where org_id = _org_id and add_on = _add_on),
    false
  );
$$;

revoke all on function public.org_has_add_on(uuid, text) from public, anon, authenticated;
grant execute on function public.org_has_add_on(uuid, text) to service_role;

alter function public.resolve_conversation_access(uuid, uuid, uuid, uuid)
  rename to resolve_conversation_access_core;

create function public.resolve_conversation_access(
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
begin
  if exists (
    select 1 from public.channels ch
     where ch.id = _channel_id and ch.org_id = _org_id and ch.purpose = 'community'
  ) and not public.org_has_add_on(_org_id, 'community_channels') then
    return jsonb_build_object(
      'mode', 'none', 'reason', 'no_access', 'isMember', false,
      'canRead', false, 'canPost', false, 'canReply', false, 'canReact', false,
      'canUpload', false, 'canPin', false, 'canModerate', false,
      'canAddPeople', false, 'canJoin', false, 'canLeave', false
    );
  end if;
  return public.resolve_conversation_access_core(
    _org_id, _channel_id, _auth_user_id, _profile_id
  );
end;
$$;

-- It answers about any user, so only the API may ask.
revoke all on function public.resolve_conversation_access_core(uuid, uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.resolve_conversation_access_core(uuid, uuid, uuid, uuid)
  to service_role;
revoke all on function public.resolve_conversation_access(uuid, uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.resolve_conversation_access(uuid, uuid, uuid, uuid)
  to service_role;

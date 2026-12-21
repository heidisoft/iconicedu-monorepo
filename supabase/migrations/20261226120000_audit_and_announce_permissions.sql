-- Two new permissions (ADR-028):
--
--   messages.audit     read direct and group messages without being in them. This was
--                      part of messages.view, which now covers channels only.
--   channels.announce  post in announcement channels, and wherever only staff and
--                      managers may post.
--
-- Nobody loses access without someone deciding it: every saved Admin or Staff set and
-- custom role that has messages.view also gets messages.audit. Admin and Staff, and any
-- custom role that may edit channels, get channels.announce.

-- builtin-role-defaults:begin
alter table public.builtin_role_default_permissions
  drop constraint builtin_role_default_permissions_permission_check;
alter table public.builtin_role_default_permissions
  add constraint builtin_role_default_permissions_permission_check
  check (
    permission in (
      'channels.announce',
      'messages.view',
      'messages.audit',
      'messages.post',
      'messages.moderate',
      'messages.review',
      'sessions.host'
    )
  );

delete from public.builtin_role_default_permissions;
insert into public.builtin_role_default_permissions (role_key, permission) values
  ('owner', 'channels.announce'),
  ('owner', 'messages.view'),
  ('owner', 'messages.audit'),
  ('owner', 'messages.post'),
  ('owner', 'messages.moderate'),
  ('owner', 'messages.review'),
  ('owner', 'sessions.host'),
  ('admin', 'channels.announce'),
  ('admin', 'messages.post'),
  ('admin', 'messages.moderate'),
  ('admin', 'messages.review'),
  ('admin', 'sessions.host'),
  ('staff', 'channels.announce'),
  ('staff', 'messages.view'),
  ('staff', 'messages.audit'),
  ('staff', 'messages.post'),
  ('staff', 'messages.moderate'),
  ('staff', 'messages.review'),
  ('staff', 'sessions.host');
-- builtin-role-defaults:end

update public.org_builtin_role_permissions
   set permissions = permissions || '["messages.audit"]'::jsonb, updated_at = now()
 where permissions ? 'messages.view' and not permissions ? 'messages.audit';
update public.org_custom_roles
   set permissions = permissions || '["messages.audit"]'::jsonb, updated_at = now()
 where permissions ? 'messages.view' and not permissions ? 'messages.audit';

-- channels.announce needs channels.view, as every action in an area does.
update public.org_builtin_role_permissions
   set permissions = permissions || '["channels.announce"]'::jsonb, updated_at = now()
 where permissions ? 'channels.view' and not permissions ? 'channels.announce';
update public.org_custom_roles
   set permissions = permissions || '["channels.announce"]'::jsonb, updated_at = now()
 where permissions ?& array['channels.view', 'channels.update']
   and not permissions ? 'channels.announce';

-- A suspended, invited or deleted account holds no permission, whatever its roles say.
create or replace function public.has_org_permission_for_user(
  _org_id uuid,
  _auth_user_id uuid,
  _permission text
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with me as (
    select a.id
    from public.accounts a
    where a.org_id = _org_id
      and a.auth_user_id = _auth_user_id
      and a.status = 'active'
      and a.deleted_at is null
  ),
  my_roles as (
    select distinct ur.role_key::text as role_key
    from public.user_roles ur
    join me on me.id = ur.account_id
    where ur.org_id = _org_id
      and ur.deleted_at is null
      and ur.role_key::text in ('owner', 'admin', 'staff')
  ),
  my_custom_role as (
    select cr.permissions
    from public.org_member_custom_roles mcr
    join me on me.id = mcr.account_id
    join public.org_custom_roles cr
      on cr.org_id = mcr.org_id
     and cr.id = mcr.custom_role_id
    where mcr.org_id = _org_id
  )
  select _auth_user_id is not null and exists (
    select 1
    from my_roles r
    where case
      -- A custom role replaces the Staff set.
      when r.role_key = 'staff' and exists (select 1 from my_custom_role) then
        exists (select 1 from my_custom_role c where c.permissions ? _permission)
      -- The organization changed its Admin or Staff set.
      when r.role_key in ('admin', 'staff') and exists (
        select 1
        from public.org_builtin_role_permissions o
        where o.org_id = _org_id
          and o.role_key = r.role_key
      ) then
        exists (
          select 1
          from public.org_builtin_role_permissions o
          where o.org_id = _org_id
            and o.role_key = r.role_key
            and o.permissions ? _permission
        )
      else
        exists (
          select 1
          from public.builtin_role_default_permissions d
          where d.role_key = r.role_key
            and d.permission = _permission
        )
    end
  );
$$;

-- Reading without being in it, with messages.view. Never direct or group messages: a
-- direct read can't be recorded, so an audit (messages.audit) goes through the API.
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
      and public.has_org_permission(c.org_id, 'messages.view')
      and not public.is_channel_member(c.id)
  );
$$;

-- Losing an account's active status closes its conversations too.
create or replace function public.is_channel_member(_channel_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.channel_members cm
    join public.profiles p on p.id = cm.profile_id
    join public.accounts a on a.id = p.account_id
    where cm.channel_id = _channel_id
      and a.auth_user_id = auth.uid()
      and a.status = 'active'
      and cm.deleted_at is null
      and p.deleted_at is null
      and a.deleted_at is null
  );
$$;

create or replace function public.can_supervise_channel(_channel_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.channels c
    join public.channel_members cm
      on cm.channel_id = c.id
     and cm.deleted_at is null
    join public.profiles p
      on p.id = cm.profile_id
     and p.deleted_at is null
    join public.accounts child_account
      on child_account.id = p.account_id
     and child_account.deleted_at is null
    join public.family_links fl
      on fl.org_id = c.org_id
     and fl.child_account_id = child_account.id
     and fl.deleted_at is null
    where c.id = _channel_id
      and c.deleted_at is null
      and c.kind in ('dm', 'group_dm')
      and fl.guardian_account_id = any(public.current_account_ids())
      and public.is_active_org_member(c.org_id)
  );
$$;

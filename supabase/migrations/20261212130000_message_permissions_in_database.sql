-- Messaging access follows the roles matrix (ADR-015).
--
-- Messages are read, and followed live, through row-level security, so the database
-- has to know three permissions that apps/api otherwise resolves in TypeScript:
--   messages.view      read any channel or direct message without joining it
--   messages.post      post in classroom channels without being a member
--   messages.moderate  change or delete other people's messages and reactions
--
-- public.has_org_permission resolves them from the same stored data as
-- resolveOrgPermissions (packages/shared-types/src/payloads/org-access.ts): the
-- caller's roles, their custom role (which replaces the Staff set), and the
-- organization's own Admin and Staff sets. Only the built-in defaults are copied
-- here, in builtin_role_default_permissions; a test compares them with
-- BUILTIN_ROLE_PERMISSIONS.
--
-- The defaults keep what each role could do before: Staff read everything, Owner,
-- Admin and Staff post in classroom channels, and moderation moves from "anyone who
-- manages the channel" (which included every tutor) to the permission. Owners also
-- read every conversation, as they hold every permission.

-- builtin-role-defaults:begin
create table public.builtin_role_default_permissions (
  role_key text not null check (role_key in ('owner', 'admin', 'staff')),
  permission text not null
    check (permission in ('messages.view', 'messages.post', 'messages.moderate')),
  primary key (role_key, permission)
);

alter table public.builtin_role_default_permissions enable row level security;
revoke all on public.builtin_role_default_permissions
  from public, anon, authenticated, service_role;
grant select on public.builtin_role_default_permissions to service_role;

insert into public.builtin_role_default_permissions (role_key, permission) values
  ('owner', 'messages.view'),
  ('owner', 'messages.post'),
  ('owner', 'messages.moderate'),
  ('admin', 'messages.post'),
  ('admin', 'messages.moderate'),
  ('staff', 'messages.view'),
  ('staff', 'messages.post'),
  ('staff', 'messages.moderate');
-- builtin-role-defaults:end

-- Whether the signed-in user holds one of the permissions above in an organization.
create or replace function public.has_org_permission(_org_id uuid, _permission text)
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
      and a.auth_user_id = auth.uid()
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
  select exists (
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

revoke all on function public.has_org_permission(uuid, text) from public, anon;
grant execute on function public.has_org_permission(uuid, text)
  to authenticated, service_role;

-- Read a conversation without joining it: was anyone with the Staff role or a staff
-- profile; now `messages.view`. The read-only observer policies all go through here.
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
      and public.has_org_permission(c.org_id, 'messages.view')
      and not public.is_channel_member(c.id)
  );
$$;

-- Post in a classroom channel without joining it: was Owner, Admin, Staff or a staff
-- profile; now `messages.post`.
create or replace function public.can_operationally_post_to_classroom_channel(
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
  select exists (
    select 1
    from public.channels c
    join public.profiles p
      on p.id = _profile_id
     and p.org_id = _org_id
     and p.deleted_at is null
    where c.id = _channel_id
      and c.org_id = _org_id
      and c.deleted_at is null
      and (
        c.primary_entity_kind = 'learning_space'
        or c.purpose = 'learning-space'
      )
      and public.has_org_permission(_org_id, 'messages.post')
  );
$$;

-- Changing or deleting someone else's message: was anyone who manages the channel
-- (every owner, admin, staff member and tutor, in any channel) or an org admin; now
-- `messages.moderate`. Senders keep changing their own messages.
drop policy if exists "messages update by sender or manager" on public.messages;
create policy "messages update by sender or moderator"
  on public.messages for update
  to authenticated
  using (
    deleted_at is null
    and (
      exists (
        select 1
        from public.profiles p
        join public.accounts a on a.id = p.account_id
        where p.id = messages.sender_profile_id
          and a.auth_user_id = auth.uid()
          and p.deleted_at is null
          and a.deleted_at is null
      )
      or public.has_org_permission(org_id, 'messages.moderate')
    )
  )
  with check (
    exists (
      select 1
      from public.profiles p
      join public.accounts a on a.id = p.account_id
      where p.id = messages.sender_profile_id
        and a.auth_user_id = auth.uid()
        and p.deleted_at is null
        and a.deleted_at is null
    )
    or public.has_org_permission(org_id, 'messages.moderate')
  );

drop policy if exists "messages delete by sender or manager" on public.messages;
create policy "messages delete by sender or moderator"
  on public.messages for delete
  to authenticated
  using (
    deleted_at is null
    and (
      exists (
        select 1
        from public.profiles p
        join public.accounts a on a.id = p.account_id
        where p.id = messages.sender_profile_id
          and a.auth_user_id = auth.uid()
          and p.deleted_at is null
          and a.deleted_at is null
      )
      or public.has_org_permission(org_id, 'messages.moderate')
    )
  );

-- Removing someone else's reaction: was org admins; now `messages.moderate`.
drop policy if exists "message reactions delete self or admin" on public.message_reactions;
create policy "message reactions delete self or moderator"
  on public.message_reactions for delete
  to authenticated
  using (
    deleted_at is null
    and (
      (
        public.can_access_message(message_id)
        and account_id = public.current_account_id()
      )
      or public.has_org_permission(org_id, 'messages.moderate')
    )
  );

-- ADR-037 step 3a: families and their people are read by permission.
--
-- `families` and `family_links` were readable by every member of the organization, so any
-- parent, child or tutor could list every family and which children belong to whom. Now a
-- family is read by its own members (and whoever made it), owners and admins, and anyone
-- with `users.view` on it: from their role everywhere, or from a team that looks after it.
-- Writes were and stay owners' and admins' (the "all by admin" policies).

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
      'community.moderate',
      'support.answer',
      'support.confidential',
      'sessions.host',
      'classrooms.view',
      'users.view'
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
  ('owner', 'community.moderate'),
  ('owner', 'support.answer'),
  ('owner', 'support.confidential'),
  ('owner', 'sessions.host'),
  ('owner', 'classrooms.view'),
  ('owner', 'users.view'),
  ('admin', 'channels.announce'),
  ('admin', 'messages.post'),
  ('admin', 'messages.moderate'),
  ('admin', 'messages.review'),
  ('admin', 'community.moderate'),
  ('admin', 'sessions.host'),
  ('admin', 'classrooms.view'),
  ('admin', 'users.view'),
  ('staff', 'channels.announce'),
  ('staff', 'messages.view'),
  ('staff', 'messages.audit'),
  ('staff', 'messages.post'),
  ('staff', 'messages.moderate'),
  ('staff', 'messages.review'),
  ('staff', 'support.answer'),
  ('staff', 'sessions.host'),
  ('staff', 'classrooms.view'),
  ('staff', 'users.view');
-- builtin-role-defaults:end

-- Whether the signed-in person is in this family (a parent or a child) or made it.
-- Security definer so the family_links policy can ask without asking itself.
create or replace function public.is_family_member(_family_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.family_links l
     where l.family_id = _family_id
       and l.deleted_at is null
       and (l.guardian_account_id = any(public.current_account_ids())
            or l.child_account_id = any(public.current_account_ids()))
  ) or exists (
    select 1
      from public.families f
     where f.id = _family_id
       and f.created_by = any(public.current_account_ids())
  );
$$;

revoke all on function public.is_family_member(uuid) from public, anon;
grant execute on function public.is_family_member(uuid) to authenticated, service_role;

drop policy if exists "families select by org" on public.families;
create policy "families select by permission" on public.families
  for select to authenticated
  using (
    deleted_at is null
    and (
      public.is_family_member(id)
      or public.has_permission_on(org_id, 'users.view', 'family', id)
    )
  );

drop policy if exists "family links select by org" on public.family_links;
create policy "family links select by permission" on public.family_links
  for select to authenticated
  using (
    deleted_at is null
    and (
      public.is_family_member(family_id)
      or public.has_permission_on(org_id, 'users.view', 'family', family_id)
    )
  );

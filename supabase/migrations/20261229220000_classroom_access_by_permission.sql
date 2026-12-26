-- ADR-037 step 2: classrooms and their schedules are read by who may see them, and changed
-- only through the API.
--
-- Until now can_manage_learning_space() and can_manage_schedule() said yes to anyone in the
-- organization with a staff or tutor role, and `authenticated` could insert, update and
-- delete these tables directly, so every staff member and tutor could read and change every
-- classroom. Now:
--   * people in a classroom (and in a schedule) keep reading it, as before, through the
--     participant policies;
--   * anyone else needs classrooms.view from their role, or from a team that looks after the
--     classroom (has_permission_on);
--   * nobody writes these tables directly: every change goes through the API, which uses the
--     service role and checks the permission for that classroom.
-- The helper names stay, as the policies use them; they now answer "may see it as staff".

-- The database now checks classrooms.view, so the built-in roles' defaults carry it, as in
-- BUILTIN_ROLE_PERMISSIONS (database-permission-defaults.spec.ts compares them). An
-- organization's own Admin and Staff sets (org_builtin_role_permissions) already list it.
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
      'classrooms.view'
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
  ('admin', 'channels.announce'),
  ('admin', 'messages.post'),
  ('admin', 'messages.moderate'),
  ('admin', 'messages.review'),
  ('admin', 'community.moderate'),
  ('admin', 'sessions.host'),
  ('admin', 'classrooms.view'),
  ('staff', 'channels.announce'),
  ('staff', 'messages.view'),
  ('staff', 'messages.audit'),
  ('staff', 'messages.post'),
  ('staff', 'messages.moderate'),
  ('staff', 'messages.review'),
  ('staff', 'support.answer'),
  ('staff', 'sessions.host'),
  ('staff', 'classrooms.view');
-- builtin-role-defaults:end

create or replace function public.can_manage_learning_space(_learning_space_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.learning_spaces ls
     where ls.id = _learning_space_id
       and ls.deleted_at is null
       and public.has_permission_on(ls.org_id, 'classrooms.view', 'classroom', ls.id)
  );
$$;

-- A schedule made for a classroom follows the classroom; any other needs the role.
create or replace function public.can_manage_schedule(_schedule_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.class_schedules cs
     where cs.id = _schedule_id
       and cs.deleted_at is null
       and case
         when cs.source_learning_space_id is not null then
           public.has_permission_on(
             cs.org_id, 'classrooms.view', 'classroom', cs.source_learning_space_id
           )
         else public.has_org_permission(cs.org_id, 'classrooms.view')
       end
  );
$$;

revoke insert, update, delete on table
  public.learning_spaces,
  public.learning_space_participants,
  public.learning_space_channels,
  public.class_schedules,
  public.class_schedule_participants,
  public.class_schedule_recurrence,
  public.class_schedule_recurrence_exceptions,
  public.class_schedule_recurrence_overrides
from anon, authenticated;

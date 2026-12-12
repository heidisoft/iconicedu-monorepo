-- Granular classroom permissions and editable built-in roles (ADR-012).
--
-- * `classrooms.manage` is split into classrooms.view / create / update / archive /
--   schedule / attendance. Custom roles that held it get all six, so nobody loses
--   access. Resolution also expands the old key (packages/shared-types org-access.ts).
-- * org_builtin_role_permissions: an organization's own permission set for its Admin
--   or Staff role, replacing the default. Owner is never stored: it holds everything.
--   Roles & permissions and billing are not switchable and are never stored here.
--
-- Like the other role tables, this is service-role only: apps/api reads and writes it.

update public.org_custom_roles
set permissions = (
  select coalesce(jsonb_agg(distinct key order by key), '[]'::jsonb)
  from (
    select value as key
    from jsonb_array_elements_text(permissions)
    where value <> 'classrooms.manage'
    union
    select unnest(array[
      'classrooms.view',
      'classrooms.create',
      'classrooms.update',
      'classrooms.archive',
      'classrooms.schedule',
      'classrooms.attendance'
    ])
  ) keys
),
updated_at = now()
where permissions ? 'classrooms.manage';

create table public.org_builtin_role_permissions (
  org_id uuid not null references public.orgs(id) on delete cascade,
  role_key text not null check (role_key in ('admin', 'staff')),
  permissions jsonb not null default '[]'::jsonb
    check (jsonb_typeof(permissions) = 'array'),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (org_id, role_key)
);

alter table public.org_builtin_role_permissions enable row level security;

revoke all on public.org_builtin_role_permissions
  from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.org_builtin_role_permissions
  to service_role;

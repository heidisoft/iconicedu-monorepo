-- Organization roles and permissions (Slack/Brightbean style).
--
-- * orgs.primary_owner_account_id: the one owner who alone manages owners and can hand
--   primary ownership to another owner. Backfilled with each org's earliest owner.
-- * org_custom_roles: org-defined roles (a name plus permission switches) that replace
--   the built-in Staff permissions for the staff member they are given to.
-- * org_member_custom_roles: which custom role a staff member holds (at most one).
-- * user_roles: writes now go through apps/api only. The admin write policy let an
--   org admin grant themselves (or anyone) the owner role with their own session.
--
-- Permission resolution lives in apps/api (packages/shared-types org-access.ts); these
-- tables are service-role only, like org_billing_staff.

alter table public.orgs
  add column primary_owner_account_id uuid;

alter table public.orgs
  add constraint orgs_primary_owner_account_fkey
  foreign key (id, primary_owner_account_id)
  references public.accounts(org_id, id)
  on delete set null (primary_owner_account_id);

update public.orgs o
set primary_owner_account_id = earliest.account_id
from (
  select distinct on (ur.org_id) ur.org_id, ur.account_id
  from public.user_roles ur
  join public.accounts a on a.id = ur.account_id and a.org_id = ur.org_id
  where ur.role_key = 'owner'
    and ur.deleted_at is null
    and a.deleted_at is null
  order by ur.org_id, ur.assigned_at, ur.created_at, ur.account_id
) earliest
where o.id = earliest.org_id
  and o.primary_owner_account_id is null;

create table public.org_custom_roles (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  description text check (description is null or char_length(description) <= 280),
  permissions jsonb not null default '[]'::jsonb check (jsonb_typeof(permissions) = 'array'),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  unique (org_id, id)
);

create unique index org_custom_roles_org_name_key
  on public.org_custom_roles (org_id, lower(btrim(name)));

create table public.org_member_custom_roles (
  org_id uuid not null,
  account_id uuid not null,
  custom_role_id uuid not null,
  assigned_by uuid,
  assigned_at timestamptz not null default now(),
  primary key (org_id, account_id),
  foreign key (org_id, account_id) references public.accounts(org_id, id) on delete cascade,
  foreign key (org_id, custom_role_id) references public.org_custom_roles(org_id, id) on delete cascade
);

create index org_member_custom_roles_role_idx
  on public.org_member_custom_roles (custom_role_id);

alter table public.org_custom_roles enable row level security;
alter table public.org_member_custom_roles enable row level security;

revoke all on public.org_custom_roles from public, anon, authenticated, service_role;
revoke all on public.org_member_custom_roles from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.org_custom_roles to service_role;
grant select, insert, update, delete on public.org_member_custom_roles to service_role;

-- Role assignments are written by apps/api with the service role only. Reads stay as
-- they were ("user roles select by admin" and "user roles select self").
drop policy if exists "user roles all by admin" on public.user_roles;

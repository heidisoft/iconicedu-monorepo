-- Member rules and an organization audit log (ADR-013).
--
-- * org_member_policies: what tutors, parents and students may do in an organization
--   (who may sign up, whom students may message, ...). One row per organization; the
--   rules are a jsonb object that packages/shared-types normalizes, so a missing row or
--   key means the default, which is the behaviour from before the rules existed.
-- * org_audit_events: who changed roles, permissions, member rules, or moderated a
--   message. Append-only: the service role may insert and read, never update or delete.
--
-- Both are service-role only, like the other role tables: apps/api reads and writes them.

create table public.org_member_policies (
  org_id uuid primary key references public.orgs(id) on delete cascade,
  policies jsonb not null default '{}'::jsonb
    check (jsonb_typeof(policies) = 'object'),
  updated_by uuid,
  updated_at timestamptz not null default now()
);

alter table public.org_member_policies enable row level security;

revoke all on public.org_member_policies
  from public, anon, authenticated, service_role;
grant select, insert, update on public.org_member_policies to service_role;

create table public.org_audit_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  actor_account_id uuid,
  action text not null check (btrim(action) <> ''),
  target_type text,
  target_id text,
  details jsonb not null default '{}'::jsonb
    check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default now()
);

create index org_audit_events_org_created_idx
  on public.org_audit_events (org_id, created_at desc, id desc);

alter table public.org_audit_events enable row level security;

revoke all on public.org_audit_events
  from public, anon, authenticated, service_role;
grant select, insert on public.org_audit_events to service_role;

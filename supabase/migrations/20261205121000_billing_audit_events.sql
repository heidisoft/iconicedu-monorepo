create table public.billing_audit_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  actor_kind text not null check (actor_kind in ('staff', 'guardian', 'tutor', 'system', 'stripe')),
  actor_id uuid,
  action text not null check (btrim(action) <> ''),
  target_id uuid not null,
  reason text not null check (btrim(reason) <> ''),
  request_source text not null check (btrim(request_source) <> ''),
  before_values jsonb not null,
  after_values jsonb not null,
  created_at timestamptz not null default now(),
  check (actor_kind in ('system', 'stripe') or actor_id is not null)
);

create index billing_audit_events_org_created_idx
  on public.billing_audit_events (org_id, created_at desc, id);

alter table public.billing_audit_events enable row level security;
revoke all on public.billing_audit_events from public, anon, authenticated, service_role;
grant select, insert on public.billing_audit_events to service_role;

-- Minimum organization closure calendar and revocable tutor codes for slot search (TASK-002, SEC-001).

create table public.org_closures (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text not null check (btrim(reason) <> ''),
  created_by_account_id uuid not null,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  foreign key (org_id, created_by_account_id) references public.accounts(org_id, id) on delete restrict,
  check (ends_at > starts_at),
  check (cancelled_at is null or cancelled_at >= created_at)
);

create index org_closures_active_idx
  on public.org_closures (org_id, starts_at, ends_at) where cancelled_at is null;

-- A code is a shareable lookup identifier. It is never reassigned, so a revoked
-- code cannot later resolve to a different tutor.
create table public.tutor_booking_codes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  tutor_profile_id uuid not null,
  code text not null check (code ~ '^[A-Z0-9]{6,12}$'),
  created_by_account_id uuid not null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  foreign key (org_id, tutor_profile_id) references public.educator_profiles(org_id, profile_id) on delete restrict,
  foreign key (org_id, created_by_account_id) references public.accounts(org_id, id) on delete restrict,
  check (revoked_at is null or revoked_at >= created_at),
  unique (org_id, code)
);

create table public.tutor_booking_code_attempts (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.orgs(id) on delete cascade,
  account_id uuid not null,
  attempted_at timestamptz not null default now()
);

create index tutor_booking_code_attempts_window_idx
  on public.tutor_booking_code_attempts (org_id, account_id, attempted_at desc);

alter table public.org_closures enable row level security;
alter table public.tutor_booking_codes enable row level security;
alter table public.tutor_booking_code_attempts enable row level security;
revoke all on public.org_closures from public, anon, authenticated, service_role;
revoke all on public.tutor_booking_codes from public, anon, authenticated, service_role;
revoke all on public.tutor_booking_code_attempts from public, anon, authenticated, service_role;
grant select, insert, update (cancelled_at) on public.org_closures to service_role;
grant select, insert, update (revoked_at) on public.tutor_booking_codes to service_role;
grant select, insert on public.tutor_booking_code_attempts to service_role;

select cron.schedule(
  'tutor-booking-code-attempt-retention',
  '23 * * * *',
  $$delete from public.tutor_booking_code_attempts where attempted_at < now() - interval '1 day'$$
);

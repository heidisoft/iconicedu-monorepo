-- TASK-038: tutor-managed away times.
--
-- Each away period owns one `availability_block` class schedule held by the
-- tutor's auth user. Booking occupancy already treats owner-held availability
-- blocks as busy (slot search, hold revalidation and the tutor calendar), so
-- the block is what keeps families from booking the time. This table keeps the
-- tutor, timezone, all-day flag and the private reason. The schedule row only
-- ever carries the neutral title "Away", so the reason never reaches anyone
-- who can read schedules. Only the API (service role) reads or writes here.
create table public.tutor_away_periods (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  tutor_profile_id uuid not null,
  schedule_id uuid not null references public.class_schedules(id) on delete restrict,
  timezone text not null check (btrim(timezone) <> ''),
  all_day boolean not null default false,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text check (reason is null or (btrim(reason) <> '' and char_length(reason) <= 500)),
  created_by_account_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (org_id, tutor_profile_id)
    references public.educator_profiles(org_id, profile_id) on delete restrict,
  foreign key (org_id, created_by_account_id)
    references public.accounts(org_id, id) on delete restrict,
  check (ends_at > starts_at),
  check (deleted_at is null or deleted_at >= created_at),
  unique (schedule_id)
);

create index tutor_away_periods_tutor_idx
  on public.tutor_away_periods (org_id, tutor_profile_id, ends_at)
  where deleted_at is null;

alter table public.tutor_away_periods enable row level security;
revoke all on public.tutor_away_periods from public, anon, authenticated, service_role;
grant select, insert, update on public.tutor_away_periods to service_role;

-- ADR-026 step 2c: tutor sign-up asks for a pay currency and an expected hourly
-- rate. The answer is a request staff approve (setting the tutor's pay currency
-- and subject rates, possibly at a different amount) or decline. Nothing about
-- pay changes until staff decide.

create table public.tutor_pay_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  tutor_profile_id uuid not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  -- Per hour, in the requested currency's minor units.
  hourly_rate_minor bigint not null check (hourly_rate_minor > 0),
  note text check (note is null or (btrim(note) <> '' and length(note) <= 1000)),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'declined', 'replaced')),
  created_by_account_id uuid not null,
  created_at timestamptz not null default now(),
  decided_by_account_id uuid,
  decided_at timestamptz,
  decision_reason text
    check (decision_reason is null or (btrim(decision_reason) <> '' and length(decision_reason) <= 1000)),
  -- What staff approved; it can differ from what the tutor asked for.
  approved_currency text check (approved_currency is null or approved_currency ~ '^[A-Z]{3}$'),
  approved_hourly_rate_minor bigint
    check (approved_hourly_rate_minor is null or approved_hourly_rate_minor > 0),
  approved_effective_month date
    check (approved_effective_month is null or extract(day from approved_effective_month) = 1),
  foreign key (org_id, tutor_profile_id) references public.profiles(org_id, id) on delete restrict,
  foreign key (org_id, created_by_account_id) references public.accounts(org_id, id) on delete restrict,
  foreign key (org_id, decided_by_account_id) references public.accounts(org_id, id) on delete restrict,
  check (
    (status in ('pending', 'replaced') and decided_by_account_id is null
      and decision_reason is null and approved_currency is null)
    or (status = 'declined' and decided_by_account_id is not null and decided_at is not null
      and decision_reason is not null and approved_currency is null)
    or (status = 'approved' and decided_by_account_id is not null and decided_at is not null
      and decision_reason is not null and approved_currency is not null
      and approved_hourly_rate_minor is not null and approved_effective_month is not null)
  )
);

-- A tutor has at most one request waiting; asking again replaces it.
create unique index tutor_pay_requests_one_pending
  on public.tutor_pay_requests (org_id, tutor_profile_id) where status = 'pending';
create index tutor_pay_requests_tutor_idx
  on public.tutor_pay_requests (org_id, tutor_profile_id, created_at desc);

comment on table public.tutor_pay_requests is
  'ADR-026 step 2c: the pay currency and hourly rate a tutor asked for at sign-up, and what staff decided.';

-- Written by the API with the service role; no client policies.
alter table public.tutor_pay_requests enable row level security;
revoke all on public.tutor_pay_requests from anon, authenticated;

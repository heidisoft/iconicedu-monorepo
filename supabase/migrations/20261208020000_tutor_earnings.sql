-- Tutor earnings (TASK-030, TASK-031, REQ-019, REQ-020, ALT-016, ALT-017).
--
--   org_billing_settings (new columns)  tenant pay timing, short-lesson policy,
--                                       cover-up deadline, family price visibility
--   tutor_pay_timing_overrides          per-tutor and per-classroom pay timing
--   lesson_charges.pay_timing           the timing that applied to each charge
--   lesson_cover_ups                    minutes owed after a short lesson
--   tutor_pay_locks                     tutor pay fixed when a statement is approved
--   tutor_payouts                       payouts staff made outside the app
--
-- Tutor pay itself is already recorded on every lesson charge, so earnings are
-- read from charges and never recalculated.

alter table public.org_billing_settings
  add column tutor_pay_timing text not null default 'on_delivery'
    check (tutor_pay_timing in ('on_delivery', 'on_collection')),
  add column short_lesson_policy text not null default 'cover_up'
    check (short_lesson_policy in ('cover_up', 'prorate')),
  add column cover_up_deadline_days integer not null default 30
    check (cover_up_deadline_days between 1 and 365),
  add column tutors_see_family_price boolean not null default false;

comment on column public.org_billing_settings.tutor_pay_timing is
  'Tenant default: tutors are paid for confirmed lessons (on_delivery) or once the family has paid (on_collection).';
comment on column public.org_billing_settings.short_lesson_policy is
  'Copied onto each enrollment at booking: a short lesson owes a cover-up (default) or is prorated.';

-- Append-only: the newest effective override wins, a classroom over a tutor.
create table public.tutor_pay_timing_overrides (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  tutor_profile_id uuid,
  classroom_id uuid,
  pay_timing text not null check (pay_timing in ('on_delivery', 'on_collection')),
  effective_from date not null,
  reason text not null check (btrim(reason) <> '' and length(reason) <= 1000),
  created_by_account_id uuid not null,
  created_at timestamptz not null default now(),
  foreign key (org_id, tutor_profile_id) references public.profiles(org_id, id) on delete restrict,
  foreign key (org_id, classroom_id) references public.learning_spaces(org_id, id) on delete restrict,
  check ((tutor_profile_id is null) <> (classroom_id is null))
);

create index tutor_pay_timing_overrides_tutor_idx
  on public.tutor_pay_timing_overrides (org_id, tutor_profile_id, effective_from desc, created_at desc)
  where tutor_profile_id is not null;
create index tutor_pay_timing_overrides_classroom_idx
  on public.tutor_pay_timing_overrides (org_id, classroom_id, effective_from desc, created_at desc)
  where classroom_id is not null;

-- Null on charges written before pay timing existed; read as on_delivery.
alter table public.lesson_charges
  add column pay_timing text check (pay_timing is null or pay_timing in ('on_delivery', 'on_collection'));

-- One cover-up per lesson. The original tutor earns the verified minutes now
-- and `owed_pay_minor` once the cover-up is confirmed; another covering tutor
-- earns `covering_pay_minor` at their own rate instead.
create table public.lesson_cover_ups (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  enrollment_id uuid not null,
  occurrence_key timestamptz not null,
  original_lesson_charge_id uuid not null,
  original_tutor_profile_id uuid not null,
  covering_tutor_profile_id uuid not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  missing_minutes integer not null check (missing_minutes > 0),
  owed_pay_minor bigint not null check (owed_pay_minor >= 0),
  family_share_minor bigint not null check (family_share_minor >= 0),
  deadline date not null,
  status text not null default 'owed'
    check (status in ('owed', 'scheduled', 'confirmed', 'credited', 'cancelled')),
  scheduled_for timestamptz,
  covering_pay_minor bigint check (covering_pay_minor is null or covering_pay_minor >= 0),
  confirmed_at timestamptz,
  resolved_by_account_id uuid,
  resolution_note text check (resolution_note is null or length(resolution_note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, enrollment_id) references public.tutoring_enrollments(org_id, id) on delete restrict,
  foreign key (org_id, original_lesson_charge_id) references public.lesson_charges(org_id, id) on delete restrict,
  unique (org_id, enrollment_id, occurrence_key),
  unique (org_id, id),
  check ((status = 'confirmed') = (confirmed_at is not null and covering_pay_minor is not null))
);

create index lesson_cover_ups_open_idx
  on public.lesson_cover_ups (org_id, deadline) where status in ('owed', 'scheduled');
create index lesson_cover_ups_tutor_idx
  on public.lesson_cover_ups (org_id, covering_tutor_profile_id, status);

create table public.tutor_pay_locks (
  org_id uuid not null references public.orgs(id) on delete restrict,
  lesson_charge_id uuid not null,
  document_id uuid not null,
  tutor_profile_id uuid not null,
  period_month date not null check (extract(day from period_month) = 1),
  tutor_pay_minor bigint not null check (tutor_pay_minor >= 0),
  locked_at timestamptz not null default now(),
  primary key (org_id, lesson_charge_id),
  foreign key (org_id, lesson_charge_id) references public.lesson_charges(org_id, id) on delete restrict,
  foreign key (org_id, document_id) references public.billing_documents(org_id, id) on delete restrict
);

create index tutor_pay_locks_tutor_idx
  on public.tutor_pay_locks (org_id, tutor_profile_id, period_month);

create table public.tutor_payouts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  tutor_profile_id uuid not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  amount_minor bigint not null check (amount_minor > 0),
  paid_on date not null,
  method text not null check (method in ('bank_transfer', 'cash', 'cheque', 'payroll', 'other')),
  reference text check (reference is null or (btrim(reference) <> '' and length(reference) <= 200)),
  period_month date check (period_month is null or extract(day from period_month) = 1),
  note text check (note is null or length(note) <= 1000),
  recorded_by_account_id uuid not null,
  created_at timestamptz not null default now(),
  foreign key (org_id, tutor_profile_id) references public.profiles(org_id, id) on delete restrict
);

create index tutor_payouts_tutor_idx
  on public.tutor_payouts (org_id, tutor_profile_id, paid_on desc);

create trigger tutor_pay_timing_overrides_append_only
  before update or delete on public.tutor_pay_timing_overrides
  for each row execute function public.reject_billing_history_mutation();
create trigger tutor_pay_locks_append_only
  before update or delete on public.tutor_pay_locks
  for each row execute function public.reject_billing_history_mutation();
create trigger tutor_payouts_append_only
  before update or delete on public.tutor_payouts
  for each row execute function public.reject_billing_history_mutation();
create trigger tutor_payouts_no_truncate
  before truncate on public.tutor_payouts
  for each statement execute function public.reject_billing_history_mutation();

alter table public.tutor_pay_timing_overrides enable row level security;
alter table public.lesson_cover_ups enable row level security;
alter table public.tutor_pay_locks enable row level security;
alter table public.tutor_payouts enable row level security;
revoke all on public.tutor_pay_timing_overrides from public, anon, authenticated, service_role;
revoke all on public.lesson_cover_ups from public, anon, authenticated, service_role;
revoke all on public.tutor_pay_locks from public, anon, authenticated, service_role;
revoke all on public.tutor_payouts from public, anon, authenticated, service_role;
grant select, insert on public.tutor_pay_timing_overrides to service_role;
grant select, insert, update on public.lesson_cover_ups to service_role;
grant select, insert on public.tutor_pay_locks to service_role;
grant select, insert on public.tutor_payouts to service_role;

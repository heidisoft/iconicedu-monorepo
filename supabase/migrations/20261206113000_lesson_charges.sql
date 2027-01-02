-- Lesson outcomes posted to billing (TASK-005, plan §1.2, REQ-019, REQ-021).
--
-- Each enrolled learner's occurrence gets at most one *current* lesson charge.
-- Charges are append-only and versioned: when an outcome changes (a staff undo,
-- a dispute raised after confirmation, a staff resolution), a new version is
-- written and the ledger postings of the previous one are reversed. Ledger
-- operation keys include the version, so the sweep and any retry converge.
--
--   lesson_billing_resolutions  staff decisions that close an on-hold lesson
--   lesson_charges              versioned outcome, price split and settlement
--   lesson_billing_states       worker bookkeeping: what to re-evaluate and when

create table public.lesson_billing_resolutions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  enrollment_id uuid not null,
  occurrence_key timestamptz not null,
  decision text not null check (decision in (
    'delivered', 'teacher_absent', 'did_not_happen', 'student_absent', 'not_billable'
  )),
  verified_minutes integer check (verified_minutes is null or verified_minutes > 0),
  actor_account_id uuid not null,
  reason text not null check (btrim(reason) <> '' and length(reason) <= 1000),
  created_at timestamptz not null default now(),
  foreign key (org_id, enrollment_id) references public.tutoring_enrollments(org_id, id) on delete restrict,
  check ((decision = 'delivered') = (verified_minutes is not null))
);

create index lesson_billing_resolutions_lesson_idx
  on public.lesson_billing_resolutions (org_id, enrollment_id, occurrence_key, created_at desc);

create table public.lesson_charges (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  enrollment_id uuid not null,
  occurrence_key timestamptz not null,
  version integer not null check (version > 0),
  schedule_id uuid not null,
  learner_profile_id uuid not null,
  tutor_profile_id uuid not null,
  classroom_id uuid,
  billing_family_id uuid not null,
  billing_account_id uuid not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  billing_date date not null,
  payment_option text not null check (payment_option in ('lesson_credit', 'pay_after')),
  -- 'reversed' records that an earlier charge no longer stands (the lesson is
  -- waiting or on hold again); it carries no amount.
  outcome text not null check (outcome in ('billable', 'not_billable', 'reversed')),
  scheduled_minutes integer not null check (scheduled_minutes > 0),
  charge_minutes integer not null default 0 check (charge_minutes >= 0),
  cover_up_minutes integer not null default 0 check (cover_up_minutes >= 0),
  family_price_minor bigint not null default 0 check (family_price_minor >= 0),
  tutor_pay_minor bigint not null default 0 check (tutor_pay_minor >= 0),
  margin_minor bigint not null default 0 check (margin_minor >= 0),
  discount_minor bigint not null default 0 check (discount_minor >= 0),
  tax_minor bigint not null default 0 check (tax_minor >= 0),
  -- Where the price came from (quote provenance or effective settings); never shown to families.
  pricing jsonb not null default '{}'::jsonb,
  -- Lesson credit only: what reserved credit paid, and what is owed (REQ-021, never negative credit).
  credit_used_minor bigint not null default 0 check (credit_used_minor >= 0),
  owed_minor bigint not null default 0 check (owed_minor >= 0),
  inputs_fingerprint text not null check (btrim(inputs_fingerprint) <> ''),
  actor_kind text not null check (actor_kind in ('staff', 'system')),
  actor_id uuid,
  created_at timestamptz not null default now(),
  foreign key (org_id, enrollment_id) references public.tutoring_enrollments(org_id, id) on delete restrict,
  foreign key (org_id, billing_account_id, currency)
    references public.family_billing_accounts(org_id, id, currency) on delete restrict,
  foreign key (org_id, learner_profile_id) references public.profiles(org_id, id) on delete restrict,
  foreign key (org_id, classroom_id) references public.learning_spaces(org_id, id) on delete restrict,
  unique (org_id, enrollment_id, occurrence_key, version),
  unique (org_id, id),
  check (actor_kind = 'system' or actor_id is not null),
  check (outcome = 'billable' or (
    family_price_minor = 0 and tutor_pay_minor = 0 and margin_minor = 0
    and credit_used_minor = 0 and owed_minor = 0 and charge_minutes = 0 and cover_up_minutes = 0
  )),
  check (payment_option = 'lesson_credit' or (credit_used_minor = 0 and owed_minor = 0)),
  check (
    outcome <> 'billable' or payment_option <> 'lesson_credit'
    or credit_used_minor + owed_minor = family_price_minor + tax_minor
  ),
  check (family_price_minor = tutor_pay_minor + margin_minor - discount_minor)
);

create index lesson_charges_account_idx
  on public.lesson_charges (org_id, billing_account_id, billing_date);
create index lesson_charges_current_idx
  on public.lesson_charges (org_id, enrollment_id, occurrence_key, version desc);

create trigger lesson_charges_append_only
  before update or delete on public.lesson_charges
  for each row execute function public.reject_billing_history_mutation();
create trigger lesson_charges_no_truncate
  before truncate on public.lesson_charges
  for each statement execute function public.reject_billing_history_mutation();
create trigger lesson_billing_resolutions_append_only
  before update or delete on public.lesson_billing_resolutions
  for each row execute function public.reject_billing_history_mutation();
create trigger lesson_billing_resolutions_no_truncate
  before truncate on public.lesson_billing_resolutions
  for each statement execute function public.reject_billing_history_mutation();

create table public.lesson_billing_states (
  org_id uuid not null references public.orgs(id) on delete restrict,
  enrollment_id uuid not null,
  occurrence_key timestamptz not null,
  schedule_id uuid not null,
  status text not null check (status in (
    'waiting', 'on_hold', 'billable', 'not_billable', 'outside_billing', 'not_scheduled'
  )),
  current_version integer,
  -- Newest completion or resolution change seen when last evaluated.
  inputs_seen_at timestamptz,
  evaluated_at timestamptz not null default now(),
  -- Set while an undo window is open, so the sweep comes back when it closes.
  next_check_at timestamptz,
  attempts integer not null default 0,
  last_error text,
  primary key (org_id, enrollment_id, occurrence_key),
  foreign key (org_id, enrollment_id) references public.tutoring_enrollments(org_id, id) on delete restrict
);

create index lesson_billing_states_on_hold_idx
  on public.lesson_billing_states (org_id, status) where status = 'on_hold';
create index lesson_billing_states_next_check_idx
  on public.lesson_billing_states (next_check_at) where next_check_at is not null;

alter table public.lesson_billing_resolutions enable row level security;
alter table public.lesson_charges enable row level security;
alter table public.lesson_billing_states enable row level security;
revoke all on public.lesson_billing_resolutions from public, anon, authenticated, service_role;
revoke all on public.lesson_charges from public, anon, authenticated, service_role;
revoke all on public.lesson_billing_states from public, anon, authenticated, service_role;
grant select, insert on public.lesson_billing_resolutions to service_role;
grant select, insert on public.lesson_charges to service_role;
grant select, insert, update on public.lesson_billing_states to service_role;

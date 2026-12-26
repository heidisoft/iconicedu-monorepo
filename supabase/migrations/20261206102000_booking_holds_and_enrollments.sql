-- Booking holds, occurrence claims and confirmed tutoring enrollments (TASK-004, TASK-007, CON-009).
-- Overlap is excluded by the database: two active claims can never share a tutor
-- or a learner at the same time, whichever writer inserts them.

create extension if not exists btree_gist with schema extensions;

alter table public.families
  add constraint families_org_id_id_key unique (org_id, id);
alter table public.profiles
  add constraint profiles_org_id_id_key unique (org_id, id);

create table public.booking_holds (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  operation_key text not null check (btrim(operation_key) <> '' and length(operation_key) <= 200),
  kind text not null check (kind in ('recurring', 'trial')),
  billing_family_id uuid not null,
  learner_profile_id uuid not null,
  tutor_profile_id uuid not null,
  subject_id uuid not null,
  offering_id uuid not null,
  payment_option text not null check (payment_option in ('lesson_credit', 'pay_after')),
  first_purchase text
    check (first_purchase in ('first_lesson', 'rest_of_month', 'this_and_next_month', 'lesson_count')),
  weekday text check (weekday in ('MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU')),
  tutor_local_time text not null check (tutor_local_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  tutor_timezone text not null check (btrim(tutor_timezone) <> ''),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  quote_version text not null check (quote_version ~ '^[0-9a-f]{64}$'),
  quote jsonb not null,
  status text not null default 'held' check (status in ('held', 'confirmed', 'expired', 'released')),
  expires_at timestamptz not null,
  created_by_kind text not null check (created_by_kind in ('guardian', 'staff')),
  created_by_account_id uuid not null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  foreign key (org_id, billing_family_id) references public.families(org_id, id) on delete restrict,
  foreign key (org_id, learner_profile_id) references public.profiles(org_id, id) on delete restrict,
  foreign key (org_id, tutor_profile_id) references public.educator_profiles(org_id, profile_id) on delete restrict,
  foreign key (org_id, subject_id) references public.org_subject_catalog(org_id, id) on delete restrict,
  foreign key (org_id, offering_id) references public.tutoring_class_offerings(org_id, id) on delete restrict,
  foreign key (org_id, created_by_account_id) references public.accounts(org_id, id) on delete restrict,
  check ((kind = 'recurring') = (weekday is not null)),
  check ((payment_option = 'lesson_credit') = (first_purchase is not null)),
  check (expires_at > created_at),
  check ((status = 'held') = (resolved_at is null)),
  unique (org_id, operation_key),
  unique (org_id, id)
);

create index booking_holds_expiry_idx on public.booking_holds (expires_at) where status = 'held';

create table public.booking_occurrence_claims (
  id bigint generated always as identity primary key,
  org_id uuid not null,
  hold_id uuid not null,
  tutor_profile_id uuid not null,
  learner_profile_id uuid not null,
  slot tstzrange not null check (not isempty(slot) and lower_inc(slot) and not upper_inc(slot)),
  active boolean not null default true,
  foreign key (org_id, hold_id) references public.booking_holds(org_id, id) on delete restrict,
  constraint booking_occurrence_claims_tutor_overlap
    exclude using gist (org_id with =, tutor_profile_id with =, slot with &&) where (active),
  constraint booking_occurrence_claims_learner_overlap
    exclude using gist (org_id with =, learner_profile_id with =, slot with &&) where (active)
);

create index booking_occurrence_claims_hold_idx on public.booking_occurrence_claims (hold_id);

create table public.tutoring_enrollments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  hold_id uuid not null,
  kind text not null check (kind in ('recurring', 'trial')),
  billing_family_id uuid not null,
  learner_profile_id uuid not null,
  tutor_profile_id uuid not null,
  subject_id uuid not null,
  offering_id uuid not null,
  payment_option text not null check (payment_option in ('lesson_credit', 'pay_after')),
  first_purchase text,
  billing_start_date date not null,
  policy_snapshot jsonb not null,
  quote jsonb not null,
  paying_guardian_account_id uuid,
  accepted_terms_version text check (accepted_terms_version is null or btrim(accepted_terms_version) <> ''),
  confirmed_by_kind text not null check (confirmed_by_kind in ('guardian', 'staff', 'stripe')),
  confirmed_by_account_id uuid,
  confirmation_method text not null
    check (confirmation_method in ('self_service', 'staff_phone_terms', 'credit_payment', 'staff_external_payment')),
  classroom_id uuid,
  status text not null default 'active' check (status in ('active', 'paused', 'withdrawn')),
  created_at timestamptz not null default now(),
  foreign key (org_id, hold_id) references public.booking_holds(org_id, id) on delete restrict,
  foreign key (org_id, billing_family_id) references public.families(org_id, id) on delete restrict,
  foreign key (org_id, learner_profile_id) references public.profiles(org_id, id) on delete restrict,
  foreign key (org_id, tutor_profile_id) references public.educator_profiles(org_id, profile_id) on delete restrict,
  foreign key (org_id, subject_id) references public.org_subject_catalog(org_id, id) on delete restrict,
  foreign key (org_id, offering_id) references public.tutoring_class_offerings(org_id, id) on delete restrict,
  foreign key (org_id, paying_guardian_account_id) references public.accounts(org_id, id) on delete restrict,
  foreign key (org_id, classroom_id) references public.learning_spaces(org_id, id) on delete restrict,
  check ((confirmed_by_kind = 'stripe') = (confirmed_by_account_id is null)),
  check (payment_option <> 'pay_after' or (accepted_terms_version is not null and paying_guardian_account_id is not null)),
  -- A hold confirms into at most one enrollment, so a repeated acceptance is a no-op.
  unique (org_id, hold_id),
  unique (org_id, id)
);

-- Releasing or expiring a hold frees its capacity in the same statement.
create function public.release_booking_hold_claims()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status in ('expired', 'released') and old.status = 'held' then
    update public.booking_occurrence_claims
       set active = false
     where org_id = new.org_id and hold_id = new.id and active;
  end if;
  return new;
end;
$$;

create trigger booking_holds_release_claims
  after update of status on public.booking_holds
  for each row execute function public.release_booking_hold_claims();

-- Holds only move forward: held -> confirmed | expired | released.
create function public.guard_booking_hold_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status <> 'held' and new.status is distinct from old.status then
    raise exception 'booking hold % is already %', old.id, old.status using errcode = '23514';
  end if;
  if (new.id, new.org_id, new.operation_key, new.quote_version, new.expires_at)
     is distinct from (old.id, old.org_id, old.operation_key, old.quote_version, old.expires_at) then
    raise exception 'booking hold identity and quote are immutable' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger booking_holds_guard_transition
  before update on public.booking_holds
  for each row execute function public.guard_booking_hold_transition();

create function public.expire_booking_holds(p_org_id uuid default null)
returns integer
language sql
set search_path = ''
as $$
  with expired as (
    update public.booking_holds
       set status = 'expired', resolved_at = now()
     where status = 'held' and expires_at <= now()
       and (p_org_id is null or org_id = p_org_id)
    returning 1
  )
  select count(*)::integer from expired;
$$;

alter table public.booking_holds enable row level security;
alter table public.booking_occurrence_claims enable row level security;
alter table public.tutoring_enrollments enable row level security;
revoke all on public.booking_holds from public, anon, authenticated, service_role;
revoke all on public.booking_occurrence_claims from public, anon, authenticated, service_role;
revoke all on public.tutoring_enrollments from public, anon, authenticated, service_role;
revoke all on function public.expire_booking_holds(uuid) from public, anon, authenticated;
revoke all on function public.release_booking_hold_claims() from public, anon, authenticated;
revoke all on function public.guard_booking_hold_transition() from public, anon, authenticated;
grant select, insert, update (status, resolved_at) on public.booking_holds to service_role;
grant select, insert, update (active) on public.booking_occurrence_claims to service_role;
grant select, insert, update (classroom_id, status) on public.tutoring_enrollments to service_role;
grant execute on function public.expire_booking_holds(uuid) to service_role;

select cron.schedule('expire-booking-holds', '* * * * *', $$select public.expire_booking_holds()$$);

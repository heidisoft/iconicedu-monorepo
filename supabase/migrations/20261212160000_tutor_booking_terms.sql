-- Tutor-specific commercial terms for self-booked one-to-one tutoring.
-- Organization/subject class offerings remain the fallback until staff publishes
-- terms for a qualified tutor and subject.
create table public.tutor_booking_terms (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  tutor_profile_id uuid not null,
  subject_id uuid not null,
  effective_from date not null,
  payment_option text not null
    check (payment_option in ('lesson_credit', 'pay_after')),
  trial_enabled boolean not null default false,
  trial_price_minor bigint
    check (trial_price_minor is null or trial_price_minor >= 0),
  created_by_account_id uuid not null,
  created_at timestamptz not null default now(),
  foreign key (org_id, tutor_profile_id)
    references public.educator_profiles(org_id, profile_id) on delete restrict,
  foreign key (org_id, subject_id)
    references public.org_subject_catalog(org_id, id) on delete restrict,
  foreign key (org_id, created_by_account_id)
    references public.accounts(org_id, id) on delete restrict,
  constraint tutor_booking_terms_trial_price_needs_trial
    check (trial_enabled or trial_price_minor is null),
  unique (org_id, tutor_profile_id, subject_id, effective_from)
);

create index tutor_booking_terms_effective_idx
  on public.tutor_booking_terms(org_id, tutor_profile_id, subject_id, effective_from desc);

alter table public.tutor_booking_terms enable row level security;
revoke all on public.tutor_booking_terms from public, anon, authenticated, service_role;
grant select, insert on public.tutor_booking_terms to service_role;

comment on table public.tutor_booking_terms is
  'Effective-dated payment and trial terms for one tutor teaching one subject.';

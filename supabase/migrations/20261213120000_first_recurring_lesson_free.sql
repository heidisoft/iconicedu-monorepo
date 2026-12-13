-- One-time academy-funded introductory offer for prepaid recurring tutoring.
-- It is separate from a standalone trial and is redeemed once per learner and
-- subject, even if the learner later changes tutor.

alter table public.tutoring_class_offerings
  add column introductory_offer text not null default 'none'
    check (introductory_offer in ('none', 'first_recurring_lesson_free')),
  add constraint tutoring_class_offerings_intro_offer_requires_credit
    check (introductory_offer = 'none' or default_payment_option = 'lesson_credit');

alter table public.tutor_booking_terms
  add column introductory_offer text not null default 'none'
    check (introductory_offer in ('none', 'first_recurring_lesson_free')),
  add constraint tutor_booking_terms_intro_offer_requires_credit
    check (introductory_offer = 'none' or payment_option = 'lesson_credit');

create table public.tutoring_introductory_offer_redemptions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  learner_profile_id uuid not null,
  subject_id uuid not null,
  tutor_profile_id uuid not null,
  enrollment_id uuid not null,
  offer_type text not null check (offer_type = 'first_recurring_lesson_free'),
  lesson_start_at timestamptz not null,
  discount_minor bigint not null check (discount_minor >= 0),
  created_at timestamptz not null default now(),
  foreign key (org_id, learner_profile_id)
    references public.learner_profiles(org_id, profile_id) on delete restrict,
  foreign key (org_id, tutor_profile_id)
    references public.educator_profiles(org_id, profile_id) on delete restrict,
  foreign key (org_id, subject_id)
    references public.org_subject_catalog(org_id, id) on delete restrict,
  foreign key (org_id, enrollment_id)
    references public.tutoring_enrollments(org_id, id) on delete restrict,
  unique (org_id, learner_profile_id, subject_id, offer_type),
  unique (org_id, enrollment_id)
);

create index tutoring_intro_offer_redemptions_enrollment_idx
  on public.tutoring_introductory_offer_redemptions(org_id, enrollment_id);

alter table public.tutoring_introductory_offer_redemptions enable row level security;
revoke all on public.tutoring_introductory_offer_redemptions
  from public, anon, authenticated, service_role;
grant select, insert on public.tutoring_introductory_offer_redemptions to service_role;

comment on table public.tutoring_introductory_offer_redemptions is
  'Append-only claims for academy-funded introductory recurring lesson offers.';

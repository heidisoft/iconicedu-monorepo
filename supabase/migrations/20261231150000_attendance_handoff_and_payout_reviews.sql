-- ADR-044: who completes a lesson, and a review before tutors are paid.
--
-- 1. session_attendance_proposals: what staff who may record attendance, but not decide
--    charges, say happened at a session. While the newest one is open it holds the
--    lessons it is about, until billing staff record their decision. `withdrawn` closes
--    an earlier answer: the lesson took place in full after all.
-- 2. tutor_payout_reviews: staff looked at what a tutor is paid for a month and approved
--    it. The fingerprint covers every payable lesson and amount, so an approval stops
--    counting as soon as what it approved changes.
--
-- Both are append-only.

create table public.session_attendance_proposals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  schedule_id uuid not null,
  occurrence_key timestamptz not null,
  outcome text not null
    check (outcome in ('completed', 'no_show', 'tutor_absent', 'did_not_happen')),
  absent_enrollment_ids uuid[] not null default '{}',
  verified_minutes integer check (verified_minutes between 1 and 600),
  reason text not null check (btrim(reason) <> '' and length(reason) <= 500),
  withdrawn boolean not null default false,
  proposed_by_account_id uuid not null,
  created_at timestamptz not null default now(),
  constraint session_attendance_proposals_completed_details check (
    outcome = 'completed' or (verified_minutes is null and absent_enrollment_ids = '{}')
  )
);

create index session_attendance_proposals_session_idx
  on public.session_attendance_proposals (org_id, schedule_id, occurrence_key, created_at desc);

comment on table public.session_attendance_proposals is
  'What attendance staff say happened at a session, waiting for billing staff. Append-only.';
comment on column public.session_attendance_proposals.verified_minutes is
  'Minutes taught when the lesson ran short; null for the whole lesson.';

create table public.tutor_payout_reviews (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  tutor_profile_id uuid not null,
  period_month date not null check (extract(day from period_month) = 1),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  approved_minor bigint not null,
  lesson_count integer not null check (lesson_count >= 0),
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  note text check (note is null or (btrim(note) <> '' and length(note) <= 1000)),
  reviewed_by_account_id uuid not null,
  created_at timestamptz not null default now(),
  foreign key (org_id, tutor_profile_id) references public.profiles(org_id, id) on delete restrict
);

create index tutor_payout_reviews_tutor_idx
  on public.tutor_payout_reviews (org_id, period_month, tutor_profile_id, currency, created_at desc);

comment on table public.tutor_payout_reviews is
  'Staff approval of what a tutor is paid for a month, needed before a payout. Append-only.';
comment on column public.tutor_payout_reviews.fingerprint is
  'SHA-256 of the payable lessons and adjustments approved; a different one needs a new review.';

create trigger session_attendance_proposals_append_only
  before update or delete on public.session_attendance_proposals
  for each row execute function public.reject_billing_history_mutation();
create trigger session_attendance_proposals_no_truncate
  before truncate on public.session_attendance_proposals
  for each statement execute function public.reject_billing_history_mutation();
create trigger tutor_payout_reviews_append_only
  before update or delete on public.tutor_payout_reviews
  for each row execute function public.reject_billing_history_mutation();
create trigger tutor_payout_reviews_no_truncate
  before truncate on public.tutor_payout_reviews
  for each statement execute function public.reject_billing_history_mutation();

alter table public.session_attendance_proposals enable row level security;
alter table public.tutor_payout_reviews enable row level security;
revoke all on public.session_attendance_proposals from public, anon, authenticated, service_role;
revoke all on public.tutor_payout_reviews from public, anon, authenticated, service_role;
grant select, insert on public.session_attendance_proposals to service_role;
grant select, insert on public.tutor_payout_reviews to service_role;

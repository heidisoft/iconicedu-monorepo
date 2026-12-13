-- Tutor-set cancellation terms and a separate notice for family moves (#370, ADR-020).
--
-- A tutor proposes how many late family cancellations they forgive each month
-- and whether a late move uses that allowance. Staff approve or decline it. The
-- latest approved terms are copied into new bookings; classes already booked
-- keep theirs. A tutor with none uses the class offering's allowance.

create table public.tutor_cancellation_terms (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  tutor_profile_id uuid not null,
  late_cancel_allowance_per_month integer not null
    check (late_cancel_allowance_per_month between 0 and 10),
  late_moves_count boolean not null,
  -- 'replaced': the tutor asked again before staff decided.
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'declined', 'replaced')),
  submitted_by_account_id uuid not null,
  submitted_at timestamptz not null default now(),
  decided_by_account_id uuid,
  decided_at timestamptz,
  decision_reason text check (btrim(decision_reason) <> ''),
  foreign key (org_id, tutor_profile_id)
    references public.educator_profiles(org_id, profile_id) on delete restrict,
  foreign key (org_id, submitted_by_account_id)
    references public.accounts(org_id, id) on delete restrict,
  foreign key (org_id, decided_by_account_id)
    references public.accounts(org_id, id) on delete restrict,
  constraint tutor_cancellation_terms_decision check (
    (status = 'pending' and decided_at is null and decided_by_account_id is null
      and decision_reason is null)
    or (status = 'replaced' and decided_at is not null and decided_by_account_id is null)
    or (status in ('approved', 'declined') and decided_at is not null
      and decided_by_account_id is not null and decision_reason is not null)
  )
);

-- One request waits at a time.
create unique index tutor_cancellation_terms_pending_idx
  on public.tutor_cancellation_terms (org_id, tutor_profile_id)
  where status = 'pending';

create index tutor_cancellation_terms_approved_idx
  on public.tutor_cancellation_terms (org_id, tutor_profile_id, decided_at desc)
  where status = 'approved';

alter table public.tutor_cancellation_terms enable row level security;
revoke all on public.tutor_cancellation_terms from public, anon, authenticated, service_role;
grant select, insert on public.tutor_cancellation_terms to service_role;
grant update (status, decided_by_account_id, decided_at, decision_reason)
  on public.tutor_cancellation_terms to service_role;

comment on table public.tutor_cancellation_terms is
  'Late-cancel allowance and late-move rule a tutor proposes and staff approve; copied into new bookings.';

-- Moving a lesson no longer needs the notice a new weekly class does.
alter table public.tutoring_class_offerings
  add column family_move_notice_hours integer not null default 24
    check (family_move_notice_hours between 0 and 336);

comment on column public.tutoring_class_offerings.family_move_notice_hours is
  'Hours from now before the earliest time a family can move a lesson or take a make-up to.';

-- A late move can use the allowance too. It earns no make-up of its own.
alter table public.tutoring_lesson_changes
  drop constraint tutoring_lesson_changes_allowance,
  add constraint tutoring_lesson_changes_allowance check (
    (allowance_month is null and allowance_number is null and make_up_by is null
      and tutor_share_profile_id is null and tutor_share_minor is null
      and tutor_share_currency is null and tutor_share_on is null)
    or (((kind = 'cancellation' and cancellation = 'family_late')
        or (kind = 'makeup' and make_up_by is null))
      and allowance_month = date_trunc('month', allowance_month)::date
      and allowance_number is not null and tutor_share_profile_id is not null
      and tutor_share_minor is not null and tutor_share_currency is not null
      and tutor_share_on is not null)
  );

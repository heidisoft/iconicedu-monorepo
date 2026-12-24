-- ADR-032 Phase 4: a tutor proposes extra lessons; the family accepts and pays.
--
-- A proposal is a set of times on one weekly class. While it waits, each time holds
-- the tutor and the learner through a booking_occurrence_claims row, the same rows
-- booking holds use, so every reader of taken time (booking search, moves, extra
-- lessons, the schedule conflict guard) already respects it, and the exclusion
-- constraints keep two claims from overlapping. Accepting books each chosen time as
-- an ADR-025 extra lesson with booked_by = 'tutor'.
--
-- Statuses move forward only:
--   awaiting_staff   -> awaiting_family | declined | withdrawn | expired
--   awaiting_family  -> awaiting_payment | accepted | declined | withdrawn | expired
--   awaiting_payment -> accepted | withdrawn | expired
-- Leaving a waiting status frees every time not booked, in the same statement.

create table public.tutoring_lesson_proposals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  enrollment_id uuid not null,
  tutor_profile_id uuid not null,
  proposed_by_account_id uuid not null,
  note text check (note is null or char_length(note) between 1 and 500),
  status text not null
    check (status in ('awaiting_staff', 'awaiting_family', 'awaiting_payment',
                      'accepted', 'declined', 'expired', 'withdrawn')),
  -- The option's settings when proposed, so a later change doesn't alter a waiting proposal.
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  expires_at timestamptz not null,
  -- Staff approval, when the option asks for it.
  reviewed_by_account_id uuid,
  reviewed_at timestamptz,
  -- The family's answer, or the reason staff or the tutor ended it.
  decided_by_account_id uuid,
  decided_at timestamptz,
  decline_reason text check (decline_reason is null or char_length(decline_reason) between 1 and 500),
  -- What the family pays to accept, when anything (DEC-02, DEC-03).
  payment_id uuid,
  operation_key text not null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  check (expires_at > created_at),
  check ((status in ('accepted', 'declined', 'expired', 'withdrawn')) = (resolved_at is not null)),
  check (status <> 'awaiting_payment' or payment_id is not null),
  foreign key (org_id, enrollment_id)
    references public.tutoring_enrollments (org_id, id) on delete restrict,
  foreign key (org_id, tutor_profile_id)
    references public.educator_profiles (org_id, profile_id) on delete restrict,
  foreign key (org_id, payment_id)
    references public.family_payments (org_id, id) on delete restrict,
  unique (org_id, operation_key),
  unique (org_id, id)
);

create index tutoring_lesson_proposals_enrollment_idx
  on public.tutoring_lesson_proposals (org_id, enrollment_id, created_at desc);
create index tutoring_lesson_proposals_waiting_idx
  on public.tutoring_lesson_proposals (expires_at)
  where status in ('awaiting_staff', 'awaiting_family', 'awaiting_payment');
create unique index tutoring_lesson_proposals_payment_idx
  on public.tutoring_lesson_proposals (org_id, payment_id) where payment_id is not null;

-- For the composite key from extra lessons below.
alter table public.tutoring_extra_lessons
  add constraint tutoring_extra_lessons_org_id_id_key unique (org_id, id);

create table public.tutoring_lesson_proposal_times (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  proposal_id uuid not null,
  start_at timestamptz not null,
  end_at timestamptz not null,
  -- proposed: waiting; chosen: the family accepted it and is paying; booked: an extra
  -- lesson now; released: not taken (declined, not chosen, expired, withdrawn).
  status text not null default 'proposed'
    check (status in ('proposed', 'chosen', 'booked', 'released')),
  -- The family price when accepted; null before.
  price_minor bigint check (price_minor is null or price_minor >= 0),
  extra_lesson_id uuid,
  check (end_at > start_at),
  check ((status = 'booked') = (extra_lesson_id is not null)),
  foreign key (org_id, proposal_id)
    references public.tutoring_lesson_proposals (org_id, id) on delete cascade,
  foreign key (org_id, extra_lesson_id)
    references public.tutoring_extra_lessons (org_id, id) on delete restrict,
  unique (org_id, proposal_id, start_at),
  unique (org_id, id)
);

-- A proposal time holds the tutor and learner like a booking hold does.
alter table public.booking_occurrence_claims
  alter column hold_id drop not null,
  add column proposal_time_id uuid,
  add constraint booking_occurrence_claims_proposal_time_fkey
    foreign key (org_id, proposal_time_id)
    references public.tutoring_lesson_proposal_times (org_id, id) on delete restrict,
  add constraint booking_occurrence_claims_one_source
    check (num_nonnulls(hold_id, proposal_time_id) = 1);

create index booking_occurrence_claims_proposal_time_idx
  on public.booking_occurrence_claims (proposal_time_id) where proposal_time_id is not null;

comment on column public.booking_occurrence_claims.proposal_time_id is
  'ADR-032: a tutor''s proposed extra lesson holding this time; hold_id is null then.';

-- A time that stops waiting frees its claim in the same statement.
create function public.release_lesson_proposal_time_claims()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status in ('booked', 'released') and old.status in ('proposed', 'chosen') then
    update public.booking_occurrence_claims
       set active = false
     where org_id = new.org_id and proposal_time_id = new.id and active;
  end if;
  return new;
end;
$$;

create trigger tutoring_lesson_proposal_times_release_claims
  after update of status on public.tutoring_lesson_proposal_times
  for each row execute function public.release_lesson_proposal_time_claims();

-- Statuses move forward only, and ending a proposal frees its times.
create function public.guard_lesson_proposal_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status is distinct from old.status and not (
    (old.status = 'awaiting_staff'
       and new.status in ('awaiting_family', 'declined', 'withdrawn', 'expired'))
    or (old.status = 'awaiting_family'
       and new.status in ('awaiting_payment', 'accepted', 'declined', 'withdrawn', 'expired'))
    or (old.status = 'awaiting_payment'
       and new.status in ('accepted', 'withdrawn', 'expired'))
  ) then
    raise exception 'lesson proposal % cannot go from % to %', old.id, old.status, new.status
      using errcode = '23514';
  end if;
  if (new.id, new.org_id, new.enrollment_id, new.tutor_profile_id, new.operation_key,
      new.created_at, new.proposed_by_account_id)
     is distinct from (old.id, old.org_id, old.enrollment_id, old.tutor_profile_id,
      old.operation_key, old.created_at, old.proposed_by_account_id) then
    raise exception 'lesson proposal % identity cannot change', old.id using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger tutoring_lesson_proposals_guard_transition
  before update on public.tutoring_lesson_proposals
  for each row execute function public.guard_lesson_proposal_transition();

create function public.release_lesson_proposal_times()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status in ('accepted', 'declined', 'expired', 'withdrawn')
     and old.status is distinct from new.status then
    update public.tutoring_lesson_proposal_times
       set status = 'released'
     where org_id = new.org_id and proposal_id = new.id and status in ('proposed', 'chosen');
  end if;
  return new;
end;
$$;

create trigger tutoring_lesson_proposals_release_times
  after update of status on public.tutoring_lesson_proposals
  for each row execute function public.release_lesson_proposal_times();

-- Tutors now book extra lessons too, through an accepted proposal.
alter table public.tutoring_extra_lessons
  drop constraint tutoring_extra_lessons_booked_by_check,
  add constraint tutoring_extra_lessons_booked_by_check
    check (booked_by in ('family', 'staff', 'tutor'));

-- Waiting proposals past their time expire every minute, like booking holds. The tutor
-- is told; the times are freed by the triggers above. A payment that lands later stays
-- as the family's credit (REQ-026).
create function public.expire_lesson_proposals(p_org_id uuid default null)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  expired record;
  total integer := 0;
  dedupe text;
begin
  for expired in
    update public.tutoring_lesson_proposals proposal
       set status = 'expired', resolved_at = now()
     where proposal.status in ('awaiting_staff', 'awaiting_family', 'awaiting_payment')
       and proposal.expires_at <= now()
       and (p_org_id is null or proposal.org_id = p_org_id)
    returning proposal.id, proposal.org_id, proposal.enrollment_id, proposal.tutor_profile_id
  loop
    total := total + 1;
    dedupe := 'billing_notice:lesson_proposal:' || expired.id || ':expired';
    if not exists (
      select 1 from public.event_outbox
       where org_id = expired.org_id and dedupe_key = dedupe
    ) then
      perform public.enqueue_event_outbox(
        expired.org_id,
        'billing_notice',
        dedupe,
        (
          select jsonb_build_object(
            'version', 1,
            'verb', 'billing.lesson_proposal.expired',
            'familyId', '',
            'familyName', null,
            'recipientProfileIds', jsonb_build_array(expired.tutor_profile_id),
            'amountMinor', null,
            'currency', hold.currency,
            'classroomTitle', space.title,
            'classroomId', enrollment.classroom_id,
            'proposalId', expired.id,
            'proposalFor', 'tutor'
          )
            from public.tutoring_enrollments enrollment
            join public.booking_holds hold
              on hold.org_id = enrollment.org_id and hold.id = enrollment.hold_id
            left join public.learning_spaces space
              on space.org_id = enrollment.org_id and space.id = enrollment.classroom_id
           where enrollment.org_id = expired.org_id and enrollment.id = expired.enrollment_id
        ),
        'tutoring_lesson_proposals',
        expired.id,
        'billing_notice'
      );
    end if;
  end loop;
  return total;
end;
$$;

alter table public.tutoring_lesson_proposals enable row level security;
alter table public.tutoring_lesson_proposal_times enable row level security;
-- No policies: only the API reads and writes these.
revoke all on public.tutoring_lesson_proposals from public, anon, authenticated, service_role;
revoke all on public.tutoring_lesson_proposal_times from public, anon, authenticated, service_role;
grant select, insert,
  update (status, reviewed_by_account_id, reviewed_at, decided_by_account_id, decided_at,
          decline_reason, payment_id, resolved_at, expires_at)
  on public.tutoring_lesson_proposals to service_role;
grant select, insert, update (status, price_minor, extra_lesson_id)
  on public.tutoring_lesson_proposal_times to service_role;
revoke all on function public.expire_lesson_proposals(uuid) from public, anon, authenticated;
revoke all on function public.release_lesson_proposal_time_claims() from public, anon, authenticated;
revoke all on function public.guard_lesson_proposal_transition() from public, anon, authenticated;
revoke all on function public.release_lesson_proposal_times() from public, anon, authenticated;
grant execute on function public.expire_lesson_proposals(uuid) to service_role;

select cron.schedule('expire-lesson-proposals', '* * * * *',
  $$select public.expire_lesson_proposals()$$);

comment on table public.tutoring_lesson_proposals is
  'ADR-032: extra lessons a tutor proposes; the family accepts (and pays) before they are booked.';
comment on table public.tutoring_lesson_proposal_times is
  'ADR-032: each proposed time, holding the tutor and learner through booking_occurrence_claims.';

-- Proposals are about money: a reason, financial retention, shown to the family.
insert into public.audit_actions (action, category, reason_required, visible_to_subjects, record_history, retention)
select 'billing.' || name, 'billing', true, true, true, 'financial'
from (values
  ('lesson_proposal_created'), ('lesson_proposal_approved'), ('lesson_proposal_declined'),
  ('lesson_proposal_withdrawn'), ('lesson_proposal_accepted')
) as actions(name);

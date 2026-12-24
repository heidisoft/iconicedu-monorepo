-- ADR-032 Phase 5 (§7): a tutor offers a new weekly class to a family they teach.
--
-- The tutor offers a weekly time in a subject, for a child the family may not have
-- added yet. While the offer waits, its weekly lessons hold the tutor's time through
-- booking_occurrence_claims rows that name no learner (DEC-06), so every reader of taken
-- time already respects it and the tutor exclusion constraint keeps it single. The
-- learner exclusion constraint ignores a NULL learner, as exclusion constraints do.
--
-- When the family chooses a child, the API releases the offer's claims and makes an
-- ordinary guardian booking hold for the same weekly time, in one transaction. The hold
-- records the offer, and so does the enrollment it confirms into (copied below), so
-- the tutor is told when the class is booked.
--
-- Statuses move forward only:
--   awaiting_staff  -> awaiting_family | declined | withdrawn | expired
--   awaiting_family -> chosen | declined | withdrawn | expired
--   chosen          -> booked | declined | expired   (follows its booking hold)
-- Leaving a waiting status frees the offer's claims in the same statement.

create table public.tutoring_class_offers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  family_id uuid not null,
  tutor_profile_id uuid not null,
  subject_id uuid not null,
  -- The grade the family told the tutor (DEC-07); the child's real grade is checked
  -- again when the booking hold is made.
  grade_id text not null check (btrim(grade_id) <> ''),
  first_lesson_at timestamptz not null,
  duration_minutes integer not null check (duration_minutes between 15 and 480),
  recurrence_weekday text not null
    check (recurrence_weekday in ('MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU')),
  recurrence_local_time text not null check (recurrence_local_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  recurrence_timezone text not null,
  child_name_hint text check (child_name_hint is null or char_length(child_name_hint) between 1 and 60),
  note text check (note is null or char_length(note) between 1 and 500),
  status text not null
    check (status in ('awaiting_staff', 'awaiting_family', 'chosen', 'booked',
                      'declined', 'expired', 'withdrawn')),
  -- The option's settings when offered, so a later change doesn't alter a waiting offer.
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  expires_at timestamptz not null,
  proposed_by_account_id uuid not null,
  reviewed_by_account_id uuid,
  reviewed_at timestamptz,
  decided_by_account_id uuid,
  decided_at timestamptz,
  decline_reason text check (decline_reason is null or char_length(decline_reason) between 1 and 500),
  -- The child the family chose, and the booking hold the offer became.
  learner_profile_id uuid,
  hold_id uuid,
  operation_key text not null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  check (expires_at > created_at),
  check ((status in ('booked', 'declined', 'expired', 'withdrawn')) = (resolved_at is not null)),
  check (status not in ('chosen', 'booked') or (hold_id is not null and learner_profile_id is not null)),
  foreign key (org_id, family_id) references public.families (org_id, id) on delete restrict,
  foreign key (org_id, tutor_profile_id)
    references public.educator_profiles (org_id, profile_id) on delete restrict,
  foreign key (org_id, subject_id)
    references public.org_subject_catalog (org_id, id) on delete restrict,
  foreign key (org_id, learner_profile_id) references public.profiles (org_id, id) on delete restrict,
  foreign key (org_id, hold_id) references public.booking_holds (org_id, id) on delete restrict,
  unique (org_id, operation_key),
  unique (org_id, id)
);

-- One offer at a time from a tutor to a family, until it is booked or ends.
create unique index tutoring_class_offers_one_open_idx
  on public.tutoring_class_offers (org_id, tutor_profile_id, family_id)
  where status in ('awaiting_staff', 'awaiting_family', 'chosen');
create index tutoring_class_offers_family_idx
  on public.tutoring_class_offers (org_id, family_id, created_at desc);
create index tutoring_class_offers_tutor_idx
  on public.tutoring_class_offers (org_id, tutor_profile_id, created_at desc);
create index tutoring_class_offers_waiting_idx
  on public.tutoring_class_offers (expires_at)
  where status in ('awaiting_staff', 'awaiting_family');
create unique index tutoring_class_offers_hold_idx
  on public.tutoring_class_offers (org_id, hold_id) where hold_id is not null;

-- An offer holds the tutor's weekly time with claims that name no learner yet.
alter table public.booking_occurrence_claims
  alter column learner_profile_id drop not null,
  add column class_offer_id uuid,
  add constraint booking_occurrence_claims_class_offer_fkey
    foreign key (org_id, class_offer_id)
    references public.tutoring_class_offers (org_id, id) on delete restrict,
  drop constraint booking_occurrence_claims_one_source,
  add constraint booking_occurrence_claims_one_source
    check (num_nonnulls(hold_id, proposal_time_id, class_offer_id) = 1),
  -- Only an offer may leave the learner out.
  add constraint booking_occurrence_claims_learner_required
    check (learner_profile_id is not null or class_offer_id is not null);

create index booking_occurrence_claims_class_offer_idx
  on public.booking_occurrence_claims (class_offer_id) where class_offer_id is not null;

comment on column public.booking_occurrence_claims.class_offer_id is
  'ADR-032 §7: a tutor''s new class offer holding this time; hold_id and learner are null then.';

-- Where a booking came from, like tutor codes (§2).
alter table public.booking_holds
  add column class_offer_id uuid,
  add constraint booking_holds_class_offer_fkey
    foreign key (org_id, class_offer_id)
    references public.tutoring_class_offers (org_id, id) on delete restrict;
alter table public.tutoring_enrollments
  add column class_offer_id uuid,
  add constraint tutoring_enrollments_class_offer_fkey
    foreign key (org_id, class_offer_id)
    references public.tutoring_class_offers (org_id, id) on delete restrict;

comment on column public.booking_holds.class_offer_id is
  'ADR-032 §7: the tutor''s class offer this booking was made from.';
comment on column public.tutoring_enrollments.class_offer_id is
  'ADR-032 §7: the tutor''s class offer this class was booked from, copied from the hold.';

create index tutoring_enrollments_class_offer_idx
  on public.tutoring_enrollments (org_id, class_offer_id)
  where class_offer_id is not null;

-- Every path that confirms a hold inserts the enrollment; copy the offer here once.
create function public.copy_hold_class_offer()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.class_offer_id is null then
    select hold.class_offer_id into new.class_offer_id
      from public.booking_holds hold
     where hold.org_id = new.org_id and hold.id = new.hold_id;
  end if;
  return new;
end;
$$;

create trigger tutoring_enrollments_copy_class_offer
  before insert on public.tutoring_enrollments
  for each row execute function public.copy_hold_class_offer();

-- Statuses move forward only, and leaving a waiting status frees the offer's time.
create function public.guard_class_offer_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status is distinct from old.status and not (
    (old.status = 'awaiting_staff'
       and new.status in ('awaiting_family', 'declined', 'withdrawn', 'expired'))
    or (old.status = 'awaiting_family'
       and new.status in ('chosen', 'declined', 'withdrawn', 'expired'))
    or (old.status = 'chosen' and new.status in ('booked', 'declined', 'expired'))
  ) then
    raise exception 'class offer % cannot go from % to %', old.id, old.status, new.status
      using errcode = '23514';
  end if;
  if (new.id, new.org_id, new.family_id, new.tutor_profile_id, new.subject_id, new.grade_id,
      new.first_lesson_at, new.operation_key, new.created_at, new.proposed_by_account_id)
     is distinct from (old.id, old.org_id, old.family_id, old.tutor_profile_id, old.subject_id,
      old.grade_id, old.first_lesson_at, old.operation_key, old.created_at,
      old.proposed_by_account_id) then
    raise exception 'class offer % identity cannot change', old.id using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger tutoring_class_offers_guard_transition
  before update on public.tutoring_class_offers
  for each row execute function public.guard_class_offer_transition();

create function public.release_class_offer_claims()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status in ('awaiting_staff', 'awaiting_family')
     and new.status not in ('awaiting_staff', 'awaiting_family') then
    update public.booking_occurrence_claims
       set active = false
     where org_id = new.org_id and class_offer_id = new.id and active;
  end if;
  return new;
end;
$$;

create trigger tutoring_class_offers_release_claims
  after update of status on public.tutoring_class_offers
  for each row execute function public.release_class_offer_claims();

-- The tutor hears about their offer, in the activity feed.
create function public.enqueue_class_offer_tutor_notice(p_offer_id uuid, p_outcome text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  offer record;
  dedupe text;
begin
  select o.id, o.org_id, o.tutor_profile_id, o.first_lesson_at, o.recurrence_timezone,
         o.decline_reason, subject.subject as subject_name, learner.display_name as learner_name
    into offer
    from public.tutoring_class_offers o
    left join public.org_subject_catalog subject
      on subject.org_id = o.org_id and subject.id = o.subject_id
    left join public.profiles learner
      on learner.org_id = o.org_id and learner.id = o.learner_profile_id
   where o.id = p_offer_id;
  if offer.id is null then
    return;
  end if;
  dedupe := 'billing_notice:class_offer:' || offer.id || ':' || p_outcome;
  if exists (select 1 from public.event_outbox
              where org_id = offer.org_id and dedupe_key = dedupe) then
    return;
  end if;
  perform public.enqueue_event_outbox(
    offer.org_id,
    'billing_notice',
    dedupe,
    jsonb_build_object(
      'version', 1,
      'verb', 'billing.class_offer.' || p_outcome,
      'familyId', '',
      'familyName', null,
      'recipientProfileIds', jsonb_build_array(offer.tutor_profile_id),
      'amountMinor', null,
      'currency', null,
      'classOfferId', offer.id,
      'classOfferFor', 'tutor',
      'subjectName', offer.subject_name,
      'learnerName', offer.learner_name,
      'declineReason', offer.decline_reason,
      'lessonAt', to_char(offer.first_lesson_at at time zone offer.recurrence_timezone,
                          'Dy HH24:MI')
    ),
    'tutoring_class_offers',
    offer.id,
    'billing_notice'
  );
end;
$$;

-- A chosen offer follows its booking hold: paid and booked, given up, or lapsed.
create function public.follow_class_offer_hold()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  outcome text;
begin
  if new.class_offer_id is null or new.status = old.status then
    return new;
  end if;
  outcome := case new.status
    when 'confirmed' then 'booked'
    when 'released' then 'declined'
    when 'expired' then 'expired'
  end;
  if outcome is null then
    return new;
  end if;
  update public.tutoring_class_offers
     set status = outcome, resolved_at = now()
   where org_id = new.org_id and id = new.class_offer_id and status = 'chosen'
     and hold_id = new.id;
  if found then
    perform public.enqueue_class_offer_tutor_notice(new.class_offer_id, outcome);
  end if;
  return new;
end;
$$;

create trigger booking_holds_follow_class_offer
  after update of status on public.booking_holds
  for each row execute function public.follow_class_offer_hold();

-- Waiting offers past their time expire every minute. The tutor is told; the time is
-- freed by the trigger above. A chosen offer expires with its booking hold instead.
create function public.expire_class_offers(p_org_id uuid default null)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  expired record;
  total integer := 0;
begin
  for expired in
    update public.tutoring_class_offers offer
       set status = 'expired', resolved_at = now()
     where offer.status in ('awaiting_staff', 'awaiting_family')
       and offer.expires_at <= now()
       and (p_org_id is null or offer.org_id = p_org_id)
    returning offer.id
  loop
    total := total + 1;
    perform public.enqueue_class_offer_tutor_notice(expired.id, 'expired');
  end loop;
  return total;
end;
$$;

alter table public.tutoring_class_offers enable row level security;
-- No policies: only the API reads and writes offers.
revoke all on public.tutoring_class_offers from public, anon, authenticated, service_role;
grant select, insert,
  update (status, reviewed_by_account_id, reviewed_at, decided_by_account_id, decided_at,
          decline_reason, learner_profile_id, hold_id, resolved_at)
  on public.tutoring_class_offers to service_role;
revoke all on function public.copy_hold_class_offer() from public, anon, authenticated;
revoke all on function public.guard_class_offer_transition() from public, anon, authenticated;
revoke all on function public.release_class_offer_claims() from public, anon, authenticated;
revoke all on function public.follow_class_offer_hold() from public, anon, authenticated;
revoke all on function public.enqueue_class_offer_tutor_notice(uuid, text)
  from public, anon, authenticated;
revoke all on function public.expire_class_offers(uuid) from public, anon, authenticated;
grant execute on function public.expire_class_offers(uuid) to service_role;
grant execute on function public.enqueue_class_offer_tutor_notice(uuid, text) to service_role;

select cron.schedule('expire-class-offers', '* * * * *',
  $$select public.expire_class_offers()$$);

-- The option is stored with the other tutor options.
alter table public.tutor_option_rules
  drop constraint tutor_option_rules_option_check,
  add constraint tutor_option_rules_option_check
    check (option in ('move_lessons', 'cancel_lessons', 'invite_families', 'extra_lessons',
                      'offer_classes'));

comment on table public.tutoring_class_offers is
  'ADR-032 §7: a weekly class a tutor offers a family they teach; the family chooses or adds the child and books it.';

-- Offers lead to bookings and money: a reason, financial retention, shown to the family.
insert into public.audit_actions (action, category, reason_required, visible_to_subjects, record_history, retention)
select 'billing.' || name, 'billing', true, true, true, 'financial'
from (values
  ('class_offer_created'), ('class_offer_approved'), ('class_offer_declined'),
  ('class_offer_withdrawn'), ('class_offer_chosen')
) as actions(name);

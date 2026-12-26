-- TASK-033 / CON-009: trial lessons. An offering can allow one trial lesson per
-- learner and subject, free or at a set price in the organization's billing
-- currency. A trial is a booking hold and enrollment of kind 'trial' that
-- covers a single lesson; it uses the same conflict claims, completion, lesson
-- charge, ledger and audit contracts as a weekly booking.

alter table public.tutoring_class_offerings
  add column trial_enabled boolean not null default false,
  -- Null: the trial is free. Otherwise the trial lesson's family price.
  add column trial_price_minor bigint check (trial_price_minor is null or trial_price_minor >= 0);

alter table public.tutoring_class_offerings
  add constraint tutoring_class_offerings_trial_price_needs_trial
    check (trial_enabled or trial_price_minor is null);

-- At most one active trial per learner and subject.
create unique index tutoring_enrollments_one_trial_idx
  on public.tutoring_enrollments (org_id, learner_profile_id, subject_id)
  where kind = 'trial' and status <> 'withdrawn';

-- "Life happens" late-cancel allowance with tutor protection (#370, ADR-019).
--
-- An offering can forgive a few late family cancellations per class and billing
-- month. The family is not charged and may rebook the lesson until make_up_by.
-- The tutor earns a share of the lesson's pay for the time kept free, from the
-- academy's margin. If the make-up is taught, the tutor earns the rest, so one
-- lesson is never paid twice. An unused make-up lapses with no charge.
--
-- The allowance defaults to 0, so nothing changes until an organization opts in.

alter table public.tutoring_class_offerings
  add column late_cancel_allowance_per_month integer not null default 0
    check (late_cancel_allowance_per_month between 0 and 10),
  add column late_cancel_make_up_days integer not null default 14
    check (late_cancel_make_up_days between 1 and 60),
  add column late_cancel_tutor_share_bps integer not null default 5000
    check (late_cancel_tutor_share_bps between 0 and 10000);

comment on column public.tutoring_class_offerings.late_cancel_allowance_per_month is
  'Late family cancellations per class and billing month that are not charged; 0 turns the allowance off.';
comment on column public.tutoring_class_offerings.late_cancel_make_up_days is
  'Days after a forgiven lesson''s date the family may rebook it.';
comment on column public.tutoring_class_offerings.late_cancel_tutor_share_bps is
  'Share of the lesson''s tutor pay earned when a late cancellation is forgiven (5000 = 50%).';

alter table public.tutoring_lesson_changes
  -- First day of the cancelled lesson's billing month, and which of the month's
  -- forgiven cancellations this is (1, 2, ...).
  add column allowance_month date,
  add column allowance_number integer check (allowance_number > 0),
  -- Last billing date a make-up can be taught; null when the lesson already had one.
  add column make_up_by date,
  add column tutor_share_profile_id uuid,
  add column tutor_share_minor bigint check (tutor_share_minor >= 0),
  add column tutor_share_currency text check (tutor_share_currency ~ '^[A-Z]{3}$'),
  -- The billing date of the cancellation, when the tutor earns the share.
  add column tutor_share_on date,
  add constraint tutoring_lesson_changes_allowance check (
    (allowance_month is null and allowance_number is null and make_up_by is null
      and tutor_share_profile_id is null and tutor_share_minor is null
      and tutor_share_currency is null and tutor_share_on is null)
    or (kind = 'cancellation' and cancellation = 'family_late'
      and allowance_month = date_trunc('month', allowance_month)::date
      and allowance_number is not null and tutor_share_profile_id is not null
      and tutor_share_minor is not null and tutor_share_currency is not null
      and tutor_share_on is not null)
  ),
  add constraint tutoring_lesson_changes_tutor_share_profile_fkey
    foreign key (org_id, tutor_share_profile_id)
    references public.profiles (org_id, id) on delete restrict;

-- Two concurrent cancellations can never both take the month's last one.
create unique index tutoring_lesson_changes_allowance_idx
  on public.tutoring_lesson_changes (org_id, enrollment_id, allowance_month, allowance_number)
  where allowance_month is not null;

create index tutoring_lesson_changes_tutor_share_idx
  on public.tutoring_lesson_changes (org_id, tutor_share_on, tutor_share_profile_id)
  where tutor_share_minor > 0;

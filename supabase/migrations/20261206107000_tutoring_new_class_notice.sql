-- TASK-040: tutors get advance notice of new classes. Notice is counted in
-- calendar days in the tutor's schedule timezone: with 7 days, a booking made on
-- Monday can start no earlier than the following Monday, tutor-local. The
-- organization sets a default (7 days) and an offering may override it.
--
-- This replaces the offering's hour-based `min_notice_hours`, which counted from
-- the moment of booking and was not checked again at confirmation. The column is
-- kept for history but no longer read.

alter table public.org_billing_settings
  add column new_class_notice_days integer not null default 7
    check (new_class_notice_days between 0 and 60);

alter table public.tutoring_class_offerings
  add column new_class_notice_days integer
    check (new_class_notice_days between 0 and 60);

comment on column public.org_billing_settings.new_class_notice_days is
  'Minimum calendar days, in the tutor''s timezone, between booking and a new class''s first lesson.';
comment on column public.tutoring_class_offerings.new_class_notice_days is
  'Overrides the organization''s new-class notice for this offering; null uses the organization setting.';
comment on column public.tutoring_class_offerings.min_notice_hours is
  'Superseded by new_class_notice_days (20261206107000); no longer read.';

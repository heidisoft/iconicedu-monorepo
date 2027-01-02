-- ADR-043 §1 and §5: prices by grade, and the family's price agreed at booking.

-- 1. A price for one grade. Empty means every grade, as rows saved before this do. A
-- range such as Grades 6 to 8 is one row per grade, so ranges can't overlap.
alter table public.tutoring_pricing_settings
  add column grade_id text,
  add constraint tutoring_pricing_settings_grade check (
    grade_id is null or (btrim(grade_id) <> '' and kind in (
      'subject_rate', 'subject_margin', 'subject_family_price',
      'tutor_rate', 'tutor_subject_margin', 'tutor_subject_family_price'))
  );
comment on column public.tutoring_pricing_settings.grade_id is
  'ADR-043: the grade a subject or tutor price is for; null for every grade.';

-- Staff save a whole table of prices and may correct it the same day: the row saved last
-- wins, as class prices already do (ADR-042). Rows stay append-only.
drop index public.tutoring_pricing_settings_effective_key;
create unique index tutoring_pricing_settings_effective_key
  on public.tutoring_pricing_settings
     (org_id, currency, kind, subject_id, tutor_profile_id, classroom_id, billing_family_id, effective_from)
  nulls not distinct
  where declined_at is null
    and kind not in ('organization_rate', 'classroom_rate', 'classroom_family_price',
                     'subject_rate', 'subject_margin', 'subject_family_price',
                     'tutor_rate', 'tutor_subject_margin', 'tutor_subject_family_price');

-- A tutor has one request waiting for each subject, grade and start date.
create unique index tutoring_pricing_settings_pending_tutor_rate_key
  on public.tutoring_pricing_settings
     (org_id, currency, tutor_profile_id, subject_id, grade_id, effective_from)
  nulls not distinct
  where kind = 'tutor_rate' and approved_at is null and declined_at is null;

-- 2. The grade a booking is priced for, and what the family agreed to pay per hour, in
-- the booking's currency before discounts and tax. Null for bookings made before this,
-- and for a group class priced by a margin, whose price depends on who is in it.
alter table public.booking_holds
  add column grade_id text,
  add column agreed_hourly_minor integer check (agreed_hourly_minor > 0);
alter table public.tutoring_enrollments
  add column grade_id text,
  add column agreed_hourly_minor integer check (agreed_hourly_minor > 0);

update public.tutoring_enrollments enrollment
   set grade_id = grade.grade_id
  from public.child_profile_grade_level grade
 where grade.org_id = enrollment.org_id and grade.profile_id = enrollment.learner_profile_id
   and grade.deleted_at is null;

create function public.copy_hold_price_terms()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  select coalesce(new.grade_id, hold.grade_id),
         coalesce(new.agreed_hourly_minor, hold.agreed_hourly_minor)
    into new.grade_id, new.agreed_hourly_minor
    from public.booking_holds hold
   where hold.org_id = new.org_id and hold.id = new.hold_id;
  return new;
end;
$$;

create trigger tutoring_enrollments_copy_price_terms
  before insert on public.tutoring_enrollments
  for each row execute function public.copy_hold_price_terms();

-- 3. A student moving to another grade is a dated change. Changes that apply a new rate
-- record the price agreed from that date.
alter table public.tutoring_enrollment_changes
  add column grade_id text,
  add column agreed_hourly_minor integer check (agreed_hourly_minor > 0),
  drop constraint tutoring_enrollment_changes_kind_check,
  add constraint tutoring_enrollment_changes_kind_check check (kind in (
    'tutor', 'time', 'subject', 'pause', 'resume', 'withdrawal', 'billing_family',
    'billing_currency', 'grade'
  )),
  add constraint tutoring_enrollment_changes_grade_kind_check
    check ((kind = 'grade') = (grade_id is not null));

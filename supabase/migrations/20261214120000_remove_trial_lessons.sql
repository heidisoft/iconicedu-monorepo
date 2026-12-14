-- ADR-017: trial lessons are gone, and every booking is a weekly class, so the
-- trial terms and the kind column that told the two apart go too.
--
-- A trial has no weekly time, so it cannot become a weekly class. Stop rather
-- than guess if one exists: withdraw or remove it first.
do $$
begin
  if exists (select 1 from public.tutoring_enrollments where kind = 'trial')
     or exists (select 1 from public.booking_holds where kind = 'trial') then
    raise exception 'Trial holds or enrollments exist. Remove them before dropping trial lessons.';
  end if;
end
$$;

drop index public.tutoring_enrollments_one_trial_idx;

-- Dropping a column also drops the check constraints that use it.
alter table public.tutoring_enrollments drop column kind;
alter table public.booking_holds drop column kind;
alter table public.booking_holds alter column weekday set not null;

alter table public.tutoring_class_offerings
  drop column trial_enabled,
  drop column trial_price_minor;
alter table public.tutor_booking_terms
  drop column trial_enabled,
  drop column trial_price_minor;

comment on table public.tutor_booking_terms is
  'Effective-dated payment and introductory-offer terms for one tutor teaching one subject.';

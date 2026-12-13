-- ADR-017: introductory offers replace trial lessons.
--
-- 1. Offers are no longer limited to prepaid lesson credit: a pay-after
--    enrollment's free lessons are charged at zero and never billed.
-- 2. A second offer type, first_week_free, makes the lessons in the
--    enrollment's first 7 days free (at most 2; the API enforces the cap).
-- 3. A learner redeems at most one offer per subject, of any type.

alter table public.tutoring_class_offerings
  drop constraint if exists tutoring_class_offerings_intro_offer_requires_credit,
  drop constraint if exists tutoring_class_offerings_introductory_offer_check,
  add constraint tutoring_class_offerings_introductory_offer_check
    check (introductory_offer in ('none', 'first_recurring_lesson_free', 'first_week_free'));

alter table public.tutor_booking_terms
  drop constraint if exists tutor_booking_terms_intro_offer_requires_credit,
  drop constraint if exists tutor_booking_terms_introductory_offer_check,
  add constraint tutor_booking_terms_introductory_offer_check
    check (introductory_offer in ('none', 'first_recurring_lesson_free', 'first_week_free'));

alter table public.tutoring_introductory_offer_redemptions
  drop constraint if exists tutoring_introductory_offer_redemptions_offer_type_check,
  add constraint tutoring_introductory_offer_redemptions_offer_type_check
    check (offer_type in ('first_recurring_lesson_free', 'first_week_free'));

-- The per-type unique constraint's generated name is truncated by Postgres, so
-- find it by its columns.
do $$
declare
  constraint_name text;
begin
  select con.conname into constraint_name
    from pg_constraint con
   where con.conrelid = 'public.tutoring_introductory_offer_redemptions'::regclass
     and con.contype = 'u'
     and (
       select array_agg(att.attname::text order by att.attname)
         from unnest(con.conkey) as key(attnum)
         join pg_attribute att
           on att.attrelid = con.conrelid and att.attnum = key.attnum
     ) = array['learner_profile_id', 'offer_type', 'org_id', 'subject_id'];
  if constraint_name is not null then
    execute format(
      'alter table public.tutoring_introductory_offer_redemptions drop constraint %I',
      constraint_name
    );
  end if;
end
$$;

alter table public.tutoring_introductory_offer_redemptions
  add constraint tutoring_intro_offer_redemptions_learner_subject_key
    unique (org_id, learner_profile_id, subject_id);

comment on table public.tutoring_introductory_offer_redemptions is
  'Append-only claims for academy-funded introductory offers: one per learner and subject, of any type.';

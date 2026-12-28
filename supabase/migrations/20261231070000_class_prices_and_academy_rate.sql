-- ADR-042 §2–§4: prices for a class and for one student in it, and an academy default
-- tutor rate per currency.
--
-- `organization_rate` is what a tutor is paid when neither they, their class nor the
-- subject has a rate in that currency. It is never converted into another currency.
--
-- `learner_profile_id` on a `classroom_rate` or `classroom_family_price` makes it that
-- student's in a group class; without it the row is for the whole class.

alter table public.tutoring_pricing_settings
  add column learner_profile_id uuid,
  add constraint tutoring_pricing_settings_learner_fkey
    foreign key (org_id, learner_profile_id) references public.profiles(org_id, id)
    on delete restrict,
  add constraint tutoring_pricing_settings_learner check (
    learner_profile_id is null or kind in ('classroom_rate', 'classroom_family_price')
  );

comment on column public.tutoring_pricing_settings.learner_profile_id is
  'ADR-042: the student a class rate or class family price is for; null for the whole class.';

alter table public.tutoring_pricing_settings
  drop constraint tutoring_pricing_settings_scope,
  add constraint tutoring_pricing_settings_scope check (
    (kind in ('subject_rate', 'subject_margin', 'subject_discount', 'subject_family_price')
      and subject_id is not null and tutor_profile_id is null and classroom_id is null and billing_family_id is null)
    or (kind in ('tutor_rate', 'tutor_subject_family_price', 'tutor_subject_margin')
      and subject_id is not null and tutor_profile_id is not null and classroom_id is null and billing_family_id is null)
    or (kind in ('tutor_family_price', 'tutor_margin')
      and subject_id is null and tutor_profile_id is not null and classroom_id is null and billing_family_id is null)
    or (kind = 'tutor_classroom_rate'
      and subject_id is null and tutor_profile_id is not null and classroom_id is not null and billing_family_id is null)
    or (kind in ('classroom_rate', 'classroom_margin', 'classroom_discount', 'classroom_family_price')
      and subject_id is null and tutor_profile_id is null and classroom_id is not null and billing_family_id is null)
    or (kind in ('organization_rate', 'organization_margin', 'organization_discount', 'tax_rate', 'organization_family_price')
      and subject_id is null and tutor_profile_id is null and classroom_id is null and billing_family_id is null)
    or (kind = 'family_discount'
      and subject_id is null and tutor_profile_id is null and classroom_id is null and billing_family_id is not null)
  );

alter table public.tutoring_pricing_settings
  drop constraint tutoring_pricing_settings_margin_unit,
  add constraint tutoring_pricing_settings_margin_unit check (
    (kind in ('organization_margin', 'subject_margin', 'classroom_margin',
              'tutor_margin', 'tutor_subject_margin',
              'organization_discount', 'subject_discount', 'classroom_discount', 'family_discount')
      and margin_unit is not null and margin_unit in ('fixed', 'percentage'))
    or (kind in ('organization_rate', 'subject_rate', 'tutor_rate', 'tutor_classroom_rate', 'classroom_rate', 'tax_rate',
                 'organization_family_price', 'subject_family_price', 'tutor_family_price',
                 'tutor_subject_family_price', 'classroom_family_price')
      and margin_unit is null)
  );

-- Staff can correct a class price or the academy rate on the day they set it: the row
-- saved last wins (rows stay append-only). Every other kind keeps one row per date.
drop index public.tutoring_pricing_settings_effective_key;
create unique index tutoring_pricing_settings_effective_key
  on public.tutoring_pricing_settings
     (org_id, currency, kind, subject_id, tutor_profile_id, classroom_id, billing_family_id, effective_from)
  nulls not distinct
  where declined_at is null
    and kind not in ('organization_rate', 'classroom_rate', 'classroom_family_price');

create index tutoring_pricing_settings_classroom_idx
  on public.tutoring_pricing_settings (org_id, classroom_id, effective_from desc, created_at desc)
  where classroom_id is not null;

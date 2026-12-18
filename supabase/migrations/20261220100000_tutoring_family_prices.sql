-- ADR-026 step 1: a family price set separately from tutor pay.
--
-- A `*_family_price` row is an hourly price for families, in the billing
-- currency. Where one applies, a lesson's margin is the family price for its
-- minutes minus the tutor's pay, instead of a margin setting. It can be set for
-- the academy, a subject, a tutor, a tutor in one subject, or a classroom; the
-- most specific setting of either kind wins (a family price beats a margin at
-- the same level). An amount of 0 ends the family price from its date.
--
-- A family price below the tutor's pay is allowed (staff are warned), so a
-- lesson charge's margin may now be negative. The family price itself still
-- cannot go below zero, and price = pay + margin - discount still holds.

alter table public.tutoring_pricing_settings
  drop constraint tutoring_pricing_settings_scope,
  add constraint tutoring_pricing_settings_scope check (
    (kind in ('subject_rate', 'subject_margin', 'subject_discount', 'subject_family_price')
      and subject_id is not null and tutor_profile_id is null and classroom_id is null and billing_family_id is null)
    or (kind in ('tutor_rate', 'tutor_subject_family_price')
      and subject_id is not null and tutor_profile_id is not null and classroom_id is null and billing_family_id is null)
    or (kind = 'tutor_family_price'
      and subject_id is null and tutor_profile_id is not null and classroom_id is null and billing_family_id is null)
    or (kind = 'tutor_classroom_rate'
      and subject_id is null and tutor_profile_id is not null and classroom_id is not null and billing_family_id is null)
    or (kind in ('classroom_rate', 'classroom_margin', 'classroom_discount', 'classroom_family_price')
      and subject_id is null and tutor_profile_id is null and classroom_id is not null and billing_family_id is null)
    or (kind in ('organization_margin', 'organization_discount', 'tax_rate', 'organization_family_price')
      and subject_id is null and tutor_profile_id is null and classroom_id is null and billing_family_id is null)
    or (kind = 'family_discount'
      and subject_id is null and tutor_profile_id is null and classroom_id is null and billing_family_id is not null)
  );

alter table public.tutoring_pricing_settings
  drop constraint tutoring_pricing_settings_margin_unit,
  add constraint tutoring_pricing_settings_margin_unit check (
    (kind in ('organization_margin', 'subject_margin', 'classroom_margin',
              'organization_discount', 'subject_discount', 'classroom_discount', 'family_discount')
      and margin_unit is not null and margin_unit in ('fixed', 'percentage'))
    or (kind in ('subject_rate', 'tutor_rate', 'tutor_classroom_rate', 'classroom_rate', 'tax_rate',
                 'organization_family_price', 'subject_family_price', 'tutor_family_price',
                 'tutor_subject_family_price', 'classroom_family_price')
      and margin_unit is null)
  );

alter table public.lesson_charges
  drop constraint lesson_charges_margin_minor_check;

comment on column public.lesson_charges.margin_minor is
  'The academy''s margin before discounts. Negative when a family price (ADR-026) is below the tutor''s pay.';

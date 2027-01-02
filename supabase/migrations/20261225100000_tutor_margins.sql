-- ADR-027: a margin for one tutor, or a tutor in one subject.
--
-- `tutor_margin` and `tutor_subject_margin` are margins like the academy,
-- subject and classroom margins: in the billing currency, with a unit of
-- `fixed` (minor units added to each lesson) or `percentage` (basis points of
-- the tutor's pay). They sit at the same levels as `tutor_family_price` and
-- `tutor_subject_family_price`; within a level the newer setting wins, and a
-- newer family price of 0 ends the level. Like other margins, a percentage may
-- exceed 100%.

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
    or (kind in ('organization_margin', 'organization_discount', 'tax_rate', 'organization_family_price')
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
    or (kind in ('subject_rate', 'tutor_rate', 'tutor_classroom_rate', 'classroom_rate', 'tax_rate',
                 'organization_family_price', 'subject_family_price', 'tutor_family_price',
                 'tutor_subject_family_price', 'classroom_family_price')
      and margin_unit is null)
  );

alter table public.tutoring_pricing_settings
  drop constraint tutoring_pricing_settings_percentage_bounds,
  add constraint tutoring_pricing_settings_percentage_bounds check (
    margin_unit is distinct from 'percentage'
    or kind in ('organization_margin', 'subject_margin', 'classroom_margin',
                'tutor_margin', 'tutor_subject_margin')
    or amount <= 10000
  );

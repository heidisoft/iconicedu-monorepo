-- A tutor's own rate for one classroom, overriding their subject rate there.
--
-- `tutor_classroom_rate` names both the tutor and the classroom: it applies
-- only while that tutor teaches the classroom, so a change of tutor falls back
-- to the new tutor's rates. Like `tutor_rate` it carries `approved_at`, and it
-- counts only once approved (immediately when the academy does not require
-- staff approval). Staff `classroom_rate` agreements stay as they are; for a
-- lesson date the newer of the two classroom-level rates wins.

alter table public.tutoring_pricing_settings
  drop constraint tutoring_pricing_settings_scope,
  add constraint tutoring_pricing_settings_scope check (
    (kind in ('subject_rate', 'subject_margin', 'subject_discount') and subject_id is not null and tutor_profile_id is null and classroom_id is null and billing_family_id is null)
    or (kind = 'tutor_rate' and subject_id is not null and tutor_profile_id is not null and classroom_id is null and billing_family_id is null)
    or (kind = 'tutor_classroom_rate' and subject_id is null and tutor_profile_id is not null and classroom_id is not null and billing_family_id is null)
    or (kind in ('classroom_rate', 'classroom_margin', 'classroom_discount') and subject_id is null and tutor_profile_id is null and classroom_id is not null and billing_family_id is null)
    or (kind in ('organization_margin', 'organization_discount', 'tax_rate') and subject_id is null and tutor_profile_id is null and classroom_id is null and billing_family_id is null)
    or (kind = 'family_discount' and subject_id is null and tutor_profile_id is null and classroom_id is null and billing_family_id is not null)
  );

alter table public.tutoring_pricing_settings
  drop constraint tutoring_pricing_settings_margin_unit,
  add constraint tutoring_pricing_settings_margin_unit check (
    (kind in ('organization_margin', 'subject_margin', 'classroom_margin',
              'organization_discount', 'subject_discount', 'classroom_discount', 'family_discount')
      and margin_unit is not null and margin_unit in ('fixed', 'percentage'))
    or (kind in ('subject_rate', 'tutor_rate', 'tutor_classroom_rate', 'classroom_rate', 'tax_rate') and margin_unit is null)
  );

alter table public.tutoring_pricing_settings
  drop constraint tutoring_pricing_settings_approval,
  add constraint tutoring_pricing_settings_approval check (
    approved_at is null
    or (kind in ('tutor_rate', 'tutor_classroom_rate') and approved_at >= created_at)
  );

comment on constraint tutoring_pricing_settings_approval on public.tutoring_pricing_settings is
  'Only tutor-submitted rates (subject or classroom) carry an approval time, never earlier than their creation.';

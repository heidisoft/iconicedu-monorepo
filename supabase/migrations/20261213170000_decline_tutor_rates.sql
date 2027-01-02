-- Staff can decline a rate a tutor asked for, with a reason the tutor sees.
--
-- A declined row never prices a lesson: the resolver reads approved rows only.
-- It also stops holding its start date, so the tutor can ask again for that day.

alter table public.tutoring_pricing_settings
  add column declined_at timestamptz,
  add column decline_reason text,
  add constraint tutoring_pricing_settings_decline check (
    (declined_at is null and decline_reason is null)
    or (kind in ('tutor_rate', 'tutor_classroom_rate') and approved_at is null
      and declined_at is not null and declined_at >= created_at
      and decline_reason is not null and btrim(decline_reason) <> '')
  );

alter table public.tutoring_pricing_settings
  drop constraint tutoring_pricing_settings_effective_key;

create unique index tutoring_pricing_settings_effective_key
  on public.tutoring_pricing_settings
    (org_id, currency, kind, subject_id, tutor_profile_id, classroom_id, billing_family_id, effective_from)
  nulls not distinct
  where declined_at is null;

grant update (declined_at, decline_reason) on public.tutoring_pricing_settings to service_role;

comment on column public.tutoring_pricing_settings.decline_reason is
  'Why staff declined a tutor''s rate; shown to the tutor.';

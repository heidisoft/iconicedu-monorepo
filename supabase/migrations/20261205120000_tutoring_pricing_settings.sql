alter table public.org_subject_catalog
  add constraint org_subject_catalog_org_id_id_key unique (org_id, id);
alter table public.educator_profiles
  add constraint educator_profiles_org_id_profile_id_key unique (org_id, profile_id);
alter table public.learning_spaces
  add constraint learning_spaces_org_id_id_key unique (org_id, id);

create table public.tutoring_pricing_settings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  subject_id uuid,
  tutor_profile_id uuid,
  classroom_id uuid,
  kind text not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  effective_from date not null,
  amount integer not null check (amount >= 0),
  margin_unit text,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (org_id, subject_id) references public.org_subject_catalog(org_id, id),
  foreign key (org_id, tutor_profile_id) references public.educator_profiles(org_id, profile_id),
  foreign key (org_id, classroom_id) references public.learning_spaces(org_id, id),
  constraint tutoring_pricing_settings_scope check (
    (kind in ('subject_rate', 'subject_margin') and subject_id is not null and tutor_profile_id is null and classroom_id is null)
    or (kind = 'tutor_rate' and subject_id is not null and tutor_profile_id is not null and classroom_id is null)
    or (kind in ('classroom_rate', 'classroom_margin') and subject_id is null and tutor_profile_id is null and classroom_id is not null)
    or (kind = 'organization_margin' and subject_id is null and tutor_profile_id is null and classroom_id is null)
  ),
  constraint tutoring_pricing_settings_margin_unit check (
    (kind in ('organization_margin', 'subject_margin', 'classroom_margin')
      and margin_unit is not null and margin_unit in ('fixed', 'percentage'))
    or (kind in ('subject_rate', 'tutor_rate', 'classroom_rate') and margin_unit is null)
  ),
  constraint tutoring_pricing_settings_approval check (
    approved_at is null or (kind = 'tutor_rate' and approved_at >= created_at)
  ),
  constraint tutoring_pricing_settings_effective_key unique nulls not distinct
    (org_id, currency, kind, subject_id, tutor_profile_id, classroom_id, effective_from)
);

alter table public.tutoring_pricing_settings enable row level security;
revoke all on public.tutoring_pricing_settings from public, anon, authenticated, service_role;
grant select, insert, update (approved_at) on public.tutoring_pricing_settings to service_role;

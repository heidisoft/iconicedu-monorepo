-- ADR-023: automatic offers that staff switch on per academy, subject, tutor or
-- classroom.
--
-- tutoring_automatic_offers holds dated rules for each offer type and scope.
-- The most specific scope with a rule in effect wins for a lesson: classroom,
-- then tutor in a subject, then tutor, then subject, then organization. A rule
-- with enabled = false switches the offer off for its scope.
--
-- tutoring_offer_combination_rules says how several offer types combine on
-- one lesson: only the largest (best_single, the default with no row), or
-- added up to a cap.
--
-- Both are append-only and service-role only, like the other billing settings:
-- apps/api reads and writes them and records each change in the billing audit log.

create table public.tutoring_automatic_offers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  offer_type text not null check (offer_type in ('family', 'weekly_plan')),
  scope text not null
    check (scope in ('organization', 'subject', 'tutor', 'tutor_subject', 'classroom')),
  subject_id uuid,
  tutor_profile_id uuid,
  classroom_id uuid,
  enabled boolean not null,
  -- Children (family) or weekly classes per child (weekly_plan) needed to qualify.
  min_count integer not null check (min_count between 2 and 10),
  basis_points integer not null check (basis_points between 1 and 10000),
  label text not null check (btrim(label) <> '' and char_length(label) <= 80),
  effective_from date not null,
  created_by_account_id uuid not null,
  created_at timestamptz not null default now(),
  check (
    case scope
      when 'organization' then subject_id is null and tutor_profile_id is null and classroom_id is null
      when 'subject' then subject_id is not null and tutor_profile_id is null and classroom_id is null
      when 'tutor' then subject_id is null and tutor_profile_id is not null and classroom_id is null
      when 'tutor_subject' then subject_id is not null and tutor_profile_id is not null and classroom_id is null
      when 'classroom' then subject_id is null and tutor_profile_id is null and classroom_id is not null
    end
  )
);

create unique index tutoring_automatic_offers_scope_date_key
  on public.tutoring_automatic_offers (
    org_id,
    offer_type,
    scope,
    coalesce(subject_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(tutor_profile_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(classroom_id, '00000000-0000-0000-0000-000000000000'::uuid),
    effective_from
  );

create index tutoring_automatic_offers_org_idx
  on public.tutoring_automatic_offers (org_id, effective_from);

alter table public.tutoring_automatic_offers enable row level security;
revoke all on public.tutoring_automatic_offers
  from public, anon, authenticated, service_role;
grant select, insert on public.tutoring_automatic_offers to service_role;

comment on table public.tutoring_automatic_offers is
  'ADR-023: dated automatic offer rules by type and scope; append-only.';

create table public.tutoring_offer_combination_rules (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  mode text not null check (mode in ('best_single', 'add_up')),
  -- The most several offers can take off one lesson together, for add_up.
  cap_basis_points integer not null check (cap_basis_points between 1 and 10000),
  effective_from date not null,
  created_by_account_id uuid not null,
  created_at timestamptz not null default now(),
  unique (org_id, effective_from)
);

alter table public.tutoring_offer_combination_rules enable row level security;
revoke all on public.tutoring_offer_combination_rules
  from public, anon, authenticated, service_role;
grant select, insert on public.tutoring_offer_combination_rules to service_role;

comment on table public.tutoring_offer_combination_rules is
  'ADR-023: how several automatic offers combine on one lesson; append-only.';

-- Pay before joining (TASK-032, REQ-021).
--
-- The tenant default allowance is org_billing_settings.payment_allowance_weeks.
-- Staff with billing permission can override it for one classroom or one
-- family (the latest override wins, a classroom override over a family one),
-- and can let a learner join one lesson that is not covered. Both are
-- append-only history: a new override supersedes, nothing is edited.

create table public.payment_allowance_overrides (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  enrollment_id uuid,
  family_id uuid,
  allowance_weeks integer not null check (allowance_weeks between 0 and 8),
  reason text not null check (btrim(reason) <> '' and length(reason) <= 1000),
  actor_account_id uuid not null,
  created_at timestamptz not null default now(),
  foreign key (org_id, enrollment_id) references public.tutoring_enrollments (org_id, id) on delete restrict,
  foreign key (org_id, family_id) references public.families (org_id, id) on delete restrict,
  foreign key (org_id, actor_account_id) references public.accounts (org_id, id) on delete restrict,
  check ((enrollment_id is null) <> (family_id is null))
);

create index payment_allowance_overrides_enrollment_idx
  on public.payment_allowance_overrides (org_id, enrollment_id, created_at desc)
  where enrollment_id is not null;
create index payment_allowance_overrides_family_idx
  on public.payment_allowance_overrides (org_id, family_id, created_at desc)
  where family_id is not null;

create table public.lesson_join_overrides (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  enrollment_id uuid not null,
  occurrence_key timestamptz not null,
  reason text not null check (btrim(reason) <> '' and length(reason) <= 1000),
  actor_account_id uuid not null,
  created_at timestamptz not null default now(),
  foreign key (org_id, enrollment_id) references public.tutoring_enrollments (org_id, id) on delete restrict,
  foreign key (org_id, actor_account_id) references public.accounts (org_id, id) on delete restrict,
  -- One override per lesson; a repeat is the same override.
  unique (org_id, enrollment_id, occurrence_key)
);

create function public.guard_join_coverage_history()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = '23514';
end;
$$;

create trigger payment_allowance_overrides_append_only
  before update or delete on public.payment_allowance_overrides
  for each row execute function public.guard_join_coverage_history();
create trigger lesson_join_overrides_append_only
  before update or delete on public.lesson_join_overrides
  for each row execute function public.guard_join_coverage_history();

alter table public.payment_allowance_overrides enable row level security;
alter table public.lesson_join_overrides enable row level security;
revoke all on public.payment_allowance_overrides from public, anon, authenticated, service_role;
revoke all on public.lesson_join_overrides from public, anon, authenticated, service_role;
revoke all on function public.guard_join_coverage_history() from public, anon, authenticated;
grant select, insert on public.payment_allowance_overrides to service_role;
grant select, insert on public.lesson_join_overrides to service_role;

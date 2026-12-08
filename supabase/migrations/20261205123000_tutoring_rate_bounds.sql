create table public.tutoring_rate_bounds (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  effective_from date not null,
  minimum integer not null check (minimum >= 0),
  maximum integer not null check (maximum >= minimum),
  unique (org_id, currency, effective_from)
);

alter table public.tutoring_rate_bounds enable row level security;
revoke all on public.tutoring_rate_bounds from public, anon, authenticated, service_role;
grant select, insert on public.tutoring_rate_bounds to service_role;

-- Daily provider reconciliation (TASK-028).
--
-- Once a day per organization with a Stripe account, the worker compares the
-- previous UTC day's Stripe payments and refunds with what billing recorded
-- (family payments, booking checkouts, refund portions) by provider id and
-- amount. Each difference waits in the staff exception list until staff record
-- what they did. A completed run is unique per organization and day, so a
-- retried worker never duplicates differences; a failed run is kept as history
-- and the day is tried again.

create table public.billing_reconciliation_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  provider text not null check (provider in ('stripe')),
  provider_account_id text not null check (btrim(provider_account_id) <> ''),
  run_date date not null,
  status text not null check (status in ('clean', 'differences', 'failed')),
  provider_count integer not null default 0 check (provider_count >= 0),
  ledger_count integer not null default 0 check (ledger_count >= 0),
  difference_count integer not null default 0 check (difference_count >= 0),
  error text,
  created_at timestamptz not null default now(),
  check ((status = 'failed') = (error is not null)),
  unique (org_id, id)
);

create unique index billing_reconciliation_runs_completed_key
  on public.billing_reconciliation_runs (org_id, provider, run_date)
  where status <> 'failed';

create table public.billing_reconciliation_differences (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  run_id uuid not null,
  kind text not null check (kind in ('missing_in_ledger', 'missing_at_provider', 'amount_mismatch')),
  object_kind text not null check (object_kind in ('payment', 'refund')),
  provider_object_id text not null check (btrim(provider_object_id) <> ''),
  provider_amount_minor bigint,
  ledger_amount_minor bigint,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  occurred_at timestamptz not null,
  resolved_at timestamptz,
  resolved_by_account_id uuid,
  resolution_note text
    check (resolution_note is null or (btrim(resolution_note) <> '' and length(resolution_note) <= 1000)),
  created_at timestamptz not null default now(),
  foreign key (org_id, run_id) references public.billing_reconciliation_runs (org_id, id) on delete restrict,
  foreign key (org_id, resolved_by_account_id) references public.accounts (org_id, id) on delete restrict,
  check ((resolved_at is null) = (resolved_by_account_id is null)
     and (resolved_at is null) = (resolution_note is null)),
  unique (org_id, run_id, object_kind, provider_object_id)
);

create index billing_reconciliation_differences_open_idx
  on public.billing_reconciliation_differences (org_id, occurred_at desc)
  where resolved_at is null;

alter table public.billing_reconciliation_runs enable row level security;
alter table public.billing_reconciliation_differences enable row level security;
revoke all on public.billing_reconciliation_runs from public, anon, authenticated, service_role;
revoke all on public.billing_reconciliation_differences from public, anon, authenticated, service_role;
grant select, insert on public.billing_reconciliation_runs to service_role;
grant select, insert, update (resolved_at, resolved_by_account_id, resolution_note)
  on public.billing_reconciliation_differences to service_role;

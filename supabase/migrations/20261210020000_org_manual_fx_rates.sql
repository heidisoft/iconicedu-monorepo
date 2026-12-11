-- Manual exchange rates an organization sets for currency estimates, used when
-- the public rates feed is unavailable (or does not quote a currency).
--
-- Display only, like public.fx_rates: never stored on a charge, payment or payout.

create table public.org_fx_rates (
  org_id uuid not null references public.orgs(id) on delete cascade,
  -- The organization billing currency the rate is quoted against.
  base_currency text not null check (base_currency ~ '^[A-Z]{3}$'),
  quote_currency text not null check (quote_currency ~ '^[A-Z]{3}$'),
  -- Units of quote_currency per one unit of base_currency.
  rate numeric(20, 10) not null check (rate > 0),
  updated_by_account_id uuid not null,
  updated_at timestamptz not null default now(),
  primary key (org_id, base_currency, quote_currency),
  check (base_currency <> quote_currency),
  foreign key (org_id, updated_by_account_id)
    references public.accounts(org_id, id) on delete restrict
);

comment on table public.org_fx_rates is
  'Exchange rates billing staff set for display estimates when the rates feed is unavailable. Written by the API with the service role.';

-- Only the API (service role) reads and writes these; no client policies.
alter table public.org_fx_rates enable row level security;
revoke all on public.org_fx_rates from anon, authenticated;

-- Currency estimates (plan/discovery-multi-currency-1.md, option A).
--
-- Every price, charge, credit balance, refund and tutor payout stays in the
-- organization's billing currency. People may pick a preferred currency, used
-- only to show estimates such as "≈ AUD 68.40" beside real amounts.

-- A person's preferred display currency (ISO 4217). Null means "no estimates".
alter table public.profiles
  add column preferred_currency text
    check (preferred_currency is null or preferred_currency ~ '^[A-Z]{3}$');

comment on column public.profiles.preferred_currency is
  'Display-only currency for estimates beside amounts in the organization billing currency. Never used to price, charge or pay.';

-- Daily reference rates per base currency, cached by the API from a public feed.
-- Indicative only: never stored on a charge, payment or payout.
create table public.fx_rates (
  base_currency text primary key check (base_currency ~ '^[A-Z]{3}$'),
  -- {"AUD": 1.516208, "LKR": 332.857239, ...}: units of each currency per one base unit.
  rates jsonb not null check (jsonb_typeof(rates) = 'object'),
  source text not null check (btrim(source) <> ''),
  rates_as_of timestamptz not null,
  fetched_at timestamptz not null default now()
);

comment on table public.fx_rates is
  'Indicative daily exchange rates for display estimates only. Written by the API with the service role.';

-- Only the API (service role) reads and writes rates; no client policies.
alter table public.fx_rates enable row level security;
revoke all on public.fx_rates from anon, authenticated;

-- Stripe Checkout Adaptive Pricing: Stripe shows and charges the family's local
-- currency at checkout, the customer pays the conversion fee, and the
-- organization still receives its billing currency. Off by default.
alter table public.org_billing_settings
  add column adaptive_pricing boolean not null default false;

comment on column public.org_billing_settings.adaptive_pricing is
  'Offer Stripe Checkout Adaptive Pricing so families can pay in their local currency. Amounts recorded stay in the billing currency.';

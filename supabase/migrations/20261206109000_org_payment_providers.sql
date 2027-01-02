-- Payment providers each organization accepts money through (REQ-029, ADR-008).
--
-- Payments stay provider-neutral: the ledger and bills record which provider
-- took a payment and its reference, never provider-specific columns. This table
-- holds one row per organization and provider: connection, status and what the
-- provider can do. Stripe accounts are the organization's own connected
-- accounts (CON-005); the manual provider covers bank transfer, cash and phone
-- payments that billing staff record.

create table public.org_payment_providers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  provider text not null check (provider in ('stripe', 'manual')),
  -- pending: connecting or onboarding; active: can take payments;
  -- restricted: the provider has paused payments until details are fixed;
  -- disconnected: the organization revoked our access at the provider;
  -- disabled: billing staff turned the provider off here.
  status text not null check (status in ('pending', 'active', 'restricted', 'disconnected', 'disabled')),
  external_account_id text check (external_account_id is null or btrim(external_account_id) <> ''),
  connection_method text check (connection_method in ('created', 'oauth')),
  charges_enabled boolean not null default false,
  payouts_enabled boolean not null default false,
  details_submitted boolean not null default false,
  requirements_due text[] not null default '{}',
  disabled_reason text,
  -- What families see when paying by the manual provider (bank details, references).
  payment_instructions text check (
    payment_instructions is null
    or (btrim(payment_instructions) <> '' and length(payment_instructions) <= 2000)
  ),
  -- Single-use CSRF state for linking an existing Stripe account (SHA-256, never the raw value).
  oauth_state_hash text,
  oauth_state_expires_at timestamptz,
  status_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, provider),
  unique (org_id, id),
  check ((oauth_state_hash is null) = (oauth_state_expires_at is null)),
  check (provider = 'stripe' or (
    external_account_id is null and connection_method is null and oauth_state_hash is null
  )),
  check (provider = 'manual' or payment_instructions is null),
  check (status <> 'active' or provider <> 'stripe' or (external_account_id is not null and charges_enabled)),
  check (status <> 'active' or provider <> 'manual' or payment_instructions is not null)
);

-- One provider account serves one organization.
create unique index org_payment_providers_external_account_key
  on public.org_payment_providers (provider, external_account_id)
  where external_account_id is not null;

create trigger org_payment_providers_set_updated_at
  before update on public.org_payment_providers
  for each row execute function public.set_updated_at();

alter table public.org_payment_providers enable row level security;
revoke all on public.org_payment_providers from public, anon, authenticated, service_role;
grant select, insert, update on public.org_payment_providers to service_role;

-- Provider webhooks are delivered at least once and in any order. Each event is
-- recorded before it is handled so a redelivered event is skipped once processed.
create table public.payment_provider_events (
  provider text not null check (provider in ('stripe')),
  event_id text not null check (btrim(event_id) <> ''),
  event_type text not null check (btrim(event_type) <> ''),
  external_account_id text,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  primary key (provider, event_id)
);

alter table public.payment_provider_events enable row level security;
revoke all on public.payment_provider_events from public, anon, authenticated, service_role;
grant select, insert, update on public.payment_provider_events to service_role;

-- Audit rows for provider changes made by a provider webhook use actor_kind 'stripe',
-- which billing_audit_events already allows.

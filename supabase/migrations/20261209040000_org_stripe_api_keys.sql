-- Self-serve Stripe with the organization's own API key (ADR-011).
--
-- Besides Stripe Connect (a Standard account created or linked through the
-- platform), an organization can paste its own Stripe secret or restricted key in
-- Admin → Settings → Payments. The API then talks to the organization's account
-- with that key, so nothing about the organization lives in the platform's env.
--
-- * connection_method gains 'api_key'.
-- * The key and the webhook signing secret are stored in Supabase Vault (encrypted
--   at rest); this table keeps only their Vault ids, a masked hint and the mode.
-- * The platform cannot take an application fee on an account it does not
--   connect to, so an api_key provider's fee is always 0.

alter table public.org_payment_providers
  drop constraint org_payment_providers_connection_method_check;
alter table public.org_payment_providers
  add constraint org_payment_providers_connection_method_check
  check (connection_method in ('created', 'oauth', 'api_key'));

alter table public.org_payment_providers
  add column api_key_secret_id uuid,
  add column webhook_secret_id uuid,
  -- The webhook endpoint the API created on the organization's account, if any.
  add column webhook_endpoint_id text
    check (webhook_endpoint_id is null or webhook_endpoint_id ~ '^we_[A-Za-z0-9]+$'),
  -- e.g. 'rk_live_…a1b2': enough for staff to recognise the key, never enough to use it.
  add column api_key_hint text
    check (api_key_hint is null or (length(api_key_hint) <= 40 and api_key_hint !~ '[A-Za-z0-9]{12,}')),
  add column livemode boolean;

alter table public.org_payment_providers
  add constraint org_payment_providers_api_key_complete
  check (
    connection_method is distinct from 'api_key'
    or status = 'disconnected'
    or (api_key_secret_id is not null and webhook_secret_id is not null
        and api_key_hint is not null and livemode is not null)
  ),
  add constraint org_payment_providers_api_key_only
  check (
    connection_method = 'api_key'
    or (api_key_secret_id is null and webhook_secret_id is null and webhook_endpoint_id is null)
  ),
  add constraint org_payment_providers_api_key_no_fee
  check (connection_method is distinct from 'api_key' or application_fee_basis_points = 0);

comment on column public.org_payment_providers.api_key_secret_id is
  'Vault secret id of the organization''s own Stripe API key (connection_method = api_key).';
comment on column public.org_payment_providers.webhook_secret_id is
  'Vault secret id of the signing secret for /webhooks/stripe/accounts/:orgId.';

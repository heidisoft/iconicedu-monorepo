-- ADR-030: academies connect Stripe only with their own API key (ADR-011).
--
-- Stripe Connect (an account created through the platform, or an existing one
-- linked through Stripe's OAuth) is retired, along with the platform's own
-- Stripe credentials. Any Connect connection is closed: its row stays, as
-- disconnected, so past payments keep the account they were taken on. Staff
-- reconnect with the academy's own key. Unfinished OAuth links are dropped.

update public.org_payment_providers
   set status = 'disconnected'
 where provider = 'stripe'
   and connection_method in ('created', 'oauth')
   and status <> 'disconnected';

update public.org_payment_providers
   set oauth_state_hash = null,
       oauth_state_expires_at = null
 where oauth_state_hash is not null;

alter table public.org_payment_providers
  add constraint org_payment_providers_own_key_only
    check (connection_method is null or connection_method = 'api_key' or status = 'disconnected'),
  add constraint org_payment_providers_no_oauth_state
    check (oauth_state_hash is null and oauth_state_expires_at is null);

comment on column public.org_payment_providers.connection_method is
  'api_key for every live connection. created and oauth are retired Stripe Connect connections (ADR-030), only on disconnected rows.';
comment on column public.org_payment_providers.oauth_state_hash is
  'Unused since ADR-030 retired Stripe Connect OAuth; always null.';

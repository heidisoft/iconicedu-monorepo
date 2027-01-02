-- In-page payments on the academy's own Stripe account (ADR-030).
--
-- 1. An academy that connects with its own key (ADR-011) also gives its
--    publishable key, so the payment form can load on our own page. Connect
--    accounts use the platform's publishable key, so they never store one.
-- 2. The web address registered on the academy's Stripe account for Apple Pay
--    and other wallets, so it is registered again when the address changes.

alter table public.org_payment_providers
  add column stripe_publishable_key text
    check (
      stripe_publishable_key is null
      or stripe_publishable_key ~ '^pk_(live|test)_[A-Za-z0-9]{16,247}$'
    ),
  add column payment_method_domain text
    check (
      payment_method_domain is null
      or payment_method_domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
    ),
  add constraint org_payment_providers_publishable_key_own_key
    check (stripe_publishable_key is null or connection_method = 'api_key'),
  -- A test publishable key with a live secret key (or the reverse) loads a form
  -- that can never pay.
  add constraint org_payment_providers_publishable_key_mode
    check (
      stripe_publishable_key is null
      or livemode is null
      or livemode = (stripe_publishable_key like 'pk_live_%')
    );

comment on column public.org_payment_providers.stripe_publishable_key is
  'Own-key Stripe only: the academy''s publishable key (pk_), which the payment form loads with. Not secret.';
comment on column public.org_payment_providers.payment_method_domain is
  'The web app''s host last registered on this Stripe account for Apple Pay and other wallets.';

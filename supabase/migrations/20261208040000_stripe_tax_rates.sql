-- Stripe Tax sets the organization's tax rate (ADR-009).
--
-- A tax_rate row is either entered by staff (tax_source null, as before) or
-- published from a Stripe Tax calculation on the organization's connected
-- account (tax_source 'stripe'). Both feed the same per-lesson tax worked out by
-- the price resolver, so quotes, charges, bills and the ledger are unchanged.
-- stripe_tax_calculation_id names the calculation the rate came from, so the
-- published rate can be traced back to Stripe.

alter table public.tutoring_pricing_settings
  add column tax_source text,
  add column stripe_tax_calculation_id text,
  add constraint tutoring_pricing_settings_tax_source check (
    (tax_source is null and stripe_tax_calculation_id is null)
    or (
      kind = 'tax_rate'
      and tax_source = 'stripe'
      and stripe_tax_calculation_id is not null
      and char_length(btrim(stripe_tax_calculation_id)) between 1 and 255
    )
  );

comment on column public.tutoring_pricing_settings.tax_source is
  'For tax_rate rows: null when staff entered the rate, ''stripe'' when Stripe Tax calculated it.';
comment on column public.tutoring_pricing_settings.stripe_tax_calculation_id is
  'The Stripe Tax calculation a Stripe-sourced tax rate was read from.';

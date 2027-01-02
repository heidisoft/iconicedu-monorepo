-- ADR-035: regional prices. Staff can mark a family currency as regional when
-- its prices are set below the academy price at the exchange rate (for local
-- purchasing power). A guardian can choose a regional currency only with a
-- saved card issued in a country that uses it; staff can still move a family.
alter table public.family_currency_settings
  add column regional boolean not null default false;

comment on column public.family_currency_settings.regional is
  'ADR-035: regional prices. Guardians need a saved card from a country using this currency to choose it.';

-- The issuing country Stripe reports for a saved card (ISO 3166-1 alpha-2).
alter table public.family_payment_methods
  add column card_country text check (card_country is null or card_country ~ '^[A-Z]{2}$');

comment on column public.family_payment_methods.card_country is
  'ADR-035: the card''s issuing country from Stripe, checked when a guardian chooses a regional currency.';

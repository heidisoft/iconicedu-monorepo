-- Families get notice before the price of a class they already take goes up (#369, ADR-018).
--
-- rate_change_notice_days: an approved increase to an enrolled classroom's
-- family price starts no earlier than this many days after the family is told.
-- 0 (the default) keeps the behavior before this setting: a classroom rate
-- applies from its own date and no price notice is sent.

alter table public.org_billing_settings
  add column rate_change_notice_days integer not null default 0
    check (rate_change_notice_days between 0 and 90);

comment on column public.org_billing_settings.rate_change_notice_days is
  'Days of notice before a classroom rate change may raise an enrolled family''s price; 0 turns the notice off.';

-- Approving a pending tutor rate may move its start to the notice date. Every
-- other pricing column stays insert-only.
grant update (effective_from) on public.tutoring_pricing_settings to service_role;

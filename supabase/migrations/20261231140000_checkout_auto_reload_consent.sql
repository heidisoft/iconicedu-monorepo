-- A family can accept auto-reload while paying, together with saving the card and
-- autopay. Like autopay consent, it is kept on the pending card row and takes effect
-- only when Stripe reports the card as saved, so a payment that never happens turns
-- nothing on.
--
-- * family_payment_methods.pending_auto_reload: the amounts, words, guardian and time
--   of a consent waiting for its card. It moves to family_auto_reload_settings when
--   the card becomes active and is never kept on a card in any other state.
-- * family_auto_reload_settings.first_charge_after: auto-reload accepted at checkout
--   waits until then, so nobody is charged again right after paying.

alter table public.family_payment_methods
  add column pending_auto_reload jsonb,
  add constraint family_payment_methods_pending_auto_reload_check
  check (
    pending_auto_reload is null
    or (status = 'pending' and jsonb_typeof(pending_auto_reload) = 'object')
  );

alter table public.family_auto_reload_settings
  add column first_charge_after timestamptz;

comment on column public.family_payment_methods.pending_auto_reload is
  'Auto-reload accepted at checkout, waiting for this card to be saved.';
comment on column public.family_auto_reload_settings.first_charge_after is
  'No automatic reload before this time; null when it may charge at once.';

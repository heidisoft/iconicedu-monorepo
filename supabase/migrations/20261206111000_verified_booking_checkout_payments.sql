alter table public.booking_checkout_attempts
  add column stripe_payment_intent_id text,
  add column payment_verified_at timestamptz,
  add constraint booking_checkout_verified_payment_complete check (
    (stripe_payment_intent_id is null and payment_verified_at is null)
    or
    (stripe_session_id is not null and stripe_payment_intent_id is not null
      and payment_verified_at is not null)
  ),
  add unique (stripe_account_id, stripe_payment_intent_id);

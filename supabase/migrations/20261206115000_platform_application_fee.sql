-- Optional platform application fee on direct charges (TASK-026, CON-005).
--
-- Set per organization by platform operations, never by the organization's own
-- staff (there is no API that writes it). Checkout charges the fee on the
-- organization's connected account and records the amount on each payment.

alter table public.org_payment_providers
  add column application_fee_basis_points integer not null default 0
    check (application_fee_basis_points between 0 and 2000);

comment on column public.org_payment_providers.application_fee_basis_points is
  'Platform fee on each online payment, in basis points (100 = 1%). Set by platform operations.';

alter table public.booking_checkout_attempts
  add column application_fee_minor bigint not null default 0
    check (application_fee_minor >= 0 and application_fee_minor < amount_minor);

-- No platform fee on family payments (ADR-030).
--
-- Existing rates become 0 and the check allows nothing else. Fees already
-- recorded on past checkouts and payments stay, for history.

update public.org_payment_providers
   set application_fee_basis_points = 0
 where application_fee_basis_points <> 0;

alter table public.org_payment_providers
  drop constraint org_payment_providers_application_fee_basis_points_check,
  drop constraint org_payment_providers_api_key_no_fee,
  add constraint org_payment_providers_no_platform_fee
    check (application_fee_basis_points = 0);

comment on column public.org_payment_providers.application_fee_basis_points is
  'Always 0: the platform takes no fee on family payments (ADR-030). Kept for history.';

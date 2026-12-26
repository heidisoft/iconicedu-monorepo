-- ADR-035: a new family's billing currency defaults from its guardian's
-- country when the academy has enabled that currency. The API records the
-- default once, as a `country` row by the guardian's account, so it doesn't
-- move if staff change the currencies later. Guardians and staff still change
-- it as before.
alter table public.family_billing_currencies
  drop constraint family_billing_currencies_changed_by_kind_check,
  add constraint family_billing_currencies_changed_by_kind_check
    check (changed_by_kind in ('guardian', 'staff', 'country'));

comment on column public.family_billing_currencies.changed_by_kind is
  'guardian or staff chose it; country: defaulted from the guardian''s country (ADR-035).';

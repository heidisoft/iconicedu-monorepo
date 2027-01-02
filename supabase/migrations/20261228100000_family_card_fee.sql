-- ADR-035 phase 2: the card processing fee goes on the family's card payments, with tax.
--
-- Staff may pass the card processor's charge on to families: a rate and a fixed amount
-- per payment, in a currency, from a date. It applies only to card payments (booking
-- checkout, bill payments, credit top-ups, autopay and auto-reload), never to bank
-- transfers, manual payments or lessons paid from credit. The fee is worked out on the
-- payment total, tax included, as round(total x rate) + fixed, and the organization's
-- tax rate applies to it.
--
-- The fee is academy income that offsets the processor's charge. It is not family
-- credit and not margin: it stays out of the credit ledger, offers and tutor pay, and is
-- kept on the payment it was charged with. What Stripe charges is the payment's amount
-- plus the fee and its tax.
--
-- Effective-dated and append-only, like the other billing settings: a newer row replaces
-- an older one from its date, and switching the fee off is a row with enabled = false.

create table public.family_card_fee_settings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  enabled boolean not null,
  -- The processor's rate, which the fee may not exceed: at most 10%.
  rate_basis_points integer not null check (rate_basis_points between 0 and 1000),
  fixed_minor bigint not null check (fixed_minor between 0 and 100000),
  effective_from date not null,
  created_by_account_id uuid not null,
  created_at timestamptz not null default now(),
  check (not enabled or rate_basis_points > 0 or fixed_minor > 0),
  foreign key (org_id, created_by_account_id) references public.accounts (org_id, id)
);
create index family_card_fee_settings_effective
  on public.family_card_fee_settings (org_id, currency, effective_from desc, created_at desc);

-- The fee before tax, and its tax, charged with a payment on top of its amount.
alter table public.family_payments
  add column card_fee_minor bigint not null default 0 check (card_fee_minor >= 0),
  add column card_fee_tax_minor bigint not null default 0 check (card_fee_tax_minor >= 0),
  add constraint family_payments_card_fee_tax_needs_fee
    check (card_fee_minor > 0 or card_fee_tax_minor = 0);

alter table public.booking_checkout_attempts
  add column card_fee_minor bigint not null default 0 check (card_fee_minor >= 0),
  add column card_fee_tax_minor bigint not null default 0 check (card_fee_tax_minor >= 0),
  add constraint booking_checkout_attempts_card_fee_tax_needs_fee
    check (card_fee_minor > 0 or card_fee_tax_minor = 0);

-- A refund that returns a whole payment also returns its fee and tax, unless staff
-- choose to keep it. Partial refunds keep the fee.
alter table public.credit_refund_requests
  add column include_card_fee boolean not null default true;

alter table public.credit_refund_portions
  add column card_fee_refund_minor bigint not null default 0
    check (card_fee_refund_minor >= 0);

alter table public.family_card_fee_settings enable row level security;
revoke all on public.family_card_fee_settings from anon, authenticated;

-- Staff changes to the fee: a reason, financial retention, not shown to families.
insert into public.audit_actions (action, category, reason_required, visible_to_subjects, record_history, retention)
values ('billing.card_fee_published', 'billing', true, false, true, 'financial');

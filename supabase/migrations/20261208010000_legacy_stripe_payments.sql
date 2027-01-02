-- Legacy Stripe Payment Link payments (TASK-042).
--
-- Before monthly billing, families paid through Stripe Payment Links sent by
-- staff. Staff record each of those payments once, by hand or from a CSV
-- import, against the family's billing account. A reusable Payment Link can
-- take several payments, so a payment is identified by the Stripe account it
-- was paid to and its transaction id (payment intent, charge or checkout
-- session), never by the link.
--
-- What the payment did is split exactly: the part refunded, the part applied
-- to an issued bill, the part kept as unused (spendable) credit, and the part
-- that only records history (lessons before billing started). Only a verified
-- payment (read from the organization's Stripe account, or reviewed by staff
-- against source evidence) may become credit or pay a bill. Money that becomes
-- credit or pays a bill is posted through a family payment of origin
-- 'legacy_link', settled at once, so the family's payment history, the ledger
-- and bill balances read it like any other payment. Recording money already
-- received never creates a Stripe charge.

alter table public.family_payments drop constraint family_payments_origin_check;
alter table public.family_payments
  add constraint family_payments_origin_check
  check (origin in ('checkout', 'autopay', 'staff_record', 'legacy_link'));

create table public.legacy_stripe_payments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  family_id uuid not null,
  billing_account_id uuid not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  classroom_id uuid,
  -- The Stripe account the link belonged to (acct_...), which may not be the
  -- organization's current connected account.
  source_account_id text not null
    check (btrim(source_account_id) <> '' and length(source_account_id) <= 255),
  transaction_id text not null
    check (btrim(transaction_id) <> '' and length(transaction_id) <= 255),
  payment_link_reference text
    check (payment_link_reference is null or length(payment_link_reference) <= 500),
  amount_minor bigint not null check (amount_minor > 0),
  refunded_minor bigint not null default 0 check (refunded_minor >= 0),
  paid_on date not null,
  bill_document_id uuid,
  bill_applied_minor bigint not null default 0 check (bill_applied_minor >= 0),
  credit_minor bigint not null default 0 check (credit_minor >= 0),
  historical_minor bigint not null default 0 check (historical_minor >= 0),
  -- The last lesson date the payment covered under legacy billing, if known.
  covered_until date,
  verification text not null
    check (verification in ('stripe_verified', 'staff_reviewed', 'unverified')),
  evidence text check (evidence is null or (btrim(evidence) <> '' and length(evidence) <= 2000)),
  -- What Stripe reported when the payment was verified there.
  verified_details jsonb,
  family_payment_id uuid,
  import_source text not null check (import_source in ('manual', 'csv')),
  import_batch_id uuid,
  import_file_name text check (import_file_name is null or length(import_file_name) <= 255),
  recorded_by_account_id uuid not null,
  reason text not null check (btrim(reason) <> '' and length(reason) <= 1000),
  created_at timestamptz not null default now(),
  foreign key (org_id, family_id) references public.families(org_id, id) on delete restrict,
  foreign key (org_id, billing_account_id, currency)
    references public.family_billing_accounts(org_id, id, currency) on delete restrict,
  foreign key (org_id, classroom_id) references public.learning_spaces(org_id, id) on delete restrict,
  foreign key (org_id, bill_document_id) references public.billing_documents(org_id, id) on delete restrict,
  foreign key (org_id, family_payment_id) references public.family_payments(org_id, id) on delete restrict,
  foreign key (org_id, recorded_by_account_id) references public.accounts(org_id, id) on delete restrict,
  unique (org_id, id),
  -- Dedupe: one record per payment on the account it was paid to.
  unique (org_id, source_account_id, transaction_id),
  unique (org_id, family_payment_id),
  check (refunded_minor <= amount_minor),
  check (bill_applied_minor + credit_minor + historical_minor = amount_minor - refunded_minor),
  check ((bill_applied_minor > 0) = (bill_document_id is not null)),
  check ((bill_applied_minor + credit_minor > 0) = (family_payment_id is not null)),
  check (verification <> 'staff_reviewed' or evidence is not null),
  check (verification <> 'unverified' or (bill_applied_minor = 0 and credit_minor = 0)),
  check ((import_source = 'csv') = (import_batch_id is not null))
);

create index legacy_stripe_payments_family_idx
  on public.legacy_stripe_payments (org_id, family_id, paid_on desc);

-- Records are append-only: a mistake is corrected by staff through the ledger
-- (refund or adjustment) with the audit trail, never by editing the record.
create or replace function public.guard_legacy_stripe_payment_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Legacy Stripe payment records are append-only';
end;
$$;

create trigger legacy_stripe_payments_append_only
  before update or delete on public.legacy_stripe_payments
  for each row execute function public.guard_legacy_stripe_payment_change();

alter table public.legacy_stripe_payments enable row level security;
revoke all on public.legacy_stripe_payments from public, anon, authenticated, service_role;
revoke all on function public.guard_legacy_stripe_payment_change() from public, anon, authenticated;
grant select, insert on public.legacy_stripe_payments to service_role;

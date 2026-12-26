-- Monthly billing documents and family payments (TASK-009, TASK-011, TASK-013,
-- REQ-011, REQ-018, REQ-026, CON-004, CON-008).
--
--   billing_document_sequences  gapless document numbers per organization
--   billing_documents           credit top-ups, catch-up top-ups, lessons bills
--                               and credit notes for one family account
--   billing_document_lines      what each document is for; frozen once issued
--   family_payments             one payment covering any set of open items
--   family_payment_items        how a payment was split across items (CON-004)
--   family_payment_methods      autopay consent and the saved method (TASK-013)

create table public.billing_document_sequences (
  org_id uuid primary key references public.orgs(id) on delete restrict,
  next_number bigint not null default 1 check (next_number > 0)
);

create table public.billing_documents (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  billing_account_id uuid not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  kind text not null check (kind in ('credit_top_up', 'catch_up_top_up', 'lessons_bill', 'credit_note')),
  -- The month the document is for: the lessons a top-up covers or a bill charges.
  period_month date not null check (extract(day from period_month) = 1),
  status text not null default 'draft' check (status in ('draft', 'issued', 'paid', 'void')),
  -- Assigned only when issued, and never reused (CON-008, REQ-018).
  number bigint check (number is null or number > 0),
  issued_at timestamptz,
  due_date date,
  subtotal_minor bigint not null,
  credit_applied_minor bigint not null default 0 check (credit_applied_minor >= 0),
  total_due_minor bigint not null check (total_due_minor >= 0),
  -- For a top-up: the lessons it covers start no earlier than this.
  covers_from timestamptz,
  generation_key text not null check (btrim(generation_key) <> '' and length(generation_key) <= 200),
  paid_at timestamptz,
  voided_at timestamptz,
  void_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, billing_account_id, currency)
    references public.family_billing_accounts(org_id, id, currency) on delete restrict,
  unique (org_id, id),
  unique (org_id, number),
  unique (org_id, generation_key),
  check ((status = 'draft') = (number is null)),
  check ((status = 'draft') = (issued_at is null)),
  check ((status = 'paid') = (paid_at is not null)),
  check ((status = 'void') = (voided_at is not null and void_reason is not null)),
  check (kind = 'credit_note' or subtotal_minor >= 0),
  check (kind <> 'credit_note' or (subtotal_minor < 0 and total_due_minor = 0 and credit_applied_minor = 0)),
  check (kind = 'credit_note' or total_due_minor = subtotal_minor - credit_applied_minor),
  check (status = 'draft' or due_date is not null or kind = 'credit_note')
);

create index billing_documents_account_idx
  on public.billing_documents (org_id, billing_account_id, status, due_date);

create table public.billing_document_lines (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  document_id uuid not null,
  line_kind text not null check (line_kind in ('lessons_credit', 'lesson', 'adjustment')),
  enrollment_id uuid,
  learner_profile_id uuid,
  classroom_id uuid,
  description text not null check (btrim(description) <> ''),
  -- A lessons bill line charges one lesson; an adjustment reverses an earlier line.
  lesson_charge_id uuid,
  adjusts_line_id uuid unique,
  -- A top-up line lists the lessons it funds, so paying it reserves exactly those.
  lessons jsonb not null default '[]'::jsonb check (jsonb_typeof(lessons) = 'array'),
  lesson_count integer not null default 0 check (lesson_count >= 0),
  amount_minor bigint not null,
  created_at timestamptz not null default now(),
  foreign key (org_id, document_id) references public.billing_documents(org_id, id) on delete restrict,
  foreign key (org_id, enrollment_id) references public.tutoring_enrollments(org_id, id) on delete restrict,
  foreign key (org_id, lesson_charge_id) references public.lesson_charges(org_id, id) on delete restrict,
  foreign key (adjusts_line_id) references public.billing_document_lines(id) on delete restrict,
  unique (document_id, lesson_charge_id),
  check ((line_kind = 'adjustment') = (adjusts_line_id is not null)),
  check (line_kind <> 'lesson' or lesson_charge_id is not null),
  check (line_kind = 'adjustment' or amount_minor >= 0)
);

create index billing_document_lines_document_idx on public.billing_document_lines (document_id);
create index billing_document_lines_charge_idx
  on public.billing_document_lines (org_id, lesson_charge_id) where lesson_charge_id is not null;

-- Issued documents are frozen: amounts, number and lines never change (CON-008).
create function public.guard_billing_document_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'billing documents are retained; void them instead' using errcode = '42501';
  end if;
  if old.status <> 'draft' and (
    new.subtotal_minor <> old.subtotal_minor
    or new.credit_applied_minor <> old.credit_applied_minor
    or new.total_due_minor <> old.total_due_minor
    or new.number is distinct from old.number
    or new.issued_at is distinct from old.issued_at
    or new.due_date is distinct from old.due_date
    or new.kind <> old.kind
    or new.billing_account_id <> old.billing_account_id
  ) then
    raise exception 'issued billing document % cannot change; record an adjustment', old.id
      using errcode = '42501';
  end if;
  if old.status in ('paid', 'void') and new.status <> old.status then
    raise exception 'billing document % is %', old.id, old.status using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger billing_documents_guard
  before update or delete on public.billing_documents
  for each row execute function public.guard_billing_document_change();
create trigger billing_documents_set_updated_at
  before update on public.billing_documents
  for each row execute function public.set_updated_at();

create function public.guard_billing_document_line_change()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status text;
begin
  select status into v_status from public.billing_documents
   where id = coalesce(new.document_id, old.document_id);
  if v_status is distinct from 'draft' then
    raise exception 'lines of an issued billing document cannot change' using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;

create trigger billing_document_lines_guard
  before insert or update or delete on public.billing_document_lines
  for each row execute function public.guard_billing_document_line_change();

create table public.family_payments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  billing_account_id uuid not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  payer_account_id uuid,
  provider text not null check (provider in ('stripe', 'manual')),
  -- How it was started: a family checkout, an automatic charge, or a staff record.
  origin text not null check (origin in ('checkout', 'autopay', 'staff_record')),
  quote_version text not null check (quote_version ~ '^[0-9a-f]{64}$'),
  amount_minor bigint not null check (amount_minor > 0),
  application_fee_minor bigint not null default 0 check (application_fee_minor >= 0),
  status text not null default 'open' check (status in ('open', 'paid', 'failed', 'expired')),
  stripe_account_id text,
  stripe_session_id text,
  stripe_payment_intent_id text,
  stripe_customer_id text,
  external_reference text,
  failure_reason text,
  paid_at timestamptz,
  settled_at timestamptz,
  purchase_posting_id uuid,
  -- Money that no item could take (an item changed after the quote) stays as credit
  -- and is shown to staff for reconciliation (REQ-026).
  unapplied_minor bigint not null default 0 check (unapplied_minor >= 0),
  settlement_attempts integer not null default 0,
  settlement_last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, billing_account_id, currency)
    references public.family_billing_accounts(org_id, id, currency) on delete restrict,
  foreign key (org_id, purchase_posting_id, billing_account_id)
    references public.billing_ledger_postings(org_id, id, billing_account_id) on delete restrict,
  unique (org_id, id),
  unique (stripe_account_id, stripe_session_id),
  unique (stripe_account_id, stripe_payment_intent_id),
  check ((status = 'paid') = (paid_at is not null)),
  check (settled_at is null or (status = 'paid' and purchase_posting_id is not null)),
  check (provider = 'manual' or stripe_account_id is not null),
  check (origin <> 'staff_record' or (provider = 'manual' and external_reference is not null))
);

create index family_payments_unsettled_idx
  on public.family_payments (paid_at) where status = 'paid' and settled_at is null;

create table public.family_payment_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  payment_id uuid not null,
  item_kind text not null check (item_kind in ('document', 'owed_lesson', 'credit')),
  document_id uuid,
  lesson_charge_id uuid,
  -- What the family accepted for this item in the quote.
  quoted_minor bigint not null check (quoted_minor > 0),
  -- What settlement applied to it; null until settled.
  applied_minor bigint check (applied_minor is null or applied_minor >= 0),
  ledger_posting_id uuid,
  position integer not null check (position >= 0),
  foreign key (org_id, payment_id) references public.family_payments(org_id, id) on delete restrict,
  foreign key (org_id, document_id) references public.billing_documents(org_id, id) on delete restrict,
  foreign key (org_id, lesson_charge_id) references public.lesson_charges(org_id, id) on delete restrict,
  unique (payment_id, position),
  check ((item_kind = 'document') = (document_id is not null)),
  check ((item_kind = 'owed_lesson') = (lesson_charge_id is not null))
);

create index family_payment_items_document_idx on public.family_payment_items (document_id)
  where document_id is not null;
create index family_payment_items_charge_idx on public.family_payment_items (lesson_charge_id)
  where lesson_charge_id is not null;

create table public.family_payment_methods (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  billing_account_id uuid not null,
  currency text not null,
  provider text not null check (provider = 'stripe'),
  stripe_account_id text not null,
  stripe_customer_id text not null,
  stripe_payment_method_id text,
  -- Set up through a Stripe setup session; pending until it completes.
  stripe_setup_session_id text unique,
  status text not null default 'pending' check (status in ('pending', 'active', 'removed')),
  card_brand text,
  card_last4 text check (card_last4 is null or card_last4 ~ '^[0-9]{4}$'),
  card_exp_month integer,
  card_exp_year integer,
  -- Autopay consent (TASK-013): who gave it and when; null when autopay is off.
  autopay_consented_by_account_id uuid,
  autopay_consented_at timestamptz,
  autopay_consent_text text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, billing_account_id, currency)
    references public.family_billing_accounts(org_id, id, currency) on delete restrict,
  check (status <> 'active' or stripe_payment_method_id is not null),
  check ((autopay_consented_at is null) = (autopay_consented_by_account_id is null)),
  check (autopay_consented_at is null or status = 'active')
);

-- One saved method in use per family account.
create unique index family_payment_methods_active_idx
  on public.family_payment_methods (org_id, billing_account_id) where status = 'active';

create trigger family_payments_set_updated_at
  before update on public.family_payments
  for each row execute function public.set_updated_at();
create trigger family_payment_methods_set_updated_at
  before update on public.family_payment_methods
  for each row execute function public.set_updated_at();

alter table public.billing_document_sequences enable row level security;
alter table public.billing_documents enable row level security;
alter table public.billing_document_lines enable row level security;
alter table public.family_payments enable row level security;
alter table public.family_payment_items enable row level security;
alter table public.family_payment_methods enable row level security;
revoke all on public.billing_document_sequences from public, anon, authenticated, service_role;
revoke all on public.billing_documents from public, anon, authenticated, service_role;
revoke all on public.billing_document_lines from public, anon, authenticated, service_role;
revoke all on public.family_payments from public, anon, authenticated, service_role;
revoke all on public.family_payment_items from public, anon, authenticated, service_role;
revoke all on public.family_payment_methods from public, anon, authenticated, service_role;
revoke all on function public.guard_billing_document_change() from public, anon, authenticated;
revoke all on function public.guard_billing_document_line_change() from public, anon, authenticated;
grant select, insert, update on public.billing_document_sequences to service_role;
grant select, insert, update on public.billing_documents to service_role;
grant select, insert, delete on public.billing_document_lines to service_role;
grant select, insert, update on public.family_payments to service_role;
grant select, insert, update on public.family_payment_items to service_role;
grant select, insert, update on public.family_payment_methods to service_role;

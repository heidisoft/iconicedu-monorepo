-- Refunds of unused credit (TASK-012, REQ-010, DEP-003).
--
-- A refund request is approved by billing staff (or by the system for a
-- payment kept as credit after its hold lapsed and not used within 7 days).
-- Approval posts one ledger refund per original credit purchase it draws on,
-- newest purchase first, and one portion row per purchase records how that
-- money goes back: a Stripe refund against the original payment, or a manual
-- payout by staff when Stripe cannot refund it.

create table public.credit_refund_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  billing_account_id uuid not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  amount_minor bigint not null check (amount_minor > 0),
  origin text not null check (origin in ('family', 'staff', 'unplaced_checkout')),
  status text not null default 'requested'
    check (status in ('requested', 'approved', 'rejected', 'cancelled', 'completed')),
  requested_by_kind text not null check (requested_by_kind in ('guardian', 'staff', 'system')),
  requested_by_account_id uuid,
  request_reason text check (request_reason is null or length(request_reason) <= 1000),
  -- The payment kept as credit that an automatic refund returns (DEP-003).
  booking_checkout_attempt_id uuid,
  decided_by_kind text check (decided_by_kind in ('staff', 'system')),
  decided_by_account_id uuid,
  decided_at timestamptz,
  decision_reason text check (decision_reason is null or length(decision_reason) <= 1000),
  -- 5 business days after approval: the latest the refund should be sent (REQ-010).
  send_by timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, billing_account_id, currency)
    references public.family_billing_accounts(org_id, id, currency) on delete restrict,
  foreign key (booking_checkout_attempt_id)
    references public.booking_checkout_attempts(id) on delete restrict,
  unique (org_id, id),
  unique (booking_checkout_attempt_id),
  check (requested_by_kind = 'system' or requested_by_account_id is not null),
  check ((origin = 'unplaced_checkout') = (booking_checkout_attempt_id is not null)),
  check ((status in ('requested', 'cancelled')) = (decided_at is null)),
  check (decided_at is null or decided_by_kind is not null),
  check (decided_by_kind is distinct from 'staff' or decided_by_account_id is not null),
  check ((status in ('approved', 'completed')) = (send_by is not null)),
  check ((status = 'completed') = (completed_at is not null))
);

create index credit_refund_requests_open_idx
  on public.credit_refund_requests (org_id, status, created_at)
  where status in ('requested', 'approved');

create table public.credit_refund_portions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  request_id uuid not null,
  billing_account_id uuid not null,
  source_posting_id uuid not null,
  ledger_posting_id uuid not null,
  amount_minor bigint not null check (amount_minor > 0),
  method text not null check (method in ('stripe', 'manual')),
  stripe_account_id text,
  payment_intent_id text,
  provider_refund_id text unique,
  status text not null check (status in (
    'pending', 'succeeded', 'manual_payout_required', 'paid_out'
  )),
  failure_reason text,
  manual_reference text check (manual_reference is null or btrim(manual_reference) <> ''),
  paid_out_by_account_id uuid,
  paid_out_at timestamptz,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, request_id) references public.credit_refund_requests(org_id, id) on delete restrict,
  foreign key (org_id, source_posting_id, billing_account_id)
    references public.billing_ledger_postings(org_id, id, billing_account_id) on delete restrict,
  foreign key (org_id, ledger_posting_id, billing_account_id)
    references public.billing_ledger_postings(org_id, id, billing_account_id) on delete restrict,
  unique (org_id, request_id, source_posting_id),
  check (method = 'manual' or (stripe_account_id is not null and payment_intent_id is not null)),
  check ((status = 'paid_out') = (paid_out_at is not null and manual_reference is not null and paid_out_by_account_id is not null))
);

create index credit_refund_portions_attention_idx
  on public.credit_refund_portions (org_id, status)
  where status in ('pending', 'manual_payout_required');

create trigger credit_refund_requests_set_updated_at
  before update on public.credit_refund_requests
  for each row execute function public.set_updated_at();
create trigger credit_refund_portions_set_updated_at
  before update on public.credit_refund_portions
  for each row execute function public.set_updated_at();

alter table public.credit_refund_requests enable row level security;
alter table public.credit_refund_portions enable row level security;
revoke all on public.credit_refund_requests from public, anon, authenticated, service_role;
revoke all on public.credit_refund_portions from public, anon, authenticated, service_role;
grant select, insert, update on public.credit_refund_requests to service_role;
grant select, insert, update on public.credit_refund_portions to service_role;

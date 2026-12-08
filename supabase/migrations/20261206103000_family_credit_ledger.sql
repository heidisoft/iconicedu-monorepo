-- Immutable family credit ledger (TASK-005, CON-003, CON-004, CON-008).
--
-- One account per billing family, organization and currency. Each posting is a
-- balanced set of signed lines across buckets, so a balance is always derived
-- from history and never stored:
--   funding          money received from (negative) or returned to (positive) the family
--   promotion        promotional credit granted (negative) or withdrawn (positive)
--   paid_available   paid credit the family can use or have refunded
--   paid_reserved    paid credit set aside for a scheduled lesson
--   promo_available  promotional credit the family can use, never refunded as cash
--   promo_reserved   promotional credit set aside for a scheduled lesson
--   recognized       credit used by lessons that took place (revenue)
--   bill_settlement  credit applied to a lessons bill
-- The four family-held buckets never go negative.

create table public.family_billing_accounts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  family_id uuid not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  created_at timestamptz not null default now(),
  foreign key (org_id, family_id) references public.families(org_id, id) on delete restrict,
  unique (org_id, family_id, currency),
  unique (org_id, id),
  unique (org_id, id, currency)
);

create table public.billing_ledger_postings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  billing_account_id uuid not null,
  operation_key text not null check (btrim(operation_key) <> '' and length(operation_key) <= 200),
  entry_type text not null check (entry_type in (
    'purchase', 'promotional_grant', 'reservation', 'release', 'use',
    'refund', 'applied_to_bill', 'reversal', 'staff_adjustment'
  )),
  reverses_posting_id uuid,
  enrollment_id uuid,
  occurrence_key timestamptz,
  learner_profile_id uuid,
  classroom_id uuid,
  external_reference text check (external_reference is null or btrim(external_reference) <> ''),
  actor_kind text not null check (actor_kind in ('staff', 'guardian', 'tutor', 'system', 'stripe')),
  actor_id uuid,
  reason text check (reason is null or btrim(reason) <> ''),
  created_at timestamptz not null default now(),
  foreign key (org_id, billing_account_id) references public.family_billing_accounts(org_id, id) on delete restrict,
  foreign key (org_id, reverses_posting_id) references public.billing_ledger_postings(org_id, id) on delete restrict,
  foreign key (org_id, enrollment_id) references public.tutoring_enrollments(org_id, id) on delete restrict,
  foreign key (org_id, learner_profile_id) references public.profiles(org_id, id) on delete restrict,
  foreign key (org_id, classroom_id) references public.learning_spaces(org_id, id) on delete restrict,
  check ((entry_type = 'reversal') = (reverses_posting_id is not null)),
  check (
    entry_type not in ('reservation', 'release', 'use')
    or (enrollment_id is not null and occurrence_key is not null and learner_profile_id is not null)
  ),
  check (entry_type <> 'staff_adjustment' or reason is not null),
  check (actor_kind in ('system', 'stripe') or actor_id is not null),
  unique (org_id, operation_key),
  -- A posting is reversed at most once; a reversal of a reversal is a new operation.
  unique (org_id, reverses_posting_id),
  unique (org_id, id),
  unique (org_id, id, billing_account_id)
);

create index billing_ledger_postings_account_idx
  on public.billing_ledger_postings (billing_account_id, created_at, id);
create index billing_ledger_postings_lesson_idx
  on public.billing_ledger_postings (org_id, enrollment_id, occurrence_key)
  where enrollment_id is not null;

create table public.billing_ledger_lines (
  id bigint generated always as identity primary key,
  org_id uuid not null,
  posting_id uuid not null,
  billing_account_id uuid not null,
  currency text not null,
  bucket text not null check (bucket in (
    'funding', 'promotion', 'paid_available', 'paid_reserved',
    'promo_available', 'promo_reserved', 'recognized', 'bill_settlement'
  )),
  amount bigint not null check (amount <> 0),
  -- Lines belong to their posting's account, in that account's currency.
  foreign key (org_id, posting_id, billing_account_id)
    references public.billing_ledger_postings(org_id, id, billing_account_id) on delete restrict,
  foreign key (org_id, billing_account_id, currency)
    references public.family_billing_accounts(org_id, id, currency) on delete restrict
);

create index billing_ledger_lines_balance_idx
  on public.billing_ledger_lines (billing_account_id, bucket);
create index billing_ledger_lines_posting_idx on public.billing_ledger_lines (posting_id);

-- Purchase-to-use chain: which funded posting paid for each permanent outflow.
-- Reversals record negative allocations against the same source.
create table public.billing_credit_allocations (
  id bigint generated always as identity primary key,
  org_id uuid not null,
  billing_account_id uuid not null,
  source_posting_id uuid not null,
  target_posting_id uuid not null,
  amount bigint not null check (amount <> 0),
  foreign key (org_id, source_posting_id, billing_account_id)
    references public.billing_ledger_postings(org_id, id, billing_account_id) on delete restrict,
  foreign key (org_id, target_posting_id, billing_account_id)
    references public.billing_ledger_postings(org_id, id, billing_account_id) on delete restrict,
  check (source_posting_id <> target_posting_id)
);

create index billing_credit_allocations_source_idx
  on public.billing_credit_allocations (source_posting_id);
create index billing_credit_allocations_target_idx
  on public.billing_credit_allocations (target_posting_id);

-- Financial history is append-only (CON-008, REQ-024).
create function public.reject_billing_history_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% is append-only; record a reversing or adjusting entry instead', tg_table_name
    using errcode = '42501';
end;
$$;

create trigger billing_ledger_postings_append_only
  before update or delete on public.billing_ledger_postings
  for each row execute function public.reject_billing_history_mutation();
create trigger billing_ledger_postings_no_truncate
  before truncate on public.billing_ledger_postings
  for each statement execute function public.reject_billing_history_mutation();
create trigger billing_ledger_lines_append_only
  before update or delete on public.billing_ledger_lines
  for each row execute function public.reject_billing_history_mutation();
create trigger billing_ledger_lines_no_truncate
  before truncate on public.billing_ledger_lines
  for each statement execute function public.reject_billing_history_mutation();
create trigger billing_credit_allocations_append_only
  before update or delete on public.billing_credit_allocations
  for each row execute function public.reject_billing_history_mutation();
create trigger billing_credit_allocations_no_truncate
  before truncate on public.billing_credit_allocations
  for each statement execute function public.reject_billing_history_mutation();
create trigger billing_audit_events_append_only
  before update or delete on public.billing_audit_events
  for each row execute function public.reject_billing_history_mutation();
create trigger billing_audit_events_no_truncate
  before truncate on public.billing_audit_events
  for each statement execute function public.reject_billing_history_mutation();

-- Checked at commit so a posting's lines can be inserted one at a time.
create function public.check_billing_posting_invariants()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_posting_id uuid;
  v_account_id uuid := new.billing_account_id;
  v_line_count integer;
  v_total numeric;
  v_negative text;
begin
  if tg_table_name = 'billing_ledger_postings' then
    v_posting_id := new.id;
  else
    v_posting_id := new.posting_id;
  end if;

  select count(*), coalesce(sum(amount), 0) into v_line_count, v_total
    from public.billing_ledger_lines where posting_id = v_posting_id;
  if v_line_count < 2 or v_total <> 0 then
    raise exception 'ledger posting % is unbalanced (% lines, total %)', v_posting_id, v_line_count, v_total
      using errcode = '23514';
  end if;

  select string_agg(bucket, ', ') into v_negative
    from (
      select bucket from public.billing_ledger_lines
       where billing_account_id = v_account_id
         and bucket in ('paid_available', 'paid_reserved', 'promo_available', 'promo_reserved')
       group by bucket having sum(amount) < 0
    ) negative;
  if v_negative is not null then
    raise exception 'billing account % would hold negative %', v_account_id, v_negative
      using errcode = '23514';
  end if;
  return null;
end;
$$;

create constraint trigger billing_ledger_postings_invariants
  after insert on public.billing_ledger_postings
  deferrable initially deferred
  for each row execute function public.check_billing_posting_invariants();
create constraint trigger billing_ledger_lines_invariants
  after insert on public.billing_ledger_lines
  deferrable initially deferred
  for each row execute function public.check_billing_posting_invariants();

-- A source cannot be allocated beyond what it funded, nor below zero.
create function public.check_billing_allocation_invariants()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_funded numeric;
  v_allocated numeric;
begin
  select coalesce(sum(amount), 0) into v_funded
    from public.billing_ledger_lines
   where posting_id = new.source_posting_id
     and bucket in ('paid_available', 'promo_available') and amount > 0;
  select coalesce(sum(amount), 0) into v_allocated
    from public.billing_credit_allocations where source_posting_id = new.source_posting_id;
  if v_allocated < 0 or v_allocated > v_funded then
    raise exception 'allocations from posting % (%) exceed its funded credit (%)',
      new.source_posting_id, v_allocated, v_funded using errcode = '23514';
  end if;
  return null;
end;
$$;

create constraint trigger billing_credit_allocations_invariants
  after insert on public.billing_credit_allocations
  deferrable initially deferred
  for each row execute function public.check_billing_allocation_invariants();

alter table public.family_billing_accounts enable row level security;
alter table public.billing_ledger_postings enable row level security;
alter table public.billing_ledger_lines enable row level security;
alter table public.billing_credit_allocations enable row level security;
revoke all on public.family_billing_accounts from public, anon, authenticated, service_role;
revoke all on public.billing_ledger_postings from public, anon, authenticated, service_role;
revoke all on public.billing_ledger_lines from public, anon, authenticated, service_role;
revoke all on public.billing_credit_allocations from public, anon, authenticated, service_role;
revoke all on function public.reject_billing_history_mutation() from public, anon, authenticated;
revoke all on function public.check_billing_posting_invariants() from public, anon, authenticated;
revoke all on function public.check_billing_allocation_invariants() from public, anon, authenticated;
grant select, insert on public.family_billing_accounts to service_role;
grant select, insert on public.billing_ledger_postings to service_role;
grant select, insert on public.billing_ledger_lines to service_role;
grant select, insert on public.billing_credit_allocations to service_role;

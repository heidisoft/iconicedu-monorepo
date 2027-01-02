-- ADR-035 phase 3a: families billed in their own currency.
--
-- Staff enable the currencies families may pay in. The academy currency is
-- always enabled and needs no row. Each family has one billing currency at a
-- time: the newest row for the family, or the academy currency without one.
-- Quotes, holds, charges, credit and Stripe payments for the family are in
-- that currency, in its own ledger account (family_billing_accounts is
-- already per currency).
--
-- A price in another currency is the tutor's pay converted at the month's
-- locked rate (tutor_pay_fx_rates, now for any currency pair), plus the rule.
-- A fixed amount set only in the academy currency is converted at that rate.
-- The price is then rounded up to the currency's step, and the margin takes
-- the rounding. Each charge also keeps its margin in the academy currency at
-- that rate, for reports.

-- Which currencies families may pay in, and each one's rounding step.
-- Append-only: the newest row for a currency is the one in force.
create table public.family_currency_settings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  enabled boolean not null,
  -- Prices are rounded up to a multiple of this, in minor units. Null uses the
  -- built-in step for the currency (half a major unit, or larger for LKR, INR, JPY ...).
  rounding_step_minor bigint
    check (rounding_step_minor is null or rounding_step_minor between 1 and 100000000),
  created_by_account_id uuid not null,
  created_at timestamptz not null default now(),
  foreign key (org_id, created_by_account_id) references public.accounts (org_id, id)
);
create index family_currency_settings_current
  on public.family_currency_settings (org_id, currency, created_at desc);

comment on table public.family_currency_settings is
  'ADR-035: currencies families may pay in, with their price rounding step. Newest row per currency wins.';

-- A family's billing currency. Append-only: the newest row is in force.
create table public.family_billing_currencies (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  family_id uuid not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  changed_by_kind text not null check (changed_by_kind in ('guardian', 'staff')),
  reason text check (reason is null or (btrim(reason) <> '' and length(reason) <= 1000)),
  created_by_account_id uuid not null,
  created_at timestamptz not null default now(),
  -- Staff give a reason; a guardian choosing their own currency need not.
  check (changed_by_kind <> 'staff' or reason is not null),
  foreign key (org_id, family_id) references public.families (org_id, id) on delete restrict,
  foreign key (org_id, created_by_account_id) references public.accounts (org_id, id)
);
create index family_billing_currencies_current
  on public.family_billing_currencies (org_id, family_id, created_at desc);

comment on table public.family_billing_currencies is
  'ADR-035: the currency a family is billed in. Newest row wins; no row means the academy currency.';

-- A charge in a family currency other than the academy's keeps its margin in
-- the academy currency at the month's locked rate, for reports.
alter table public.lesson_charges
  add column academy_currency text
    check (academy_currency is null or academy_currency ~ '^[A-Z]{3}$'),
  add column margin_academy_minor bigint,
  add column academy_fx_rate_id uuid,
  add constraint lesson_charges_academy_fx_rate_fkey
    foreign key (org_id, academy_fx_rate_id) references public.tutor_pay_fx_rates (org_id, id)
    on delete restrict,
  add constraint lesson_charges_academy_margin_complete check (
    (academy_currency is null and margin_academy_minor is null and academy_fx_rate_id is null)
    or (academy_currency is not null and margin_academy_minor is not null
        and academy_fx_rate_id is not null and academy_currency <> currency)
  );

create index lesson_charges_academy_fx_rate_idx
  on public.lesson_charges (org_id, academy_fx_rate_id) where academy_fx_rate_id is not null;

-- A month's rate stays fixed once a charge uses it to convert its margin too,
-- exactly as when it converts tutor pay.
create function public.family_currency_fx_rate_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (
    select 1
      from public.lesson_charges charge
      join public.tutor_pay_fx_rates used
        on used.org_id = charge.org_id and used.id = charge.academy_fx_rate_id
     where charge.org_id = new.org_id
       and used.period_month = new.period_month
       and used.pay_currency = new.pay_currency
       and used.billing_currency = new.billing_currency
  ) then
    raise exception 'The % rate for % is already used by lesson charges', new.pay_currency, new.period_month
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger tutor_pay_fx_rates_family_currency_guard
  before insert on public.tutor_pay_fx_rates
  for each row execute function public.family_currency_fx_rate_guard();

revoke all on function public.family_currency_fx_rate_guard() from public, anon, authenticated;

alter table public.family_currency_settings enable row level security;
alter table public.family_billing_currencies enable row level security;
revoke all on public.family_currency_settings from anon, authenticated;
revoke all on public.family_billing_currencies from anon, authenticated;

-- Staff changes: a reason, financial retention. A family's own choice of
-- currency is recorded on its row, not as a staff action.
insert into public.audit_actions (action, category, reason_required, visible_to_subjects, record_history, retention)
values
  ('billing.family_currencies_published', 'billing', true, false, true, 'financial'),
  ('billing.family_currency_changed', 'billing', true, true, true, 'financial');

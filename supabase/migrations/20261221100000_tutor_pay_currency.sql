-- ADR-026 step 2: tutors paid in their own currency.
--
-- Families are still billed in the organization's billing currency. A tutor can
-- be paid in another currency (LKR) from the first day of a month. Their rates
-- are stored in that currency, and each pay month has one locked exchange rate
-- that turns their pay into the billing currency for the lesson's margin.

-- The currency a tutor is paid in, from the first of a month. Without a row the
-- tutor is paid in the billing currency. Append-only: a later row replaces it.
create table public.tutor_pay_currencies (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  tutor_profile_id uuid not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  effective_month date not null check (extract(day from effective_month) = 1),
  reason text not null check (btrim(reason) <> '' and length(reason) <= 1000),
  created_by_account_id uuid not null,
  created_at timestamptz not null default now(),
  unique (org_id, tutor_profile_id, effective_month),
  foreign key (org_id, tutor_profile_id) references public.profiles(org_id, id) on delete restrict,
  foreign key (org_id, created_by_account_id) references public.accounts(org_id, id) on delete restrict
);

comment on table public.tutor_pay_currencies is
  'ADR-026: the currency a tutor is paid in from the first of a month. No row means the billing currency.';

-- One exchange rate per pay month and currency pair. The feed rate is locked
-- the first time the month is needed; staff may set or replace it until a
-- lesson charge uses it. The newest row for a month is the one in force.
create table public.tutor_pay_fx_rates (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  period_month date not null check (extract(day from period_month) = 1),
  billing_currency text not null check (billing_currency ~ '^[A-Z]{3}$'),
  pay_currency text not null check (pay_currency ~ '^[A-Z]{3}$'),
  -- Units of pay_currency per one unit of billing_currency (LKR per USD).
  rate numeric(20, 10) not null check (rate > 0),
  source text not null check (source in ('feed', 'manual', 'staff')),
  -- When the feed or manual rate was quoted; null for a rate staff typed in.
  rate_as_of timestamptz,
  reason text check (reason is null or (btrim(reason) <> '' and length(reason) <= 1000)),
  -- Null when the system locked a feed or manual rate.
  created_by_account_id uuid,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  check (billing_currency <> pay_currency),
  check ((source = 'staff') = (created_by_account_id is not null and reason is not null)),
  foreign key (org_id, created_by_account_id) references public.accounts(org_id, id) on delete restrict
);

create index tutor_pay_fx_rates_month_idx
  on public.tutor_pay_fx_rates (org_id, pay_currency, billing_currency, period_month, created_at desc);

comment on table public.tutor_pay_fx_rates is
  'ADR-026: the locked exchange rate for a tutor pay month. Newest row wins until a lesson charge uses it.';

-- Each charge for a tutor paid in another currency keeps the pay in that
-- currency and the month rate used. tutor_pay_minor stays in the billing
-- currency, so family price = tutor pay + margin - discount still holds.
alter table public.lesson_charges
  add column tutor_pay_currency text check (tutor_pay_currency is null or tutor_pay_currency ~ '^[A-Z]{3}$'),
  add column tutor_pay_local_minor bigint check (tutor_pay_local_minor is null or tutor_pay_local_minor >= 0),
  add column pay_fx_rate_id uuid,
  add constraint lesson_charges_pay_fx_rate_fkey
    foreign key (org_id, pay_fx_rate_id) references public.tutor_pay_fx_rates(org_id, id) on delete restrict,
  add constraint lesson_charges_pay_currency_complete check (
    (tutor_pay_currency is null and tutor_pay_local_minor is null and pay_fx_rate_id is null)
    or (tutor_pay_currency is not null and tutor_pay_local_minor is not null
        and pay_fx_rate_id is not null and tutor_pay_currency <> currency)
  );

create index lesson_charges_pay_fx_rate_idx
  on public.lesson_charges (org_id, pay_fx_rate_id) where pay_fx_rate_id is not null;

comment on column public.lesson_charges.tutor_pay_local_minor is
  'ADR-026: tutor pay in tutor_pay_currency. tutor_pay_minor is its billing-currency equivalent at pay_fx_rate_id.';

-- A month's rate is fixed once a charge uses it: a newer rate for that month is refused.
create function public.tutor_pay_fx_rate_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (
    select 1
      from public.lesson_charges charge
      join public.tutor_pay_fx_rates used
        on used.org_id = charge.org_id and used.id = charge.pay_fx_rate_id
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

create trigger tutor_pay_fx_rates_guard
  before insert on public.tutor_pay_fx_rates
  for each row execute function public.tutor_pay_fx_rate_guard();

-- A charge must use the month's rate in force: not one a newer row replaced.
create function public.lesson_charge_pay_fx_rate_current()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.pay_fx_rate_id is not null and exists (
    select 1
      from public.tutor_pay_fx_rates used
      join public.tutor_pay_fx_rates newer
        on newer.org_id = used.org_id
       and newer.period_month = used.period_month
       and newer.pay_currency = used.pay_currency
       and newer.billing_currency = used.billing_currency
       and (newer.created_at, newer.id) > (used.created_at, used.id)
     where used.org_id = new.org_id and used.id = new.pay_fx_rate_id
  ) then
    raise exception 'The exchange rate % was replaced for its month', new.pay_fx_rate_id
      using errcode = '40001';
  end if;
  return new;
end;
$$;

create trigger lesson_charges_pay_fx_rate_current
  before insert on public.lesson_charges
  for each row execute function public.lesson_charge_pay_fx_rate_current();

-- Append-only, written by the API with the service role; no client policies.
create trigger tutor_pay_currencies_append_only
  before update or delete on public.tutor_pay_currencies
  for each row execute function public.reject_billing_history_mutation();
create trigger tutor_pay_fx_rates_append_only
  before update or delete on public.tutor_pay_fx_rates
  for each row execute function public.reject_billing_history_mutation();

alter table public.tutor_pay_currencies enable row level security;
alter table public.tutor_pay_fx_rates enable row level security;
revoke all on public.tutor_pay_currencies from anon, authenticated;
revoke all on public.tutor_pay_fx_rates from anon, authenticated;

-- Family credit: add credit any time, and auto-reload with a weekly cap.
--
-- * family_payments.origin gains 'auto_reload': an off-session charge of the saved
--   card that adds credit when the balance drops below the family's threshold.
--   Adding credit by hand reuses origin 'checkout' with one 'credit' item, so it
--   expires with every other abandoned checkout.
-- * family_auto_reload_settings: one row per family billing account holding the
--   threshold, reload amount and weekly cap the family chose, and their consent.
-- * org_billing_settings gains the bounds families choose within: the smallest and
--   largest top-up, the highest weekly cap, and how many auto-reloads a day.
--
-- The fixed rules (pause after repeated failures, a receipt for every charge, never
-- above the weekly cap) live in apps/api; these tables are service-role only.

alter table public.family_payments drop constraint family_payments_origin_check;
alter table public.family_payments
  add constraint family_payments_origin_check
  check (origin in ('checkout', 'autopay', 'staff_record', 'legacy_link', 'auto_reload'));

-- The weekly-cap and once-a-day checks read recent auto-reloads per account.
create index family_payments_auto_reload_idx
  on public.family_payments (billing_account_id, created_at desc)
  where origin = 'auto_reload';

create table public.family_auto_reload_settings (
  billing_account_id uuid primary key,
  org_id uuid not null references public.orgs(id) on delete restrict,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  enabled boolean not null default false,
  -- Reload when available credit drops below this.
  threshold_minor bigint not null check (threshold_minor >= 0),
  -- How much one reload adds.
  reload_minor bigint not null check (reload_minor > 0),
  -- The most auto-reload may charge in any 7 days.
  weekly_cap_minor bigint not null,
  -- Consent (who, when, and the words they accepted); null when turned off.
  consented_by_account_id uuid,
  consented_at timestamptz,
  consent_text text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, billing_account_id, currency)
    references public.family_billing_accounts(org_id, id, currency) on delete restrict,
  check (weekly_cap_minor >= reload_minor),
  check ((consented_at is null) = (consented_by_account_id is null)),
  check ((consented_at is null) = (consent_text is null)),
  check (consent_text is null or (btrim(consent_text) <> '' and length(consent_text) <= 1000)),
  check (not enabled or consented_at is not null)
);

alter table public.org_billing_settings
  add column credit_top_up_min_minor bigint not null default 1000,
  add column credit_top_up_max_minor bigint not null default 100000,
  add column auto_reload_weekly_cap_max_minor bigint not null default 200000,
  add column auto_reload_max_per_day integer not null default 1;

alter table public.org_billing_settings
  add constraint org_billing_settings_credit_top_up_bounds
  check (credit_top_up_min_minor > 0 and credit_top_up_max_minor >= credit_top_up_min_minor),
  add constraint org_billing_settings_auto_reload_cap
  check (auto_reload_weekly_cap_max_minor >= credit_top_up_min_minor),
  add constraint org_billing_settings_auto_reload_per_day
  check (auto_reload_max_per_day between 1 and 5);

alter table public.family_auto_reload_settings enable row level security;
revoke all on public.family_auto_reload_settings from public, anon, authenticated, service_role;
grant select, insert, update on public.family_auto_reload_settings to service_role;

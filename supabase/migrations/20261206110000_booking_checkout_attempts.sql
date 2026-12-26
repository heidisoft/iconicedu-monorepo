create table public.booking_checkout_attempts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  hold_id uuid not null,
  payer_account_id uuid not null,
  quote_version text not null check (quote_version ~ '^[0-9a-f]{64}$'),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  amount_minor bigint not null check (amount_minor > 0),
  stripe_account_id text not null,
  stripe_session_id text,
  created_at timestamptz not null default now(),
  unique (org_id, hold_id),
  unique (stripe_account_id, stripe_session_id),
  foreign key (org_id, hold_id) references public.booking_holds (org_id, id) on delete restrict,
  foreign key (org_id, payer_account_id) references public.accounts (org_id, id) on delete restrict
);

alter table public.booking_checkout_attempts enable row level security;
revoke all on public.booking_checkout_attempts from public, anon, authenticated;

-- ADR-033: families send their tutor a gift through the academy.
--
-- A family pays the gift, plus a processing fee shown at checkout, on the academy's
-- own Stripe account (ADR-030). The tutor receives the whole gift: the academy owes it
-- to them and passes it on with their next payout, so tutors never share a phone
-- number, address or bank details with a family. A gift carries a card (a design and
-- the family's message) and the tutor answers it with a thank-you note.
--
-- Gifts are not lesson pay: they stay out of lesson charges, the credit ledger and the
-- earnings statement, and staff mark each one passed on when they pay the tutor.
--
-- Status moves forward only: open -> paid | failed | expired; failed or expired -> paid
-- (a late webhook still records money that arrived). Every table is API-only.

create table public.org_gift_settings (
  org_id uuid primary key references public.orgs(id) on delete cascade,
  enabled boolean not null default true,
  -- The amounts the gift form offers first, in the academy's billing currency.
  preset_amounts_minor bigint[] not null default '{1000,2500,5000}',
  min_amount_minor bigint not null default 500 check (min_amount_minor > 0),
  max_amount_minor bigint not null default 50000,
  -- The processing fee the family adds so the tutor gets the whole gift.
  fee_basis_points integer not null default 290 check (fee_basis_points between 0 and 1000),
  fee_fixed_minor bigint not null default 30 check (fee_fixed_minor between 0 and 10000),
  updated_by_account_id uuid,
  updated_at timestamptz not null default now(),
  check (max_amount_minor >= min_amount_minor),
  check (cardinality(preset_amounts_minor) between 1 and 6),
  foreign key (org_id, updated_by_account_id) references public.accounts (org_id, id)
);

-- Times of year the academy invites families to send a gift (Christmas, Sinhala and
-- Tamil New Year, Vesak, Diwali, Eid, Teachers' Day, end of term). Gifts are open all
-- year; a moment only adds the invitation.
create table public.gift_moments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  title text not null check (btrim(title) <> '' and char_length(title) <= 80),
  prompt text check (prompt is null or (btrim(prompt) <> '' and char_length(prompt) <= 280)),
  starts_on date not null,
  ends_on date not null,
  created_by_account_id uuid not null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (ends_on >= starts_on and ends_on - starts_on <= 62),
  unique (org_id, id),
  foreign key (org_id, created_by_account_id) references public.accounts (org_id, id)
);
create index gift_moments_org_dates on public.gift_moments (org_id, starts_on, ends_on)
  where deleted_at is null;

create table public.tutor_gifts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  family_id uuid not null,
  giver_account_id uuid not null,
  giver_profile_id uuid not null,
  tutor_profile_id uuid not null,
  -- The child the card is from, when the family names one.
  learner_profile_id uuid,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  gift_minor bigint not null check (gift_minor > 0),
  fee_minor bigint not null check (fee_minor >= 0),
  card_design text not null
    check (card_design in ('thank_you', 'festive', 'new_year', 'lantern', 'flowers', 'stars')),
  message text check (message is null or (btrim(message) <> '' and char_length(message) <= 1000)),
  moment_id uuid,
  status text not null default 'open' check (status in ('open', 'paid', 'failed', 'expired')),
  stripe_account_id text not null,
  stripe_session_id text unique,
  stripe_payment_intent_id text,
  failure_reason text check (failure_reason is null or char_length(failure_reason) <= 500),
  paid_at timestamptz,
  thank_you_note text
    check (thank_you_note is null or (btrim(thank_you_note) <> '' and char_length(thank_you_note) <= 1000)),
  thanked_at timestamptz,
  passed_on_at timestamptz,
  passed_on_by_account_id uuid,
  passed_on_payout_id uuid,
  passed_on_note text check (passed_on_note is null or char_length(passed_on_note) <= 500),
  operation_key text not null check (btrim(operation_key) <> '' and char_length(operation_key) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'paid') = (paid_at is not null)),
  check ((thank_you_note is null) = (thanked_at is null)),
  check (thanked_at is null or status = 'paid'),
  check ((passed_on_at is null) = (passed_on_by_account_id is null)),
  check (passed_on_at is null or status = 'paid'),
  check (giver_profile_id <> tutor_profile_id),
  unique (org_id, operation_key),
  foreign key (org_id, family_id) references public.families (org_id, id) on delete restrict,
  foreign key (org_id, giver_account_id) references public.accounts (org_id, id),
  foreign key (org_id, giver_profile_id) references public.profiles (org_id, id),
  foreign key (org_id, tutor_profile_id) references public.educator_profiles (org_id, profile_id)
    on delete restrict,
  foreign key (org_id, learner_profile_id) references public.profiles (org_id, id),
  foreign key (org_id, moment_id) references public.gift_moments (org_id, id),
  foreign key (org_id, passed_on_by_account_id) references public.accounts (org_id, id),
  foreign key (org_id, passed_on_payout_id) references public.tutor_payouts (org_id, id)
);
create index tutor_gifts_tutor on public.tutor_gifts (org_id, tutor_profile_id, created_at desc)
  where status = 'paid';
create index tutor_gifts_family on public.tutor_gifts (org_id, family_id, created_at desc);
create index tutor_gifts_to_pass_on on public.tutor_gifts (org_id, tutor_profile_id)
  where status = 'paid' and passed_on_at is null;

-- A gift's money and people never change once written; only its progress does.
create function public.guard_tutor_gift_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.org_id <> old.org_id or new.family_id <> old.family_id
     or new.giver_account_id <> old.giver_account_id or new.giver_profile_id <> old.giver_profile_id
     or new.tutor_profile_id <> old.tutor_profile_id
     or new.learner_profile_id is distinct from old.learner_profile_id
     or new.currency <> old.currency or new.gift_minor <> old.gift_minor or new.fee_minor <> old.fee_minor
     or new.card_design <> old.card_design or new.message is distinct from old.message
     or new.stripe_account_id <> old.stripe_account_id or new.operation_key <> old.operation_key then
    raise exception 'A gift''s amount, people and card cannot change' using errcode = '42501';
  end if;
  if old.status = 'paid' and new.status <> 'paid' then
    raise exception 'A paid gift stays paid' using errcode = '42501';
  end if;
  if old.thanked_at is not null and new.thank_you_note is distinct from old.thank_you_note then
    raise exception 'A thank-you note is sent once' using errcode = '42501';
  end if;
  if old.passed_on_at is not null and new.passed_on_at is distinct from old.passed_on_at then
    raise exception 'A gift is passed on once' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger guard_tutor_gift_update before update on public.tutor_gifts
for each row execute function public.guard_tutor_gift_update();
revoke all on function public.guard_tutor_gift_update() from public, anon, authenticated;

alter table public.org_gift_settings enable row level security;
alter table public.gift_moments enable row level security;
alter table public.tutor_gifts enable row level security;
revoke all on public.org_gift_settings from anon, authenticated;
revoke all on public.gift_moments from anon, authenticated;
revoke all on public.tutor_gifts from anon, authenticated;

comment on table public.tutor_gifts is
  'ADR-033: a family''s gift to a tutor, paid on the academy''s Stripe and passed on with the tutor''s pay.';
comment on column public.tutor_gifts.fee_minor is
  'The processing fee the family added; the tutor is owed gift_minor in full.';

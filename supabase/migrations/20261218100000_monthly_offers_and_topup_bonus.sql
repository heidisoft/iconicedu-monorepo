-- ADR-024: the second batch of automatic offers (ADR-023).
--
-- New offer types on tutoring_automatic_offers:
-- * monthly_lessons: a child with at least min_count lessons in a month gets
--   basis_points back on what was paid for that month's lessons, as refundable
--   paid credit once the month's bills run. min_count is lessons per month.
-- * new_child: a newly added child gets basis_points off their first
--   min_count weeks of lessons when a brother or sister is already in classes.
-- * topup_bonus: a manual credit top-up of at least min_amount_minor gets
--   basis_points of it as promotional credit, at most once a month per account.
--   Academy-wide only.
--
-- tutoring_offer_settlements and tutoring_topup_bonuses record each payout so
-- it is made once and never taken back.

alter table public.tutoring_automatic_offers
  drop constraint tutoring_automatic_offers_offer_type_check,
  add constraint tutoring_automatic_offers_offer_type_check
    check (offer_type in ('family', 'weekly_plan', 'monthly_lessons', 'new_child', 'topup_bonus')),
  drop constraint tutoring_automatic_offers_min_count_check,
  add constraint tutoring_automatic_offers_min_count_check
    check (min_count between 1 and 60),
  add column min_amount_minor bigint check (min_amount_minor is null or min_amount_minor > 0),
  add constraint tutoring_automatic_offers_topup_shape_check
    check (
      offer_type <> 'topup_bonus'
      or (scope = 'organization' and min_amount_minor is not null)
    );

create table public.tutoring_offer_settlements (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  offer_id uuid not null references public.tutoring_automatic_offers(id),
  billing_account_id uuid not null,
  learner_profile_id uuid not null,
  -- First day of the month the lessons were in.
  month date not null check (extract(day from month) = 1),
  lessons_counted integer not null check (lessons_counted >= 0),
  basis_points integer not null check (basis_points between 1 and 10000),
  saving_minor bigint not null check (saving_minor > 0),
  currency text not null,
  posting_id uuid not null,
  created_at timestamptz not null default now(),
  unique (org_id, offer_id, billing_account_id, learner_profile_id, month)
);

alter table public.tutoring_offer_settlements enable row level security;
revoke all on public.tutoring_offer_settlements
  from public, anon, authenticated, service_role;
grant select, insert on public.tutoring_offer_settlements to service_role;

comment on table public.tutoring_offer_settlements is
  'ADR-024: monthly-lessons savings paid as credit; one per offer, account, learner and month; never reversed.';

create table public.tutoring_topup_bonuses (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  offer_id uuid not null references public.tutoring_automatic_offers(id),
  billing_account_id uuid not null,
  month date not null check (extract(day from month) = 1),
  payment_id uuid not null,
  bonus_minor bigint not null check (bonus_minor > 0),
  posting_id uuid not null,
  created_at timestamptz not null default now(),
  unique (org_id, billing_account_id, month)
);

alter table public.tutoring_topup_bonuses enable row level security;
revoke all on public.tutoring_topup_bonuses
  from public, anon, authenticated, service_role;
grant select, insert on public.tutoring_topup_bonuses to service_role;

comment on table public.tutoring_topup_bonuses is
  'ADR-024: promotional credit for a manual top-up; at most one per account and month.';

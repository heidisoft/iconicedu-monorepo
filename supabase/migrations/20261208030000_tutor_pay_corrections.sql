-- Tutor pay corrections (TASK-031).
--
-- 1. A recorded payout is never edited or deleted (CON-008). A mistake is
--    corrected by a void row that points at it, and optionally a replacement
--    payout that names the payout it replaces. Reports subtract voided payouts.
-- 2. Tutor pay is locked when a family's month closes even if that month had no
--    lessons bill (lesson credit only), so `document_id` becomes optional and the
--    lock records the billing account it came from.

alter table public.tutor_payouts
  add constraint tutor_payouts_org_id_id_key unique (org_id, id),
  add column replaces_payout_id uuid;

alter table public.tutor_payouts
  add constraint tutor_payouts_replaces_fkey
    foreign key (org_id, replaces_payout_id)
    references public.tutor_payouts(org_id, id) on delete restrict,
  add constraint tutor_payouts_replaces_other check (replaces_payout_id is distinct from id);

create unique index tutor_payouts_one_replacement_idx
  on public.tutor_payouts (org_id, replaces_payout_id)
  where replaces_payout_id is not null;

comment on column public.tutor_payouts.replaces_payout_id is
  'A correcting payout names the voided payout it replaces; at most one replacement each.';

create table public.tutor_payout_voids (
  org_id uuid not null references public.orgs(id) on delete restrict,
  payout_id uuid not null,
  reason text not null check (btrim(reason) <> '' and length(reason) <= 1000),
  voided_by_account_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (org_id, payout_id),
  foreign key (org_id, payout_id) references public.tutor_payouts(org_id, id) on delete restrict
);

comment on table public.tutor_payout_voids is
  'TASK-031: a recorded payout that staff marked as wrong. Append-only; the payout itself is kept.';

create trigger tutor_payout_voids_append_only
  before update or delete on public.tutor_payout_voids
  for each row execute function public.reject_billing_history_mutation();
create trigger tutor_payout_voids_no_truncate
  before truncate on public.tutor_payout_voids
  for each statement execute function public.reject_billing_history_mutation();

alter table public.tutor_payout_voids enable row level security;
revoke all on public.tutor_payout_voids from public, anon, authenticated, service_role;
grant select, insert on public.tutor_payout_voids to service_role;

alter table public.tutor_pay_locks
  alter column document_id drop not null,
  add column billing_account_id uuid;

alter table public.tutor_pay_locks
  add constraint tutor_pay_locks_billing_account_fkey
    foreign key (org_id, billing_account_id)
    references public.family_billing_accounts(org_id, id) on delete restrict,
  add constraint tutor_pay_locks_source check (document_id is not null or billing_account_id is not null);

comment on column public.tutor_pay_locks.billing_account_id is
  'The family billing account whose month closed without a lessons bill; null when a document locked it.';

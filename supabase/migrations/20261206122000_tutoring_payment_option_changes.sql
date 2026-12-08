-- Effective-dated payment option switches for a booked classroom (TASK-010).
--
-- tutoring_enrollments.payment_option stays the option the classroom was booked
-- with. Each row here switches it from effective_from (a date in the
-- organization's billing timezone) onwards; the option for a lesson is the
-- latest switch on or before the lesson's billing date, else the booked one.
-- Lesson charges record the option they were made under, so a switch never
-- rewrites a lesson already charged.
--
-- A switch to pay-after carries the paying guardian and the pay-after terms
-- version they accepted (staff record it, REQ-023), as booking does.

create table public.tutoring_payment_option_changes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  enrollment_id uuid not null,
  from_option text not null check (from_option in ('lesson_credit', 'pay_after')),
  to_option text not null check (to_option in ('lesson_credit', 'pay_after')),
  effective_from date not null,
  reason text not null check (btrim(reason) <> '' and length(reason) <= 1000),
  actor_account_id uuid not null,
  operation_key text not null check (length(operation_key) between 8 and 200),
  paying_guardian_account_id uuid,
  accepted_terms_version text
    check (accepted_terms_version is null or btrim(accepted_terms_version) <> ''),
  released_credit_minor bigint not null default 0 check (released_credit_minor >= 0),
  created_at timestamptz not null default now(),
  foreign key (org_id, enrollment_id)
    references public.tutoring_enrollments (org_id, id) on delete restrict,
  foreign key (org_id, actor_account_id)
    references public.accounts (org_id, id) on delete restrict,
  foreign key (org_id, paying_guardian_account_id)
    references public.accounts (org_id, id) on delete restrict,
  check (from_option <> to_option),
  check (to_option <> 'pay_after'
         or (paying_guardian_account_id is not null and accepted_terms_version is not null)),
  -- A retried switch is the same switch.
  unique (org_id, operation_key),
  -- One switch per classroom per day: the option on a date is never ambiguous.
  unique (org_id, enrollment_id, effective_from)
);

create index tutoring_payment_option_changes_enrollment_idx
  on public.tutoring_payment_option_changes (org_id, enrollment_id, effective_from desc);

-- Switches are history: they are never edited or removed.
create function public.guard_tutoring_payment_option_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'payment option changes are append-only' using errcode = '23514';
end;
$$;

create trigger tutoring_payment_option_changes_append_only
  before update or delete on public.tutoring_payment_option_changes
  for each row execute function public.guard_tutoring_payment_option_change();

alter table public.tutoring_payment_option_changes enable row level security;
revoke all on public.tutoring_payment_option_changes from public, anon, authenticated, service_role;
revoke all on function public.guard_tutoring_payment_option_change() from public, anon, authenticated;
grant select, insert on public.tutoring_payment_option_changes to service_role;

-- Settling a verified lesson-credit checkout (TASK-006).
--
-- A verified payment becomes a ledger purchase, then either confirms the held
-- booking and reserves credit for the lessons it covers ('confirmed'), or, when
-- the hold is gone, stays on the family's account as credit for staff and the
-- family to place ('credit_only'). Settlement happens once per attempt; the
-- webhook settles immediately and a sweep retries anything left behind.

alter table public.booking_checkout_attempts
  add column settled_at timestamptz,
  add column settlement_outcome text
    check (settlement_outcome in ('confirmed', 'credit_only')),
  add column enrollment_id uuid,
  add column purchase_posting_id uuid,
  -- Covered lessons the credit could not reserve (for example, credit used elsewhere meanwhile).
  add column unreserved_lesson_count int not null default 0 check (unreserved_lesson_count >= 0),
  add column settlement_attempts int not null default 0 check (settlement_attempts >= 0),
  add column settlement_last_error text,
  add constraint booking_checkout_settled_shape check (
    (settled_at is null and settlement_outcome is null and purchase_posting_id is null
      and enrollment_id is null)
    or (settled_at is not null and payment_verified_at is not null
      and purchase_posting_id is not null and settlement_outcome is not null
      and (settlement_outcome = 'confirmed') = (enrollment_id is not null))
  ),
  add foreign key (org_id, enrollment_id)
    references public.tutoring_enrollments (org_id, id) on delete restrict,
  add foreign key (org_id, purchase_posting_id)
    references public.billing_ledger_postings (org_id, id) on delete restrict;

create index booking_checkout_attempts_unsettled_idx
  on public.booking_checkout_attempts (payment_verified_at)
  where payment_verified_at is not null and settled_at is null;

-- Explicit privileges, like the other billing tables: only the API's service role.
revoke all on public.booking_checkout_attempts from service_role;
grant select, insert, update on public.booking_checkout_attempts to service_role;

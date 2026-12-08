-- Staff record how a family payment exception was resolved (TASK-024, REQ-026).
--
-- A payment that left money unapplied, or a top-up whose lessons could not all
-- be reserved, stays in the staff exception list until staff record the
-- outcome (refunded, kept as credit with the family's agreement, booked
-- another time). The note and actor are also written to billing_audit_events.

alter table public.family_payments
  add column reconciled_at timestamptz,
  add column reconciled_by_account_id uuid,
  add column reconciliation_note text
    check (reconciliation_note is null or (btrim(reconciliation_note) <> '' and length(reconciliation_note) <= 1000)),
  add constraint family_payments_reconciled_by_fkey
    foreign key (org_id, reconciled_by_account_id)
    references public.accounts (org_id, id) on delete restrict,
  add constraint family_payments_reconciliation_complete
    check ((reconciled_at is null) = (reconciled_by_account_id is null)
       and (reconciled_at is null) = (reconciliation_note is null));

create index family_payments_open_exceptions_idx
  on public.family_payments (org_id, paid_at desc)
  where reconciled_at is null
    and status = 'paid'
    and (settled_at is null or unapplied_minor > 0 or unreserved_lesson_count > 0);

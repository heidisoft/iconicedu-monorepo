-- TASK-009 / REQ-025: staff can discard a draft held for month-end review.
-- A discarded draft becomes void without ever taking a number, so numbering
-- stays gapless (REQ-018). Issued, paid and void-after-issue documents keep
-- theirs. A void document has a number exactly when it was issued first.

alter table public.billing_documents
  drop constraint billing_documents_check,
  drop constraint billing_documents_check1,
  drop constraint billing_documents_check7;

alter table public.billing_documents
  add constraint billing_documents_number_when_issued
    check ((number is null) = (issued_at is null)),
  add constraint billing_documents_draft_unissued
    check (status <> 'draft' or issued_at is null),
  add constraint billing_documents_issued_numbered
    check (status not in ('issued', 'paid') or issued_at is not null),
  add constraint billing_documents_issued_due
    check (issued_at is null or due_date is not null or kind = 'credit_note');

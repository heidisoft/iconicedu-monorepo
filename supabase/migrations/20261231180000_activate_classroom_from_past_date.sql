-- ADR-045: a classroom can start billing from a past date.
--
-- billing_start_date stays the first lesson the app charges for. Lessons between it and
-- regular_billing_from are "past lessons": they are billed after the month, or paid from
-- the credit entered at activation, whatever plan the class runs on from then on. Both
-- columns are null for a class that never had past lessons.

alter table public.tutoring_enrollments
  add column regular_billing_from date,
  add column past_lessons_payment text,
  add constraint tutoring_enrollments_past_lessons_check check (
    (regular_billing_from is null and past_lessons_payment is null)
    or (regular_billing_from is not null
        and past_lessons_payment is not null
        and past_lessons_payment in ('bill', 'credit')
        and regular_billing_from > billing_start_date));

comment on column public.tutoring_enrollments.regular_billing_from is
  'ADR-045: when the class begins its own payment option. Lessons from billing_start_date to the day before follow past_lessons_payment.';
comment on column public.tutoring_enrollments.past_lessons_payment is
  'ADR-045: bill puts past lessons on a lessons bill; credit uses the family''s unused credit, then the bill.';

grant update (billing_start_date, regular_billing_from, past_lessons_payment)
  on public.tutoring_enrollments to service_role;

insert into public.audit_actions (action, category, reason_required, visible_to_subjects, record_history, retention)
values ('billing.classroom_past_lessons_added', 'billing', true, false, true, 'financial');

-- The monthly run looks for past lessons still to be charged.
create index tutoring_enrollments_past_lessons_idx
  on public.tutoring_enrollments (org_id, billing_family_id)
  where regular_billing_from is not null;

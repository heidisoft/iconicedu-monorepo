-- Lessons a paid top-up could not reserve credit for (TASK-009, TASK-024).
--
-- A top-up nets the credit available when it is issued. If that credit is
-- spent before the top-up is paid (for example on a lessons bill), the
-- payment no longer covers every lesson on it. Settlement records how many
-- lessons it could not reserve, so staff see it in the payment exceptions
-- instead of the shortfall surfacing later as a surprise catch-up top-up.

alter table public.family_payments
  add column unreserved_lesson_count integer not null default 0
    check (unreserved_lesson_count >= 0);

comment on column public.family_payments.unreserved_lesson_count is
  'Lessons on top-ups this payment paid that settlement could not reserve credit for.';

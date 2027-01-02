-- TASK-041: staff activate monthly billing for a classroom that existed before
-- booking. Activation records a staff-confirmed booking and enrollment for the
-- existing classroom; this adds the confirmation method that records it.

alter table public.tutoring_enrollments
  drop constraint tutoring_enrollments_confirmation_method_check;

alter table public.tutoring_enrollments
  add constraint tutoring_enrollments_confirmation_method_check
    check (confirmation_method in (
      'self_service', 'staff_phone_terms', 'credit_payment', 'staff_external_payment',
      'staff_activation'
    ));

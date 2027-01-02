-- A family whose credit already covers the first purchase confirms a lesson-credit
-- booking without a payment: credit on hand is reserved for the covered lessons.
-- Recorded as its own confirmation method so reports can tell it from a checkout.

alter table public.tutoring_enrollments
  drop constraint tutoring_enrollments_confirmation_method_check;

alter table public.tutoring_enrollments
  add constraint tutoring_enrollments_confirmation_method_check
    check (confirmation_method in (
      'self_service', 'staff_phone_terms', 'credit_payment', 'staff_external_payment',
      'staff_activation', 'credit_on_hand'
    ));

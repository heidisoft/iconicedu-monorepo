-- ADR-026 step 2b: tutors paid in another currency see their earnings in that
-- currency. Lesson charges already carry the pay-currency amount
-- (tutor_pay_local_minor); a covering tutor's pay and a late-cancellation share
-- were stored only in the billing currency, so they gain the same pair. Both
-- columns are null for a tutor paid in the billing currency.

alter table public.lesson_cover_ups
  add column covering_pay_currency text
    check (covering_pay_currency ~ '^[A-Z]{3}$'),
  add column covering_pay_local_minor bigint
    check (covering_pay_local_minor >= 0),
  add constraint lesson_cover_ups_covering_pay_local check (
    (covering_pay_currency is null and covering_pay_local_minor is null)
    or (covering_pay_currency is not null and covering_pay_local_minor is not null
        and covering_pay_minor is not null and covering_pay_currency <> currency)
  );

comment on column public.lesson_cover_ups.covering_pay_local_minor is
  'The covering tutor''s pay in their pay currency (ADR-026); covering_pay_minor is its billing-currency equivalent at the month rate.';

alter table public.tutoring_lesson_changes
  add column tutor_share_pay_currency text
    check (tutor_share_pay_currency ~ '^[A-Z]{3}$'),
  add column tutor_share_local_minor bigint
    check (tutor_share_local_minor >= 0),
  add constraint tutoring_lesson_changes_tutor_share_local check (
    (tutor_share_pay_currency is null and tutor_share_local_minor is null)
    or (tutor_share_pay_currency is not null and tutor_share_local_minor is not null
        and tutor_share_minor is not null
        and tutor_share_pay_currency <> tutor_share_currency)
  );

comment on column public.tutoring_lesson_changes.tutor_share_local_minor is
  'The late-cancellation share in the tutor''s pay currency (ADR-026); tutor_share_minor is its billing-currency equivalent at the month rate.';

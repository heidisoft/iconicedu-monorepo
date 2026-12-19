-- ADR-026 (question 4, decided 2026-12-18): tutors never see what families pay.
-- The per-organization option to show tutors the family price is removed; the
-- tutor's earnings never include it. Staff reports still show it.
alter table public.org_billing_settings
  drop column tutors_see_family_price;

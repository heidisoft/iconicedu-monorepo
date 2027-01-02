-- ADR-043 §2: a tutor asks for one rate for everything they teach, and for different ones
-- by subject or grade. A request with no academy range to check it against is marked for
-- review, and one inside a range that needs no approval is approved by the system.

alter table public.tutor_pay_requests
  alter column hourly_rate_minor drop not null,
  add column lines jsonb not null default '[]'::jsonb
    constraint tutor_pay_requests_lines_array check (jsonb_typeof(lines) = 'array'),
  add column needs_review boolean not null default false,
  add constraint tutor_pay_requests_asks_for_pay
    check (hourly_rate_minor is not null or jsonb_array_length(lines) > 0);

-- As in 20261223100000_tutor_pay_requests.sql, except that an approval may have only lines,
-- and no decider when it needed none.
alter table public.tutor_pay_requests drop constraint tutor_pay_requests_check;
alter table public.tutor_pay_requests
  add constraint tutor_pay_requests_decision check (
    (status in ('pending', 'replaced') and decided_by_account_id is null
      and decision_reason is null and approved_currency is null)
    or (status = 'declined' and decided_by_account_id is not null and decided_at is not null
      and decision_reason is not null and approved_currency is null)
    or (status = 'approved' and decided_at is not null and decision_reason is not null
      and approved_currency is not null and approved_effective_month is not null
      and (approved_hourly_rate_minor is not null or jsonb_array_length(lines) > 0))
  );

comment on column public.tutor_pay_requests.hourly_rate_minor is
  'Per hour for everything the tutor teaches; null when they only asked for the rates in lines.';
comment on column public.tutor_pay_requests.lines is
  'Different rates: [{subjectId, gradeIds (null for every grade), hourlyRateMinor}], per hour.';
comment on column public.tutor_pay_requests.needs_review is
  'The academy had no range in this currency when the tutor asked.';

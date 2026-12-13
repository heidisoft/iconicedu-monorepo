-- New recurring bookings preserve the family-selected wall-clock time through DST.
-- Null values identify legacy holds, whose recurrence remains tutor-timezone anchored.
alter table public.booking_holds
  add column recurrence_weekday text,
  add column recurrence_local_time text,
  add column recurrence_timezone text,
  add constraint booking_holds_recurrence_weekday_check
    check (recurrence_weekday is null or recurrence_weekday in ('MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU')),
  add constraint booking_holds_recurrence_local_time_check
    check (recurrence_local_time is null or recurrence_local_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  add constraint booking_holds_recurrence_timezone_check
    check (recurrence_timezone is null or btrim(recurrence_timezone) <> ''),
  add constraint booking_holds_recurrence_fields_together
    check (
      (recurrence_weekday is null and recurrence_local_time is null and recurrence_timezone is null)
      or
      (recurrence_weekday is not null and recurrence_local_time is not null and recurrence_timezone is not null)
    );

comment on column public.booking_holds.recurrence_timezone is
  'Family-selected IANA timezone that owns the weekly recurrence; null only for legacy holds.';

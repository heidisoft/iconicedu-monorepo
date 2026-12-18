-- ADR-025: one-off extra lessons on a booked weekly class.
--
-- An extra lesson is one more date on the classroom's calendar: a class_session
-- schedule of its own whose weekly rule has a count of 1, so completion,
-- charging, reminders, cancelling and moving treat it like any other lesson.
-- This table records who booked it and makes the booking idempotent.

create table public.tutoring_extra_lessons (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  enrollment_id uuid not null,
  schedule_id uuid not null references public.class_schedules(id) on delete restrict,
  start_at timestamptz not null,
  end_at timestamptz not null,
  booked_by text not null check (booked_by in ('family', 'staff')),
  booked_by_account_id uuid not null,
  -- Credit reserved for it when it was booked; 0 leaves it to the catch-up top-up.
  reserved_minor bigint not null default 0 check (reserved_minor >= 0),
  operation_key text not null,
  created_at timestamptz not null default now(),
  check (end_at > start_at),
  foreign key (org_id, enrollment_id)
    references public.tutoring_enrollments(org_id, id) on delete restrict,
  unique (org_id, operation_key),
  unique (org_id, schedule_id)
);

create index tutoring_extra_lessons_enrollment_idx
  on public.tutoring_extra_lessons (org_id, enrollment_id, start_at);

alter table public.tutoring_extra_lessons enable row level security;
revoke all on public.tutoring_extra_lessons
  from public, anon, authenticated, service_role;
grant select, insert on public.tutoring_extra_lessons to service_role;

comment on table public.tutoring_extra_lessons is
  'ADR-025: one-off extra lessons booked on a weekly class; each is its own one-lesson class_session schedule.';

alter table public.tutoring_rate_bounds
  add column allow_tutor_submission boolean not null default false,
  add column require_staff_approval boolean not null default true;

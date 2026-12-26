-- Staff lesson changes and effective-dated classroom changes (TASK-014,
-- TASK-015, TASK-016, plan §1.2, REQ-019, DEP-006).
--
--   tutoring_lesson_changes      one lesson cancelled (by the family or the
--                                tutor) or replaced by a make-up. The latest
--                                row for a lesson decides its billing: a
--                                cancellation is billed under the policy it
--                                snapshots; a make-up fulfils the original
--                                lesson, which keeps its occurrence key, so the
--                                lesson is charged at most once.
--   tutoring_enrollment_changes  dated tutor, time, subject, pause, resume,
--                                withdrawal and billing-family changes. Lessons
--                                before effective_from keep their tutor, family
--                                and rate; lessons from it are read under the
--                                change.
--
-- Both tables are history: append-only, idempotent by operation key.

create table public.tutoring_lesson_changes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  enrollment_id uuid not null,
  schedule_id uuid not null,
  -- The original lesson's key (its scheduled start before any move).
  occurrence_key timestamptz not null,
  kind text not null check (kind in ('cancellation', 'makeup')),
  cancellation text check (cancellation in ('family_on_time', 'family_late', 'tutor')),
  -- The cutoff and billability rules the cancellation was judged under.
  policy_snapshot jsonb not null default '{}'::jsonb
    check (jsonb_typeof(policy_snapshot) = 'object'),
  scheduled_start_at timestamptz not null,
  scheduled_end_at timestamptz not null,
  replacement_start_at timestamptz,
  replacement_end_at timestamptz,
  -- Lesson credit put back on the lesson when a make-up replaced a released one.
  reserved_again_minor bigint not null default 0 check (reserved_again_minor >= 0),
  reason text not null check (btrim(reason) <> '' and length(reason) <= 1000),
  actor_account_id uuid not null,
  operation_key text not null check (length(operation_key) between 8 and 200),
  created_at timestamptz not null default now(),
  foreign key (org_id, enrollment_id)
    references public.tutoring_enrollments (org_id, id) on delete restrict,
  foreign key (org_id, actor_account_id)
    references public.accounts (org_id, id) on delete restrict,
  check (scheduled_end_at > scheduled_start_at),
  check ((kind = 'cancellation') = (cancellation is not null)),
  check ((kind = 'makeup') = (replacement_start_at is not null and replacement_end_at is not null)),
  check (replacement_end_at is null or replacement_end_at > replacement_start_at),
  unique (org_id, operation_key),
  unique (org_id, id)
);

create index tutoring_lesson_changes_lesson_idx
  on public.tutoring_lesson_changes (org_id, enrollment_id, occurrence_key, created_at desc);

-- One make-up per lesson: a second concurrent request fails instead of
-- creating a second chargeable lesson.
create unique index tutoring_lesson_changes_one_makeup_idx
  on public.tutoring_lesson_changes (org_id, enrollment_id, occurrence_key)
  where kind = 'makeup';

create table public.tutoring_enrollment_changes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  enrollment_id uuid not null,
  kind text not null check (kind in (
    'tutor', 'time', 'subject', 'pause', 'resume', 'withdrawal', 'billing_family'
  )),
  -- A billing-timezone calendar date (YYYY-MM-DD).
  effective_from date not null,
  tutor_profile_id uuid,
  subject_id uuid,
  billing_family_id uuid,
  -- Tutor or subject change: price from the new settings instead of keeping
  -- the classroom's rate (REQ-019).
  apply_new_rate boolean not null default false,
  -- Time change: the new weekly start and end of the first new lesson.
  new_start_at timestamptz,
  new_end_at timestamptz,
  -- Pause: lessons from effective_from until the day before resume_on are cancelled.
  resume_on date,
  -- Withdrawal: refund unused credit or keep it for the family's other classrooms.
  credit_choice text check (credit_choice in ('refund', 'keep')),
  refund_request_id uuid,
  released_credit_minor bigint not null default 0 check (released_credit_minor >= 0),
  released_lesson_count integer not null default 0 check (released_lesson_count >= 0),
  slot_released_on date,
  -- What staff saw and confirmed: affected dates, amounts and credit movements.
  preview jsonb not null default '{}'::jsonb check (jsonb_typeof(preview) = 'object'),
  reason text not null check (btrim(reason) <> '' and length(reason) <= 1000),
  actor_account_id uuid not null,
  operation_key text not null check (length(operation_key) between 8 and 200),
  created_at timestamptz not null default now(),
  foreign key (org_id, enrollment_id)
    references public.tutoring_enrollments (org_id, id) on delete restrict,
  foreign key (org_id, actor_account_id)
    references public.accounts (org_id, id) on delete restrict,
  foreign key (org_id, tutor_profile_id)
    references public.educator_profiles (org_id, profile_id) on delete restrict,
  foreign key (org_id, subject_id)
    references public.org_subject_catalog (org_id, id) on delete restrict,
  foreign key (org_id, billing_family_id)
    references public.families (org_id, id) on delete restrict,
  check (kind <> 'tutor' or tutor_profile_id is not null),
  check (kind <> 'subject' or subject_id is not null),
  check (kind <> 'billing_family' or billing_family_id is not null),
  check (kind <> 'time' or (new_start_at is not null and new_end_at > new_start_at)),
  check (kind <> 'pause' or (resume_on is not null and resume_on > effective_from)),
  check (kind <> 'withdrawal' or credit_choice is not null),
  unique (org_id, operation_key)
);

create index tutoring_enrollment_changes_enrollment_idx
  on public.tutoring_enrollment_changes (org_id, enrollment_id, effective_from);

create trigger tutoring_lesson_changes_append_only
  before update or delete on public.tutoring_lesson_changes
  for each row execute function public.reject_billing_history_mutation();
create trigger tutoring_lesson_changes_no_truncate
  before truncate on public.tutoring_lesson_changes
  for each statement execute function public.reject_billing_history_mutation();
create trigger tutoring_enrollment_changes_append_only
  before update or delete on public.tutoring_enrollment_changes
  for each row execute function public.reject_billing_history_mutation();
create trigger tutoring_enrollment_changes_no_truncate
  before truncate on public.tutoring_enrollment_changes
  for each statement execute function public.reject_billing_history_mutation();

alter table public.tutoring_lesson_changes enable row level security;
alter table public.tutoring_enrollment_changes enable row level security;
revoke all on public.tutoring_lesson_changes from public, anon, authenticated, service_role;
revoke all on public.tutoring_enrollment_changes from public, anon, authenticated, service_role;
grant select, insert on public.tutoring_lesson_changes to service_role;
grant select, insert on public.tutoring_enrollment_changes to service_role;

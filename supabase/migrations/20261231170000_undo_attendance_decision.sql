-- ADR-044: undo an attendance decision for a minute, before billing applies it.
--
-- 1. lesson_billing_resolutions.undone_at: the decision was taken back and every reader
--    skips it, so the one before it (or the answer waiting for approval) counts again.
--    The table stays append-only apart from this one mark, set once and in time.
-- 2. session_attendance_decisions: one save in Completed sessions. It names the
--    resolutions it made and holds what people's answers were before, so undoing puts
--    them back exactly. Append-only.

alter table public.lesson_billing_resolutions
  add column undone_at timestamptz,
  add column undone_by_account_id uuid,
  add constraint lesson_billing_resolutions_undone_check
    check ((undone_at is null) = (undone_by_account_id is null));

comment on column public.lesson_billing_resolutions.undone_at is
  'Taken back within a minute, before billing applied it. Readers must skip these rows.';

create function public.guard_lesson_resolution_history()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE'
     and old.undone_at is null
     and new.undone_at is not null
     and old.created_at > now() - interval '1 minute'
     and to_jsonb(new) - array['undone_at', 'undone_by_account_id']
       = to_jsonb(old) - array['undone_at', 'undone_by_account_id'] then
    return new;
  end if;
  raise exception 'Lesson decisions are append-only; one can only be undone, within a minute'
    using errcode = '42501';
end;
$$;

revoke all on function public.guard_lesson_resolution_history() from public, anon, authenticated;

drop trigger lesson_billing_resolutions_append_only on public.lesson_billing_resolutions;
create trigger lesson_billing_resolutions_append_only
  before update or delete on public.lesson_billing_resolutions
  for each row execute function public.guard_lesson_resolution_history();

grant update (undone_at, undone_by_account_id)
  on public.lesson_billing_resolutions to service_role;

create table public.session_attendance_decisions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  schedule_id uuid not null,
  occurrence_key timestamptz not null,
  resolution_ids uuid[] not null check (cardinality(resolution_ids) > 0),
  completions jsonb not null check (jsonb_typeof(completions) = 'array'),
  decided_by_account_id uuid not null,
  created_at timestamptz not null default now()
);

create index session_attendance_decisions_session_idx
  on public.session_attendance_decisions (org_id, schedule_id, occurrence_key, created_at desc);

comment on table public.session_attendance_decisions is
  'One attendance decision for a session, and what its answers were before. Append-only.';
comment on column public.session_attendance_decisions.completions is
  'The answers this decision changed: id, changedAt, and before (the values to put back).';

create trigger session_attendance_decisions_append_only
  before update or delete on public.session_attendance_decisions
  for each row execute function public.reject_billing_history_mutation();
create trigger session_attendance_decisions_no_truncate
  before truncate on public.session_attendance_decisions
  for each statement execute function public.reject_billing_history_mutation();

alter table public.session_attendance_decisions enable row level security;
revoke all on public.session_attendance_decisions from public, anon, authenticated, service_role;
grant select, insert on public.session_attendance_decisions to service_role;

insert into public.audit_actions (action, category, visible_to_subjects, record_history, retention)
select 'billing.lesson_outcome_undone', category, visible_to_subjects, record_history, retention
  from public.audit_actions where action = 'billing.lesson_outcome_resolved';

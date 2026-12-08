-- Classroom provisioning becomes a leased work queue, like the other dispatch
-- workers: a cron-driven Edge Function calls apps/api, which claims due
-- enrollments with `claim_classroom_provisioning`, provisions each one, and
-- either marks it provisioned or schedules the next attempt with backoff.
-- The same claim, for a single enrollment, guards the synchronous attempt made
-- when a family confirms, so two workers never provision one enrollment at once.

alter table public.tutoring_enrollments
  add column provisioning_next_attempt_at timestamptz not null default now(),
  add column provisioning_lease_owner text,
  add column provisioning_lease_expires_at timestamptz;

drop index public.tutoring_enrollments_pending_provisioning_idx;

create index tutoring_enrollments_provisioning_due_idx
  on public.tutoring_enrollments (provisioning_next_attempt_at, created_at)
  where provisioning_status = 'pending';

grant update (provisioning_next_attempt_at, provisioning_lease_owner, provisioning_lease_expires_at)
  on public.tutoring_enrollments to service_role;

-- Claims due pending enrollments (batch mode), or one named enrollment whatever
-- its next attempt time (single mode, for confirmation and staff retry). An
-- unexpired lease always wins, so a claim never overlaps another worker's.
create function public.claim_classroom_provisioning(
  p_limit integer,
  p_lease_owner text,
  p_lease_seconds integer,
  p_org_id uuid default null,
  p_enrollment_id uuid default null
)
returns table (org_id uuid, enrollment_id uuid, attempts integer)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(btrim(p_lease_owner), '') = '' then
    raise exception 'p_lease_owner is required' using errcode = '22023';
  end if;
  if (p_enrollment_id is null) <> (p_org_id is null) then
    raise exception 'p_org_id and p_enrollment_id go together' using errcode = '22023';
  end if;

  return query
  with due as (
    select enrollment.id
      from public.tutoring_enrollments enrollment
     where enrollment.provisioning_status = 'pending'
       and (
         (p_enrollment_id is null and enrollment.provisioning_next_attempt_at <= now())
         or (enrollment.id = p_enrollment_id and enrollment.org_id = p_org_id)
       )
       and (enrollment.provisioning_lease_expires_at is null
            or enrollment.provisioning_lease_expires_at <= now())
     order by enrollment.provisioning_next_attempt_at, enrollment.created_at
     limit greatest(1, least(coalesce(p_limit, 20), 100))
     for update skip locked
  )
  update public.tutoring_enrollments enrollment
     set provisioning_lease_owner = p_lease_owner,
         provisioning_lease_expires_at =
           now() + make_interval(secs => greatest(30, least(coalesce(p_lease_seconds, 300), 900)))
    from due
   where enrollment.id = due.id
  returning enrollment.org_id, enrollment.id, enrollment.provisioning_attempts;
end;
$$;

revoke all on function public.claim_classroom_provisioning(integer, text, integer, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.claim_classroom_provisioning(integer, text, integer, uuid, uuid)
  to service_role;

-- ─── Cron: provision confirmed bookings every minute ───────────────────────
-- Re-declares the deployment's cron set with the new worker added; every
-- existing job is kept as it was.

create or replace function public.configure_edge_function_cron(p_project_url text)
returns void
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_project_url text;
  v_job record;
begin
  v_project_url := trim(coalesce(p_project_url, ''));

  if v_project_url = '' then
    raise exception 'p_project_url is required';
  end if;

  v_project_url := regexp_replace(v_project_url, '/+$', '');

  perform cron.unschedule(existing.jobid)
  from cron.job existing
  where existing.jobname in (
    'edge-function-reminders-reconcile-dispatch',
    'edge-function-activity-worker-dispatch',
    'edge-function-activity-projector-dispatch',
    'edge-function-notifications-dispatch'
  );

  for v_job in
    select *
    from (
      values
        (
          'edge-function-events-dispatch',
          '* * * * *',
          v_project_url || '/functions/v1/events-dispatch'
        ),
        (
          'edge-function-reminders-dispatch',
          '* * * * *',
          v_project_url || '/functions/v1/reminders-dispatch'
        ),
        (
          'edge-function-session-completions-dispatch',
          '* * * * *',
          v_project_url || '/functions/v1/session-completions-dispatch'
        ),
        (
          'edge-function-push-notifications-dispatch',
          '* * * * *',
          v_project_url || '/functions/v1/push-notifications-dispatch'
        ),
        (
          'edge-function-schedule-reconciliation-dispatch',
          '* * * * *',
          v_project_url || '/functions/v1/schedule-reconciliation-dispatch'
        ),
        (
          'edge-function-channel-read-state-repair',
          '0 3 * * *',
          v_project_url || '/functions/v1/channel-read-state-repair'
        ),
        (
          'edge-function-scheduled-messages-dispatch',
          '* * * * *',
          v_project_url || '/functions/v1/scheduled-messages-dispatch'
        ),
        (
          'edge-function-classroom-provisioning-dispatch',
          '* * * * *',
          v_project_url || '/functions/v1/classroom-provisioning-dispatch'
        )
    ) as jobs(job_name, cron_schedule, target_url)
  loop
    perform cron.unschedule(existing.jobid)
    from cron.job existing
    where existing.jobname = v_job.job_name;

    perform cron.schedule(
      v_job.job_name,
      v_job.cron_schedule,
      format(
        $sql$
          select net.http_post(
            url := %L,
            body := '{}'::jsonb
          ) as request_id;
        $sql$,
        v_job.target_url
      )
    );
  end loop;
end;
$function$;

comment on function public.configure_edge_function_cron(text) is
  'Schedules independent event, reminder, completion-check, push-delivery, schedule-reconciliation, scheduled-message-send, classroom-provisioning and maintenance workers.';

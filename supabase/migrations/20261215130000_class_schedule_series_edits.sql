-- Google-Calendar-style series edits: "This and following" and "All events",
-- for moving and for cancelling.
--
-- 1. Carrying a one-off change or cancellation over to a rewritten series is not
--    news. The rewrites below store those rows again, and each insert used to
--    announce "class cancelled" or "class rescheduled" to the family once more.
--    The rewriting functions turn `app.carrying_schedule_changes` on while they
--    write, and the announcing triggers stay quiet while it is on.
-- 2. update_class_schedule_series: the existing in-place rewrite, quiet as above.
-- 3. split_class_schedule_series: the existing split, plus what the new series
--    keeps from the old one (cancelled and moved sessions, remaining count).
-- 4. end_class_schedule_series: "cancel this and following".

create or replace function public.enqueue_session_cancel_event_outbox()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.deleted_at is not null then
    return new;
  end if;

  if current_setting('app.carrying_schedule_changes', true) = 'on' then
    return new;
  end if;

  if new.occurrence_key < timezone('utc', now()) then
    return new;
  end if;

  perform public.enqueue_event_outbox(
    new.org_id,
    'session_cancel',
    'session_cancel:' || new.id::text,
    jsonb_build_object('exceptionId', new.id),
    'class_schedule_recurrence_exceptions',
    new.id,
    'session_cancel',
    null,
    timezone('utc', now()),
    new.created_by,
    new.updated_by
  );

  return new;
end;
$$;

create or replace function public.enqueue_session_reschedule_event_outbox()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.deleted_at is not null then
    return new;
  end if;

  if current_setting('app.carrying_schedule_changes', true) = 'on' then
    return new;
  end if;

  if new.occurrence_key < timezone('utc', now()) then
    return new;
  end if;

  perform public.enqueue_event_outbox(
    new.org_id,
    'session_reschedule',
    'session_reschedule:' || new.id::text,
    jsonb_build_object('overrideId', new.id),
    'class_schedule_recurrence_overrides',
    new.id,
    'session_reschedule',
    null,
    timezone('utc', now()),
    new.created_by,
    new.updated_by
  );

  return new;
end;
$$;

-- "All events" and a split at the first session: the existing in-place rewrite.
create or replace function public.update_class_schedule_series(
  p_org_id uuid,
  p_schedule_id uuid,
  p_recurrence_id uuid,
  p_new_start_at timestamptz,
  p_new_end_at timestamptz,
  p_new_timezone text,
  p_new_byday public.rrule_byday[],
  p_kept_exceptions jsonb,
  p_kept_overrides jsonb,
  p_actor_profile_id uuid,
  p_now timestamptz default now()
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform set_config('app.carrying_schedule_changes', 'on', true);
  perform public.update_class_schedule_recurrence_rule(
    p_org_id, p_schedule_id, p_recurrence_id, p_new_start_at, p_new_end_at,
    p_new_timezone, p_new_byday, p_kept_exceptions, p_kept_overrides,
    p_actor_profile_id, p_now
  );
  perform set_config('app.carrying_schedule_changes', 'off', true);
end;
$$;

revoke all on function public.update_class_schedule_series(uuid, uuid, uuid, timestamptz, timestamptz, text, public.rrule_byday[], jsonb, jsonb, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.update_class_schedule_series(uuid, uuid, uuid, timestamptz, timestamptz, text, public.rrule_byday[], jsonb, jsonb, uuid, timestamptz) to service_role;

-- The caller (SchedulesService.splitRecurringSeries) works out which changes are
-- carried and their keys on the new series; see series-edit.ts.
create or replace function public.split_class_schedule_series(
  p_org_id uuid,
  p_schedule_id uuid,
  p_old_until timestamptz,
  p_kept_exceptions jsonb,
  p_kept_overrides jsonb,
  p_new_start_at timestamptz,
  p_new_end_at timestamptz,
  p_new_timezone text,
  p_new_byday public.rrule_byday[],
  p_new_count integer,
  p_new_exceptions jsonb,
  p_new_overrides jsonb,
  p_actor_profile_id uuid,
  p_now timestamptz default now()
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new_schedule_id uuid;
  v_new_recurrence_id uuid;
begin
  perform set_config('app.carrying_schedule_changes', 'on', true);

  v_new_schedule_id := public.split_class_schedule_recurrence(
    p_org_id, p_schedule_id, p_old_until, p_kept_exceptions, p_kept_overrides,
    p_new_start_at, p_new_end_at, p_new_timezone, p_new_byday,
    p_actor_profile_id, p_now
  );

  update public.class_schedule_recurrence
     set count = p_new_count
   where org_id = p_org_id
     and schedule_id = v_new_schedule_id
  returning id into v_new_recurrence_id;

  insert into public.class_schedule_recurrence_exceptions (
    id, org_id, recurrence_id, occurrence_key, reason, suppress_notifications,
    created_at, created_by, updated_at, updated_by
  )
  select
    gen_random_uuid(), p_org_id, v_new_recurrence_id,
    (e->>'occurrenceKey')::timestamptz, e->>'reason',
    coalesce((e->>'suppressNotifications')::boolean, false),
    p_now, p_actor_profile_id, p_now, p_actor_profile_id
  from jsonb_array_elements(coalesce(p_new_exceptions, '[]'::jsonb)) as e;

  insert into public.class_schedule_recurrence_overrides (
    id, org_id, recurrence_id, occurrence_key, patch, suppress_notifications,
    created_at, created_by, updated_at, updated_by
  )
  select
    gen_random_uuid(), p_org_id, v_new_recurrence_id,
    (o->>'occurrenceKey')::timestamptz, o->'patch',
    coalesce((o->>'suppressNotifications')::boolean, false),
    p_now, p_actor_profile_id, p_now, p_actor_profile_id
  from jsonb_array_elements(coalesce(p_new_overrides, '[]'::jsonb)) as o;

  perform set_config('app.carrying_schedule_changes', 'off', true);
  return v_new_schedule_id;
end;
$$;

revoke all on function public.split_class_schedule_series(uuid, uuid, timestamptz, jsonb, jsonb, timestamptz, timestamptz, text, public.rrule_byday[], integer, jsonb, jsonb, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.split_class_schedule_series(uuid, uuid, timestamptz, jsonb, jsonb, timestamptz, timestamptz, text, public.rrule_byday[], integer, jsonb, jsonb, uuid, timestamptz) to service_role;

-- Ends a series: no session from p_from on. One-off changes from then on go with
-- it, otherwise a cancelled session past the end would still show as cancelled.
create or replace function public.end_class_schedule_series(
  p_org_id uuid,
  p_schedule_id uuid,
  p_until timestamptz,
  p_from timestamptz,
  p_actor_profile_id uuid,
  p_now timestamptz default now()
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_recurrence_id uuid;
begin
  update public.class_schedule_recurrence
     set until = p_until,
         updated_at = p_now,
         updated_by = p_actor_profile_id
   where org_id = p_org_id
     and schedule_id = p_schedule_id
     and deleted_at is null
  returning id into v_recurrence_id;

  if v_recurrence_id is null then
    raise exception 'schedule % has no active recurrence to end', p_schedule_id;
  end if;

  delete from public.class_schedule_recurrence_exceptions
   where org_id = p_org_id
     and recurrence_id = v_recurrence_id
     and occurrence_key >= p_from;

  delete from public.class_schedule_recurrence_overrides
   where org_id = p_org_id
     and recurrence_id = v_recurrence_id
     and occurrence_key >= p_from;
end;
$$;

revoke all on function public.end_class_schedule_series(uuid, uuid, timestamptz, timestamptz, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.end_class_schedule_series(uuid, uuid, timestamptz, timestamptz, uuid, timestamptz) to service_role;

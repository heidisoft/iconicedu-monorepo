-- Completion expiry is owned by run_class_session_completion_expiry_sweep.
-- The legacy cleanup referenced a removed table after updating feed rows, so
-- each failed transaction rewrote the same unread rows on the next dispatch.
-- Keep the existing RPC signature and result for rolling API deployments.
create or replace function public.run_stale_activity_cleanup(
  p_now timestamptz default now(),
  p_age interval default interval '7 days'
)
returns table (
  notifications_marked_read integer,
  completion_votes_marked_completed integer,
  sessions_marked_completed integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cutoff timestamptz := p_now - p_age;
  v_notifications integer;
begin
  if p_age <= interval '0 seconds' then
    raise exception 'p_age must be positive';
  end if;

  update public.activity_feed_items afi
     set is_read = true,
         read_at = p_now,
         updated_at = p_now,
         metadata = coalesce(afi.metadata, '{}'::jsonb) || jsonb_build_object(
           'systemMarkedRead', jsonb_build_object(
             'at', p_now,
             'reason', 'older_than_7_days',
             'cutoff', v_cutoff
           )
         )
   where afi.deleted_at is null
     and afi.is_read is distinct from true
     and afi.read_at is null
     and afi.occurred_at < v_cutoff;
  get diagnostics v_notifications = row_count;

  return query select v_notifications, 0, 0;
end;
$$;

revoke all on function public.run_stale_activity_cleanup(timestamptz, interval)
  from public, anon, authenticated;
grant execute on function public.run_stale_activity_cleanup(timestamptz, interval)
  to service_role;

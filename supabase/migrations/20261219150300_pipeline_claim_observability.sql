-- Capture the previous state at the atomic claim boundary. Transition tables
-- avoid per-job log rows and preserve the existing claim RPC contracts.
create function public.log_event_pipeline_claims()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_claim record;
begin
  for v_claim in
    select n.job_kind, o.status as prior_status, count(*) as claimed_count
    from old_jobs o join new_jobs n using (id)
    where n.status = 'leased'
      and (o.status is distinct from n.status
        or o.lease_until is distinct from n.lease_until
        or o.lease_owner is distinct from n.lease_owner)
    group by n.job_kind, o.status
  loop
    raise log 'pipeline_claim: %', pg_catalog.jsonb_build_object(
      'job_kind', v_claim.job_kind,
      'prior_status', v_claim.prior_status,
      'claimed_count', v_claim.claimed_count,
      'expired_lease_count', case when v_claim.prior_status = 'leased' then v_claim.claimed_count else 0 end
    );
  end loop;
  return null;
end;
$$;

revoke all on function public.log_event_pipeline_claims() from public, anon, authenticated;
grant execute on function public.log_event_pipeline_claims() to service_role;

create trigger log_event_pipeline_claims
after update on public.event_pipeline_jobs
referencing old table as old_jobs new table as new_jobs
for each statement execute function public.log_event_pipeline_claims();

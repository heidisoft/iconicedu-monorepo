create function public.admin_job_storage_totals(p_org_id uuid)
returns table(job_key text, total_records bigint, row_bytes bigint)
language sql
stable
set search_path = ''
as $$
  select j.job_kind::text, count(*), sum(pg_catalog.pg_column_size(j)::bigint)
    from public.event_pipeline_jobs j
   where j.org_id = p_org_id and j.deleted_at is null
   group by j.job_kind
  union all
  select j.job_type::text, count(*), sum(pg_catalog.pg_column_size(j)::bigint)
    from public.reminder_jobs j
   where j.org_id = p_org_id and j.deleted_at is null
   group by j.job_type
$$;

revoke all on function public.admin_job_storage_totals(uuid) from public, anon, authenticated;
grant execute on function public.admin_job_storage_totals(uuid) to service_role;

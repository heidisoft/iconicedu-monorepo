-- Preserve the existing retention result and predicates. Emit the actual batch
-- count and duration at the private helper boundary without adding log rows.
create or replace function public.purge_rows_in_batches(
  p_table regclass,
  p_predicate text,
  p_batch_size integer,
  p_max_batches integer
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted bigint := 0;
  v_batch bigint;
  v_iterations integer := 0;
  v_started timestamptz := clock_timestamp();
begin
  loop
    execute format(
      'with doomed as (
         select ctid from %1$s where %2$s limit %3$s for update skip locked
       )
       delete from %1$s t using doomed where t.ctid = doomed.ctid',
      p_table, p_predicate, p_batch_size
    );
    get diagnostics v_batch = row_count;
    v_deleted := v_deleted + v_batch;
    v_iterations := v_iterations + 1;
    exit when v_batch < p_batch_size or v_iterations >= p_max_batches;
  end loop;
  raise log 'pipeline_retention_batch: %', jsonb_build_object(
    'table', p_table::text,
    'rows_deleted', v_deleted,
    'batches', v_iterations,
    'ceiling_reached', v_iterations >= p_max_batches and v_batch >= p_batch_size,
    'elapsed_ms', round(extract(epoch from clock_timestamp() - v_started) * 1000)
  );
  return v_deleted;
end;
$$;

revoke all on function public.purge_rows_in_batches(regclass, text, integer, integer)
  from public, anon, authenticated, service_role;

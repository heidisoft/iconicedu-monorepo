-- ADR-031 §7: an organization may keep its audit log longer, never shorter.
--
-- Each action's retention class sets the minimum (security 2 years, everything else
-- 7 years). An organization can ask for at least 7, 10 or 15 years for all of its
-- events; the purge keeps an event until both have passed.

create table public.org_audit_settings (
  org_id uuid primary key references public.orgs(id) on delete cascade,
  -- Null: the minimums. Otherwise the years every event is kept, at least.
  keep_years integer check (keep_years in (7, 10, 15)),
  updated_at timestamptz not null default now(),
  updated_by_account_id uuid
);

comment on table public.org_audit_settings is
  'ADR-031: how long an organization keeps its audit log beyond the minimums. Read only through the API.';

alter table public.org_audit_settings enable row level security;
revoke all on public.org_audit_settings from public, anon, authenticated;
grant select, insert, update on public.org_audit_settings to service_role;

insert into public.audit_actions (action, category, reason_required, visible_to_subjects, record_history, retention)
values ('audit.retention_changed', 'access', false, false, false, 'standard');

create or replace function public.purge_expired_audit_events()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  perform set_config('app.audit_maintenance', 'on', true);
  delete from public.audit_events e
   using public.audit_actions a
   where a.action = e.action
     and e.occurred_at < now() - make_interval(years => greatest(
       case a.retention when 'security' then 2 else 7 end,
       coalesce((select s.keep_years from public.org_audit_settings s
                  where s.org_id = e.org_id), 0)));
  get diagnostics v_count = row_count;
  perform set_config('app.audit_maintenance', '', true);
  return v_count;
end;
$$;
revoke all on function public.purge_expired_audit_events() from public, anon, authenticated;

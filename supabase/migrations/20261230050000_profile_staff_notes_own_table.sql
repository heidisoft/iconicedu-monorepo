-- Staff's notes about a person live in their own table, and members read profiles whole again.
--
-- 20261230030000 kept notes_internal and lead_source from members by revoking the table-wide
-- privilege on profiles and granting every other column back. That also made `select *` on
-- profiles fail for every signed-in reader ("permission denied for table profiles"),
-- including PostgREST's `select=*` and embedded `profiles(*)`, which apps/api and the web's
-- remaining reads use through the reader's own session. It also meant any column added later
-- stayed unreadable until someone granted it.
--
-- Neither app reads the two columns, and no profile holds a value in them, so they move to
-- profile_staff_notes, which only the service role (apps/api) can reach, and profiles gets
-- its table-wide privileges back.

create table public.profile_staff_notes (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  org_id uuid not null references public.orgs(id) on delete cascade,
  notes_internal text,
  lead_source text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.profile_staff_notes is
  'Staff-only notes about a person: what staff wrote and how they found the academy. Read and written only by apps/api with the service role.';

alter table public.profile_staff_notes enable row level security;
revoke all on public.profile_staff_notes from public, anon, authenticated;
grant select, insert, update, delete on public.profile_staff_notes to service_role;

insert into public.profile_staff_notes (profile_id, org_id, notes_internal, lead_source)
select id, org_id, notes_internal, lead_source
  from public.profiles
 where notes_internal is not null or lead_source is not null;

alter table public.profiles
  drop column notes_internal,
  drop column lead_source;

-- As before 20261230030000. Rows are still limited by the profiles policies.
grant select, insert, update on public.profiles to authenticated;

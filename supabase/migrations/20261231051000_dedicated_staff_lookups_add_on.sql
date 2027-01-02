-- ADR-040 §8, continued: who looks after a family, classroom or tutor. While the
-- Dedicated staff & teams add-on is off these find nobody, so notices go to every
-- member of staff who may act (as when nobody is assigned), and support requests have
-- no family owner. Leads and teams are kept.

alter function public.dedicated_staff(uuid, uuid, uuid[])
  rename to dedicated_staff_core;
create function public.dedicated_staff(
  _org_id uuid,
  _learning_space_id uuid,
  _family_ids uuid[]
)
returns table (staff_profile_id uuid, role text, learning_space_id uuid, family_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select * from public.dedicated_staff_core(_org_id, _learning_space_id, _family_ids)
   where public.org_has_add_on(_org_id, 'dedicated_staff');
$$;

alter function public.tutor_home_staff(uuid, uuid)
  rename to tutor_home_staff_core;
create function public.tutor_home_staff(_org_id uuid, _tutor_profile_id uuid)
returns table (staff_profile_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select * from public.tutor_home_staff_core(_org_id, _tutor_profile_id)
   where public.org_has_add_on(_org_id, 'dedicated_staff');
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'dedicated_staff(uuid, uuid, uuid[])',
    'dedicated_staff_core(uuid, uuid, uuid[])',
    'tutor_home_staff(uuid, uuid)',
    'tutor_home_staff_core(uuid, uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
    execute format('grant execute on function public.%s to service_role', fn);
  end loop;
end;
$$;

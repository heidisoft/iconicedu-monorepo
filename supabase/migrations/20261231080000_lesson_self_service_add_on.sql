-- ADR-042 §5: families and tutors changing their own lessons is an add-on.
--
-- It has two switches of its own, Families and Tutors, so an add-on gains `options`: a
-- small object of named switches. A switch that isn't named is on, so an add-on starts
-- with everything it has. Staff are never affected.

alter table public.org_add_ons
  add column options jsonb not null default '{}'::jsonb,
  add constraint org_add_ons_options_object check (jsonb_typeof(options) = 'object'),
  drop constraint org_add_ons_add_on_check,
  add constraint org_add_ons_add_on_check
    check (add_on in ('tutor_gifts', 'dedicated_staff', 'assessments',
                      'community_channels', 'parent_referrals', 'lesson_self_service'));

-- Organizations with monthly billing enrollments have these changes today: they keep them.
insert into public.org_add_ons (org_id, add_on, enabled)
select org.id, 'lesson_self_service', true
  from public.orgs org
 where exists (select 1 from public.tutoring_enrollments enrollment where enrollment.org_id = org.id)
on conflict do nothing;

-- Whether one role ('families' or 'tutors') changes its own lessons.
create function public.lesson_self_service_for(_org_id uuid, _role text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select enabled and coalesce((options ->> _role)::boolean, true)
       from public.org_add_ons
      where org_id = _org_id and add_on = 'lesson_self_service'),
    false
  );
$$;

revoke all on function public.lesson_self_service_for(uuid, text)
  from public, anon, authenticated;
grant execute on function public.lesson_self_service_for(uuid, text) to service_role;

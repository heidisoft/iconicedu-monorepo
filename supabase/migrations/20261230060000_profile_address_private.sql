-- A person's city and postal code are for them, the guardians who edit their profile, and
-- staff through apps/api, not for every member of the academy (product decision 2026-12-25).
--
-- Members read each other's profiles whole (20261230050000), so the two columns move to
-- profile_private_details. Rows there are readable by the person and by a guardian who may
-- edit the child's profile (can_edit_family_profile); apps/api uses the service role for
-- staff. Writes go through save_profile_settings or apps/api, never straight from an app.
-- Region and country stay on profiles; they are coarse enough to show beside a name.

create table public.profile_private_details (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  org_id uuid not null references public.orgs(id) on delete cascade,
  city text,
  postal_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

comment on table public.profile_private_details is
  'A person''s city and postal code: readable by them and by guardians who may edit their profile; staff read it through apps/api.';

alter table public.profile_private_details enable row level security;
revoke all on public.profile_private_details from public, anon, authenticated;
grant select on public.profile_private_details to authenticated;
grant select, insert, update, delete on public.profile_private_details to service_role;

create policy "private details for the person and their guardians"
  on public.profile_private_details
  for select
  to authenticated
  using (public.can_edit_family_profile(profile_id));

-- Changes show in the person's history, as edits to profiles do.
create trigger profile_private_details_change_history
  after insert or update or delete on public.profile_private_details
  for each row execute function public.record_profile_change();

insert into public.profile_private_details (profile_id, org_id, city, postal_code)
select id, org_id, city, postal_code
  from public.profiles
 where city is not null or postal_code is not null;

-- As in 20261126190000_profile_section_updates.sql, with city and postal code kept in
-- profile_private_details. The answer still carries them, so callers see no change.
create or replace function public.save_profile_settings(target_id uuid, changes jsonb, actor_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  p public.profiles;
  d public.profile_private_details;
begin
  select * into p from public.profiles where id = target_id for update;
  if not public.can_edit_family_profile_as(target_id, actor_id) then raise exception 'Access denied' using errcode = '42501'; end if;
  -- Existing audit stamp triggers reset updated_by for service sessions. Carry the
  -- API-verified actor in transaction-local context for the history trigger.
  perform set_config('app.profile_actor_account_id', actor_id::text, true);
  -- Only this fixed presentation allowlist can be written. No role/status/account changes.
  update public.profiles set
    first_name = case when changes ? 'first_name' then changes->>'first_name' else p.first_name end, last_name = case when changes ? 'last_name' then changes->>'last_name' else p.last_name end, display_name = case when changes ? 'display_name' then changes->>'display_name' else p.display_name end,
    ui_theme_key = case when changes ? 'ui_theme_key' then changes->>'ui_theme_key' else p.ui_theme_key end, timezone = case when changes ? 'timezone' then changes->>'timezone' else p.timezone end, locale = case when changes ? 'locale' then changes->>'locale' else p.locale end,
    hide_role = case when changes ? 'hide_role' then (changes->>'hide_role')::boolean else p.hide_role end, hide_status = case when changes ? 'hide_status' then (changes->>'hide_status')::boolean else p.hide_status end,
    region = case when changes ? 'region' then changes->>'region' else p.region end,
    country_code = case when changes ? 'country_code' then changes->>'country_code' else p.country_code end,
    country_name = case when changes ? 'country_name' then changes->>'country_name' else p.country_name end,
    languages_spoken = case when changes ? 'languages_spoken' then array(select jsonb_array_elements_text(changes->'languages_spoken')) else p.languages_spoken end,
    bio = case when changes ? 'bio' then changes->>'bio' else p.bio end,
    avatar_url = coalesce(changes->>'avatar_url', p.avatar_url),
    avatar_source = coalesce((changes->>'avatar_source')::public.avatar_source, p.avatar_source),
    avatar_updated_at = case when changes ? 'avatar_url' then now() else p.avatar_updated_at end,
    updated_at = now(), updated_by = actor_id
  where id = target_id returning * into p;
  if changes ? 'city' or changes ? 'postal_code' then
    insert into public.profile_private_details as cur (profile_id, org_id, city, postal_code, updated_by)
    values (target_id, p.org_id, changes->>'city', changes->>'postal_code', actor_id)
    on conflict (profile_id) do update set
      city = case when changes ? 'city' then excluded.city else cur.city end,
      postal_code = case when changes ? 'postal_code' then excluded.postal_code else cur.postal_code end,
      updated_at = now(), updated_by = actor_id;
  end if;
  select * into d from public.profile_private_details where profile_id = target_id;
  if changes ? 'birth_year' or changes ? 'grade_level' then
    if p.kind <> 'child' then raise exception 'Not a child profile' using errcode = '42501'; end if;
    if changes ? 'birth_year' then
      update public.child_profiles set birth_year = (changes->>'birth_year')::integer, updated_at = now(), updated_by = actor_id where profile_id = target_id;
    end if;
    if changes ? 'grade_level' then
      delete from public.child_profile_grade_level where profile_id = target_id;
      insert into public.child_profile_grade_level(org_id, profile_id, grade_id, grade_label, created_by, updated_by)
      values (p.org_id, target_id, changes->>'grade_level', changes->>'grade_level', actor_id, actor_id);
    end if;
  end if;
  return to_jsonb(p) || jsonb_build_object('city', d.city, 'postal_code', d.postal_code);
end $$;

-- As in 20261214130000_accounts_per_workspace.sql; the profile it returns still carries
-- city and postal code for the person and their guardians.
CREATE OR REPLACE FUNCTION public.get_profile_settings(target_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p public.profiles;
begin
  select * into p from public.profiles where id = target_id and deleted_at is null;
  if not found or not public.is_org_member(p.org_id) or not (
    p.account_id = any(public.current_account_ids()) or exists (
      select 1 from public.family_links fl where fl.child_account_id = p.account_id
      and fl.guardian_account_id = any(public.current_account_ids()) and fl.org_id = p.org_id and fl.deleted_at is null
    )
  ) then raise exception 'Access denied' using errcode = '42501'; end if;
  return jsonb_build_object(
    'profile', to_jsonb(p) || coalesce((
      select jsonb_build_object('city', d.city, 'postal_code', d.postal_code)
        from public.profile_private_details d where d.profile_id = p.id
    ), jsonb_build_object('city', null, 'postal_code', null)),
    'childAccount', case when p.kind = 'child' then (select jsonb_build_object('email', a.email, 'hasAuthAccount', a.auth_user_id is not null) from public.accounts a where a.id = p.account_id and a.org_id = p.org_id and a.deleted_at is null) end,
    'canEdit', public.can_edit_family_profile(target_id),
    'childDetails', (select to_jsonb(c) from public.child_profiles c where c.profile_id = p.id and c.deleted_at is null),
    'gradeLevel', (select g.grade_id from public.child_profile_grade_level g where g.profile_id = p.id and g.deleted_at is null limit 1),
    'canInvite', p.kind = 'child' and exists (select 1 from public.family_links fl where fl.child_account_id = p.account_id and fl.org_id = p.org_id and fl.guardian_account_id = any(public.current_account_ids()) and fl.deleted_at is null and (fl.permissions_scope is null or 'manage_children' = any(fl.permissions_scope))),
    'canRemove', p.kind = 'child' and exists (
      select 1 from public.family_links fl where fl.child_account_id = p.account_id
      and fl.org_id = p.org_id and fl.guardian_account_id = any(public.current_account_ids())
      and fl.deleted_at is null and (fl.permissions_scope is null or 'manage_children' = any(fl.permissions_scope))
    ),
    'removalBlocked',
      exists (select 1 from public.class_schedule_participants where profile_id = p.id and deleted_at is null)
      or exists (select 1 from public.learning_space_participants where profile_id = p.id and deleted_at is null)
      or exists (select 1 from public.family_links where child_account_id = p.account_id and org_id = p.org_id and guardian_account_id <> all(public.current_account_ids()) and deleted_at is null)
  );
end $function$;

alter table public.profiles
  drop column city,
  drop column postal_code;

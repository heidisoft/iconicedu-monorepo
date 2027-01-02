-- New families and waiting questions (ADR-029 §9).
--
-- * Work that was waiting before a family had staff becomes theirs: when someone is
--   assigned, and when a parent or child joins a family that already has staff.
-- * An organization can choose a lead for new families. Without one they need a lead.

-- Gives a family's unowned open questions to whoever would own a new one. A confidential
-- question may be about them, so it stays where it is.
create function public.claim_waiting_family_questions(_org_id uuid, _family_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request record;
  v_owner uuid;
  v_claimed integer := 0;
begin
  if not exists (
    select 1 from public.staff_assignments s
     where s.org_id = _org_id and s.family_id = _family_id and s.ended_at is null
  ) then
    return 0;
  end if;
  for v_request in
    select r.id, r.requester_profile_id
      from public.support_requests r
     where r.org_id = _org_id and r.assignee_profile_id is null
       and r.status <> 'resolved' and r.category <> 'confidential'
       and r.requester_profile_id in (
         select p.id
           from public.family_links l
           join public.profiles p
             on p.org_id = l.org_id and p.deleted_at is null
            and ((p.kind = 'guardian' and p.account_id = l.guardian_account_id)
                 or (p.kind = 'child' and p.account_id = l.child_account_id))
          where l.org_id = _org_id and l.family_id = _family_id and l.deleted_at is null
       )
     order by r.id
       for update of r
  loop
    v_owner := public.dedicated_support_owner(_org_id, v_request.requester_profile_id);
    continue when v_owner is null;
    update public.support_requests
       set assignee_profile_id = v_owner, updated_at = now()
     where id = v_request.id;
    insert into public.support_request_events (org_id, request_id, kind, to_value)
    values (_org_id, v_request.id, 'assigned', v_owner::text);
    v_claimed := v_claimed + 1;
  end loop;
  return v_claimed;
end;
$$;

create function public.claim_family_questions_on_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.claim_waiting_family_questions(new.org_id, new.family_id);
  return null;
end;
$$;
create trigger staff_assignment_claims_questions
  after insert on public.staff_assignments
  for each row when (new.family_id is not null and new.ended_at is null)
  execute function public.claim_family_questions_on_change();
create trigger family_link_claims_questions
  after insert or update of deleted_at on public.family_links
  for each row when (new.deleted_at is null)
  execute function public.claim_family_questions_on_change();

-- The lead of families created from then on. No row means nobody was chosen.
create table public.default_family_leads (
  org_id uuid primary key references public.orgs(id) on delete cascade,
  staff_profile_id uuid not null,
  -- Families older than this choice are left alone.
  chosen_at timestamptz not null default now(),
  -- An account, as in org_audit_events: kept when the account goes.
  chosen_by uuid,
  foreign key (org_id, staff_profile_id) references public.profiles (org_id, id) on delete cascade
);
alter table public.default_family_leads enable row level security;
-- No policies: only the API reads it, and only the function below writes it.
revoke all on public.default_family_leads from public, anon, authenticated, service_role;
grant select on public.default_family_leads to service_role;

create function public.set_default_family_lead(
  p_org_id uuid, p_staff_profile_id uuid, p_actor_account_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_before uuid;
begin
  -- Two saves take turns, also when nobody was chosen yet.
  perform 1 from public.orgs where id = p_org_id for no key update;
  select d.staff_profile_id into v_before from public.default_family_leads d where d.org_id = p_org_id;
  if v_before is not distinct from p_staff_profile_id then
    return;
  end if;
  if p_staff_profile_id is null then
    delete from public.default_family_leads where org_id = p_org_id;
  else
    if not public.is_active_org_staff(p_org_id, p_staff_profile_id) then
      raise exception 'Only active owners, admins and staff can be assigned' using errcode = 'P0001';
    end if;
    insert into public.default_family_leads (org_id, staff_profile_id, chosen_by)
    values (p_org_id, p_staff_profile_id, p_actor_account_id)
    on conflict (org_id) do update
      set staff_profile_id = excluded.staff_profile_id, chosen_at = now(),
          chosen_by = excluded.chosen_by;
  end if;
  insert into public.org_audit_events
    (org_id, actor_account_id, action, target_type, target_id, details)
  values (
    p_org_id, p_actor_account_id, 'staff_assignments.default_lead', 'organization', p_org_id::text,
    jsonb_build_object(
      'beforeProfileId', v_before, 'profileId', p_staff_profile_id,
      'name', (select p.display_name from public.profiles p where p.id = p_staff_profile_id))
  );
end;
$$;

-- Gives a new family its lead, once: never one created before the choice, nor one that has
-- had staff, so removing the lead by hand lasts. Returns the assignment it made, if any.
create function public.assign_default_family_lead(p_org_id uuid, p_family_id uuid)
returns table (assignment_id uuid, staff_profile_id uuid, target_name text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_family record;
  v_lead uuid;
begin
  -- The same lock as save_staff_assignments(), so the two take turns.
  select f.display_name, f.created_at into v_family from public.families f
   where f.id = p_family_id and f.org_id = p_org_id and f.deleted_at is null
     for no key update;
  if not found then
    return;
  end if;
  select d.staff_profile_id into v_lead from public.default_family_leads d
   where d.org_id = p_org_id and d.chosen_at <= v_family.created_at;
  if v_lead is null or not public.is_active_org_staff(p_org_id, v_lead)
     or exists (select 1 from public.staff_assignments s where s.family_id = p_family_id) then
    return;
  end if;
  insert into public.staff_assignments as added (org_id, staff_profile_id, role, family_id)
  values (p_org_id, v_lead, 'lead', p_family_id)
  returning added.id into assignment_id;
  insert into public.org_audit_events (org_id, action, target_type, target_id, details)
  values (
    p_org_id, 'staff_assignments.updated', 'family', p_family_id::text,
    jsonb_build_object(
      'name', v_family.display_name, 'automatic', true, 'before', '[]'::jsonb,
      'after', jsonb_build_array(jsonb_build_object('profileId', v_lead, 'role', 'lead')))
  );
  staff_profile_id := v_lead;
  target_name := v_family.display_name;
  return next;
end;
$$;

revoke all on function public.claim_waiting_family_questions(uuid, uuid) from public, anon, authenticated;
revoke all on function public.claim_family_questions_on_change() from public, anon, authenticated;
revoke all on function public.set_default_family_lead(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.assign_default_family_lead(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_waiting_family_questions(uuid, uuid) to service_role;
grant execute on function public.set_default_family_lead(uuid, uuid, uuid) to service_role;
grant execute on function public.assign_default_family_lead(uuid, uuid) to service_role;

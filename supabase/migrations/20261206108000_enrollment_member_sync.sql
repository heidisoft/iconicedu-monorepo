-- A booked classroom's guardians follow the family: when a guardian is linked
-- to or unlinked from the learner in the billing family, the enrollment asks
-- for its classroom members to be synced. The provisioning dispatch worker
-- claims those requests like it claims provisioning, under its own lease.
--
-- `members_sync_requested_at` is a compare-and-set token: the worker clears it
-- only if it still holds the value it claimed, so a change made while a sync
-- runs triggers another one.

alter table public.tutoring_enrollments
  add column members_sync_requested_at timestamptz,
  add column members_sync_lease_owner text,
  add column members_sync_lease_expires_at timestamptz;

create index tutoring_enrollments_members_sync_idx
  on public.tutoring_enrollments (members_sync_requested_at)
  where members_sync_requested_at is not null and provisioning_status = 'provisioned';

grant update (members_sync_requested_at, members_sync_lease_owner, members_sync_lease_expires_at)
  on public.tutoring_enrollments to service_role;

create function public.request_enrollment_member_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.tutoring_enrollments enrollment
     set members_sync_requested_at = now()
    from public.profiles learner
   where enrollment.provisioning_status = 'provisioned'
     and learner.org_id = enrollment.org_id
     and learner.id = enrollment.learner_profile_id
     and (
       (tg_op <> 'INSERT' and enrollment.org_id = old.org_id
         and enrollment.billing_family_id = old.family_id
         and learner.account_id = old.child_account_id)
       or (tg_op <> 'DELETE' and enrollment.org_id = new.org_id
         and enrollment.billing_family_id = new.family_id
         and learner.account_id = new.child_account_id)
     );
  return null;
end;
$$;

create trigger family_links_request_enrollment_member_sync
  after insert or delete or update of family_id, guardian_account_id, child_account_id, deleted_at
  on public.family_links
  for each row execute function public.request_enrollment_member_sync();

-- Claims provisioned enrollments whose members need syncing. An unexpired lease
-- always wins; `requested_at` is returned so the worker can clear exactly it.
create function public.claim_enrollment_member_sync(
  p_limit integer,
  p_lease_owner text,
  p_lease_seconds integer
)
returns table (org_id uuid, enrollment_id uuid, requested_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(btrim(p_lease_owner), '') = '' then
    raise exception 'p_lease_owner is required' using errcode = '22023';
  end if;

  return query
  with due as (
    select enrollment.id
      from public.tutoring_enrollments enrollment
     where enrollment.provisioning_status = 'provisioned'
       and enrollment.members_sync_requested_at is not null
       and (enrollment.members_sync_lease_expires_at is null
            or enrollment.members_sync_lease_expires_at <= now())
     order by enrollment.members_sync_requested_at
     limit greatest(1, least(coalesce(p_limit, 20), 100))
     for update skip locked
  )
  update public.tutoring_enrollments enrollment
     set members_sync_lease_owner = p_lease_owner,
         members_sync_lease_expires_at =
           now() + make_interval(secs => greatest(30, least(coalesce(p_lease_seconds, 300), 900)))
    from due
   where enrollment.id = due.id
  returning enrollment.org_id, enrollment.id, enrollment.members_sync_requested_at;
end;
$$;

revoke all on function public.request_enrollment_member_sync() from public, anon, authenticated;
revoke all on function public.claim_enrollment_member_sync(integer, text, integer)
  from public, anon, authenticated;
grant execute on function public.claim_enrollment_member_sync(integer, text, integer)
  to service_role;

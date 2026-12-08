-- A confirmed tutoring enrollment becomes a real classroom: a learning space,
-- its channel and members, and the weekly schedule. Provisioning runs right
-- after confirmation and is retried until it succeeds; these columns record
-- where it stands, so a confirmation is never reported as a classroom that
-- does not exist yet.

alter table public.tutoring_enrollments
  add column provisioning_status text not null default 'pending'
    check (provisioning_status in ('pending', 'provisioned')),
  add column provisioning_attempts integer not null default 0
    check (provisioning_attempts >= 0),
  add column last_provisioning_error text,
  add column provisioned_at timestamptz,
  add constraint tutoring_enrollments_provisioned_has_classroom
    check ((provisioning_status = 'provisioned') = (classroom_id is not null and provisioned_at is not null));

create index tutoring_enrollments_pending_provisioning_idx
  on public.tutoring_enrollments (org_id, created_at)
  where provisioning_status = 'pending';

grant update (provisioning_status, provisioning_attempts, last_provisioning_error, provisioned_at)
  on public.tutoring_enrollments to service_role;

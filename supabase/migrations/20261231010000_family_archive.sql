-- ADR-040 §1: families can be archived and restored, like classrooms.
--
-- Archiving hides a family from the admin lists and keeps everything else as it was:
-- its links, its people's accounts and its billing. Restoring brings it back.
-- apps/api writes these columns, refusing while the family has active or paused
-- enrollments or an issued bill that isn't paid.

alter table public.families
  add column archived_at timestamptz,
  add column archived_by uuid,
  add constraint families_archived_by_needs_archived_at
    check (archived_by is null or archived_at is not null);

comment on column public.families.archived_at is
  'ADR-040: when staff archived the family; null while it is active.';
comment on column public.families.archived_by is
  'ADR-040: the account that archived the family.';

create index families_org_archived on public.families (org_id, archived_at);

insert into public.audit_actions (action, category, visible_to_subjects, record_history) values
  ('family.renamed', 'profile', true, true),
  ('family.archived', 'profile', true, true),
  ('family.restored', 'profile', true, true);

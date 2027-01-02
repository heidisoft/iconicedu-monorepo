-- Students may start direct messages with their tutors and family only (ADR-028 §7).
--
-- The rule already exists per organization (Settings → Messaging) and used to default to
-- "anyone". apps/api now defaults to "tutors_and_family"; organizations that saved their
-- messaging rules also saved the old default with them, so those move too. An
-- organization can choose "anyone" again, and the change shows in its audit log.
with changed as (
  update public.org_member_policies
     set policies = jsonb_set(
           policies, '{messaging,studentDirectMessages}', '"tutors_and_family"'
         ),
         updated_at = now()
   where policies #>> '{messaging,studentDirectMessages}' = 'anyone'
  returning org_id
)
insert into public.org_audit_events (org_id, actor_account_id, action, target_type, target_id, details)
select org_id, null, 'member_policies.updated', 'member_policies', 'messaging',
       jsonb_build_object(
         'section', 'messaging',
         'before', jsonb_build_object('studentDirectMessages', 'anyone'),
         'after', jsonb_build_object('studentDirectMessages', 'tutors_and_family'),
         'reason', 'New default for every organization'
       )
  from changed;

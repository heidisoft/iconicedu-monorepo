-- Teams grant permissions on what they look after (ADR-037), step 1.
--
-- * A team has a kind (a label, and the permissions it starts with) and the permissions it
--   gives its members on the classrooms, families and tutors it looks after. Step 1 stores
--   them; nothing reads them for access yet, and enable-team-permissions hides the editor.
-- * Only per-record permissions can be on a team (ADR-037 §3); the check keeps anything
--   else out, whoever writes the row.
-- * teams.manage, the permission to create and change teams, is checked by apps/api only.
--   Every set that can assign staff today gets it, so nobody loses what they could do.

alter table public.staff_teams
  add column kind text not null default 'custom'
    constraint staff_teams_kind_check
      check (kind in ('home', 'classroom_support', 'scheduling', 'billing', 'payouts',
                      'custom')),
  add column permissions text[] not null default '{}'
    constraint staff_teams_permissions_check
      check (permissions <@ array[
        'classrooms.view', 'classrooms.update', 'classrooms.schedule',
        'classrooms.attendance', 'messages.view', 'messages.post', 'messages.moderate',
        'support.answer', 'users.view', 'users.update', 'assessments.view',
        'assessments.assign', 'assessments.grade', 'sessions.host', 'billing.view',
        'billing.operate', 'billing.refund'
      ]::text[]);

comment on column public.staff_teams.permissions is
  'ADR-037: what members may do on the classrooms, families and tutors the team looks after. Not used for access until step 2.';

update public.org_builtin_role_permissions
   set permissions = permissions || '["teams.manage"]'::jsonb, updated_at = now()
 where permissions ? 'staff.assign' and not permissions ? 'teams.manage';

update public.org_custom_roles
   set permissions = permissions || '["teams.manage"]'::jsonb, updated_at = now()
 where permissions ? 'staff.assign' and not permissions ? 'teams.manage';

insert into public.audit_actions (action, category, visible_to_subjects, record_history) values
  ('staff_team.permissions_changed', 'staffing', false, true);

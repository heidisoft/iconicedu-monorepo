-- classrooms.approve_attendance (ADR-044): decide absences and short lessons, which sets
-- what a family is charged, and change sessions older than three months. It opens nothing
-- in billing.
--
-- Until now this needed billing.operate together with classrooms.attendance, so every
-- saved Admin or Staff set and custom role with both gets it and nobody loses access.
-- Owners hold it already. apps/api checks it; the database doesn't.

update public.org_builtin_role_permissions
   set permissions = permissions || '["classrooms.approve_attendance"]'::jsonb,
       updated_at = now()
 where permissions ?& array['classrooms.attendance', 'billing.operate']
   and not permissions ? 'classrooms.approve_attendance';

update public.org_custom_roles
   set permissions = permissions || '["classrooms.approve_attendance"]'::jsonb,
       updated_at = now()
 where permissions ?& array['classrooms.attendance', 'billing.operate']
   and not permissions ? 'classrooms.approve_attendance';

-- Granular permissions for users, channels, assessments and settings (ADR-012).
--
-- Each area's single key is split, as classrooms.manage was in 20261212090000:
--
-- * users.manage       -> users.view / invite / update / remove
-- * channels.manage    -> channels.view / create / update / archive
-- * assessments.manage -> assessments.view / author / assign / grade
-- * settings.manage    -> settings.general / subjects / messaging / activity / tools
--
-- Stored permission lists that held an old key get every key it now stands for, so
-- nobody loses access. Resolution also expands the old keys (packages/shared-types
-- org-access.ts), which covers anything written while this deploys.

create temporary table permission_aliases (old_key text, new_key text);

insert into permission_aliases (old_key, new_key) values
  ('users.manage', 'users.view'),
  ('users.manage', 'users.invite'),
  ('users.manage', 'users.update'),
  ('users.manage', 'users.remove'),
  ('channels.manage', 'channels.view'),
  ('channels.manage', 'channels.create'),
  ('channels.manage', 'channels.update'),
  ('channels.manage', 'channels.archive'),
  ('assessments.manage', 'assessments.view'),
  ('assessments.manage', 'assessments.author'),
  ('assessments.manage', 'assessments.assign'),
  ('assessments.manage', 'assessments.grade'),
  ('settings.manage', 'settings.general'),
  ('settings.manage', 'settings.subjects'),
  ('settings.manage', 'settings.messaging'),
  ('settings.manage', 'settings.activity'),
  ('settings.manage', 'settings.tools');

update public.org_custom_roles r
set permissions = (
  select coalesce(jsonb_agg(distinct key order by key), '[]'::jsonb)
  from (
    select coalesce(a.new_key, p.value) as key
    from jsonb_array_elements_text(r.permissions) as p(value)
    left join permission_aliases a on a.old_key = p.value
  ) keys
),
updated_at = now()
where r.permissions ?| array['users.manage', 'channels.manage', 'assessments.manage', 'settings.manage'];

update public.org_builtin_role_permissions r
set permissions = (
  select coalesce(jsonb_agg(distinct key order by key), '[]'::jsonb)
  from (
    select coalesce(a.new_key, p.value) as key
    from jsonb_array_elements_text(r.permissions) as p(value)
    left join permission_aliases a on a.old_key = p.value
  ) keys
),
updated_at = now()
where r.permissions ?| array['users.manage', 'channels.manage', 'assessments.manage', 'settings.manage'];

drop table permission_aliases;

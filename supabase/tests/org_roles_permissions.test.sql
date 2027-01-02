-- Organization roles (ADR-010): role assignments are written by the API only, custom
-- roles stay inside their org, and the primary owner must be an account of the org.
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

insert into public.orgs(id, name, slug) values
  ('d1000000-0000-4000-8000-000000000001', 'Roles test', 'roles-test'),
  ('d1000000-0000-4000-8000-000000000002', 'Other org', 'roles-test-other');
insert into auth.users(id) values
  ('d2000000-0000-4000-8000-000000000001'),
  ('d2000000-0000-4000-8000-000000000002');
insert into public.accounts(id, org_id, auth_user_id) values
  ('d3000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001'),
  ('d3000000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-000000000002', 'd2000000-0000-4000-8000-000000000002');
insert into public.user_roles(org_id, account_id, role_key) values
  ('d1000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000001', 'admin');

-- An admin's own session can read roles but no longer write them.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"d2000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(
  (select count(*)::int from public.user_roles where org_id = 'd1000000-0000-4000-8000-000000000001'),
  1,
  'admins still read their org''s roles'
);
select throws_ok(
  $$insert into public.user_roles(org_id, account_id, role_key)
    values ('d1000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000001', 'owner')$$,
  '42501',
  null,
  'an admin cannot grant themselves the owner role'
);
select throws_ok(
  $$select * from public.org_custom_roles$$,
  '42501',
  null,
  'custom roles are not readable with a user session'
);
reset role;

-- Custom roles and assignments stay inside one org.
insert into public.org_custom_roles(id, org_id, name, permissions) values
  ('d4000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 'Coordinator', '["classrooms.manage"]');
select throws_ok(
  $$insert into public.org_custom_roles(org_id, name) values ('d1000000-0000-4000-8000-000000000001', ' coordinator ')$$,
  '23505',
  null,
  'custom role names are unique per org, ignoring case and spaces'
);
select throws_ok(
  $$insert into public.org_custom_roles(org_id, name, permissions) values ('d1000000-0000-4000-8000-000000000001', 'Bad', '{"a":true}')$$,
  '23514',
  null,
  'permissions must be a list'
);
select throws_ok(
  $$insert into public.org_member_custom_roles(org_id, account_id, custom_role_id)
    values ('d1000000-0000-4000-8000-000000000002', 'd3000000-0000-4000-8000-000000000002', 'd4000000-0000-4000-8000-000000000001')$$,
  '23503',
  null,
  'a custom role cannot be given to someone in another org'
);

-- The primary owner is an account of the same org.
select throws_ok(
  $$update public.orgs set primary_owner_account_id = 'd3000000-0000-4000-8000-000000000002'
    where id = 'd1000000-0000-4000-8000-000000000001'$$,
  '23503',
  null,
  'the primary owner must belong to the org'
);
update public.orgs set primary_owner_account_id = 'd3000000-0000-4000-8000-000000000001'
  where id = 'd1000000-0000-4000-8000-000000000001';
select is(
  (select primary_owner_account_id from public.orgs where id = 'd1000000-0000-4000-8000-000000000001'),
  'd3000000-0000-4000-8000-000000000001'::uuid,
  'an account of the org can be the primary owner'
);

select * from finish();
rollback;

-- One person with an account in two workspaces: each workspace sees its own account, and
-- another person's rows stay hidden.
begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

insert into public.orgs(id, name, slug) values
  ('e1000000-0000-4000-8000-000000000001', 'First', 'two-workspaces-first'),
  ('e1000000-0000-4000-8000-000000000002', 'Second', 'two-workspaces-second');
insert into auth.users(id) values
  ('e2000000-0000-4000-8000-000000000001'),
  ('e2000000-0000-4000-8000-000000000002');
-- The second workspace's row is written first, so "first row found" would be wrong.
insert into public.accounts(id, org_id, auth_user_id, created_at) values
  ('e3000000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-000000000002', 'e2000000-0000-4000-8000-000000000001', now()),
  ('e3000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000001', now() - interval '1 year'),
  ('e3000000-0000-4000-8000-000000000003', 'e1000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000002', now());
insert into public.user_roles(org_id, account_id, role_key) values
  ('e1000000-0000-4000-8000-000000000001', 'e3000000-0000-4000-8000-000000000001', 'staff'),
  ('e1000000-0000-4000-8000-000000000002', 'e3000000-0000-4000-8000-000000000002', 'staff'),
  ('e1000000-0000-4000-8000-000000000001', 'e3000000-0000-4000-8000-000000000003', 'staff');
insert into public.profiles(id, org_id, account_id, kind, avatar_source, avatar_seed, timezone) values
  ('e4000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'e3000000-0000-4000-8000-000000000001', 'staff', 'seed', 'a', 'UTC'),
  ('e4000000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-000000000002', 'e3000000-0000-4000-8000-000000000002', 'staff', 'seed', 'b', 'UTC'),
  ('e4000000-0000-4000-8000-000000000003', 'e1000000-0000-4000-8000-000000000001', 'e3000000-0000-4000-8000-000000000003', 'staff', 'seed', 'c', 'UTC');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e2000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

select is(public.current_account_id(), 'e3000000-0000-4000-8000-000000000001'::uuid,
  'with no workspace named, the first account is used');
select is(public.current_account_id_in_org('e1000000-0000-4000-8000-000000000002'), 'e3000000-0000-4000-8000-000000000002'::uuid,
  'a named workspace uses its own account');
select results_eq(
  $$select id from public.accounts where auth_user_id = auth.uid() order by id$$,
  array['e3000000-0000-4000-8000-000000000001', 'e3000000-0000-4000-8000-000000000002']::uuid[],
  'the person reads both of their accounts');
select is((select count(*)::int from public.accounts where id = 'e3000000-0000-4000-8000-000000000003'), 0,
  'another person''s account stays hidden');
select is((select count(*)::int from public.user_roles), 2, 'the person reads only their own roles, in both workspaces');
select ok(public.can_act_as_profile('e1000000-0000-4000-8000-000000000002', 'e4000000-0000-4000-8000-000000000002'),
  'they act as their second-workspace profile');
select ok(not public.can_act_as_profile('e1000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000003'),
  'they cannot act as someone else');
select ok(public.can_edit_family_profile('e4000000-0000-4000-8000-000000000002'), 'they edit their second-workspace profile');
select ok(not public.can_edit_family_profile('e4000000-0000-4000-8000-000000000003'), 'they cannot edit someone else''s profile');

update public.accounts set phone_e164 = '+61255500000' where id = 'e3000000-0000-4000-8000-000000000002';
select is((select updated_by from public.accounts where id = 'e3000000-0000-4000-8000-000000000002'),
  'e3000000-0000-4000-8000-000000000002'::uuid, 'a change is stamped with the account in that workspace');
select throws_ok($$select public.remove_family_child('e4000000-0000-4000-8000-000000000003')$$, '42501', null,
  'someone who is not the child''s guardian cannot remove a profile');

reset role;
select * from finish();
rollback;

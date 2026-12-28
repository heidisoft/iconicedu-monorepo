begin;
create extension if not exists pgtap with schema extensions;
select plan(35);
-- Synthetic people only.
create function pg_temp.id(name text) returns uuid language sql immutable as
  $$ select md5('staff-assignments-test:' || name)::uuid $$;
insert into public.orgs (id, name, slug) values
  (pg_temp.id('org'), 'Staffing', 'staff-assignments-test'),
  (pg_temp.id('org2'), 'Elsewhere', 'staff-assignments-test-2');
insert into public.org_add_ons (org_id, add_on, enabled) values (pg_temp.id('org'), 'dedicated_staff', true);
insert into auth.users (id)
select pg_temp.id(n || '-user') from unnest(array['ann', 'ben', 'cat', 'tutor', 'far']) n;
insert into public.accounts (id, org_id, auth_user_id, status, onboarding_completed_at)
select pg_temp.id(n || '-account'), pg_temp.id(o), pg_temp.id(n || '-user'), 'active', now()
  from (values ('ann', 'org'), ('ben', 'org'), ('cat', 'org'), ('tutor', 'org'), ('far', 'org2')) a(n, o);
insert into public.profiles (id, org_id, account_id, kind, display_name, avatar_source, timezone)
select pg_temp.id(n), pg_temp.id(o), pg_temp.id(n || '-account'), k::public.profile_kind, n, 'seed', 'UTC'
  from (values ('ann', 'org', 'staff'), ('ben', 'org', 'staff'), ('cat', 'org', 'staff'),
               ('tutor', 'org', 'educator'), ('far', 'org2', 'staff')) p(n, o, k);
insert into public.user_roles (org_id, account_id, role_key) values
  (pg_temp.id('org'), pg_temp.id('ann-account'), 'staff'),
  (pg_temp.id('org'), pg_temp.id('ben-account'), 'admin'),
  (pg_temp.id('org'), pg_temp.id('cat-account'), 'staff'),
  (pg_temp.id('org'), pg_temp.id('tutor-account'), 'educator'),
  (pg_temp.id('org2'), pg_temp.id('far-account'), 'staff');
insert into public.families (id, org_id, display_name) values
  (pg_temp.id('fam1'), pg_temp.id('org'), 'First'),
  (pg_temp.id('fam2'), pg_temp.id('org'), 'Second'),
  (pg_temp.id('fam-far'), pg_temp.id('org2'), 'Far');
insert into public.learning_spaces (id, org_id, kind, status, title) values
  (pg_temp.id('class'), pg_temp.id('org'), 'small_group', 'active', 'Maths');

create function pg_temp.current_ids(target text) returns uuid[] language sql as $$
  select coalesce(array_agg(id), '{}') from public.staff_assignments
   where ended_at is null and pg_temp.id(target) in (family_id, learning_space_id) $$;
-- Saves as Ben, having seen what is there now unless told otherwise.
create function pg_temp.save(target text, lead text, team text[], seen uuid[] default null)
returns bigint language sql as $$
  select count(*) from public.save_staff_assignments(
    pg_temp.id('org'),
    case when target = 'class' then null else pg_temp.id(target) end,
    case when target = 'class' then pg_temp.id(target) end,
    case when lead is not null then pg_temp.id(lead) end,
    (select array_agg(pg_temp.id(t) order by o) from unnest(team) with ordinality x(t, o)),
    coalesce(seen, pg_temp.current_ids(target)), pg_temp.id('ben-account')) $$;
-- Whose turn it is, by name.
create function pg_temp.staff(class text, families text[]) returns text[] language sql as $$
  select coalesce(array_agg(p.display_name || ':' || d.role order by d.n), '{}')
    from (select *, row_number() over () n from public.dedicated_staff(
            pg_temp.id('org'), pg_temp.id(class),
            (select array_agg(pg_temp.id(f) order by o) from unnest(families) with ordinality x(f, o)))) d
    join public.profiles p on p.id = d.staff_profile_id $$;

-- ─── Privileges ───
select ok(not has_table_privilege('authenticated', 'public.staff_assignments', 'select'),
  'signed-in people cannot read assignments directly');
select ok(not has_table_privilege('anon', 'public.staff_assignments', 'select'), 'nor can visitors');
select ok(not has_table_privilege('service_role', 'public.staff_assignments', 'insert, update, delete'),
  'the API changes them only through the function');
select ok(not has_function_privilege('authenticated',
  'public.save_staff_assignments(uuid,uuid,uuid,uuid,uuid[],uuid[],uuid)', 'execute'),
  'signed-in people cannot save');
select ok(not has_function_privilege('authenticated', 'public.dedicated_staff(uuid,uuid,uuid[])', 'execute'),
  'nor ask who looks after a family');
select ok((select relrowsecurity from pg_class where oid = 'public.staff_assignments'::regclass),
  'row-level security is on');

-- ─── Saving ───
select is(pg_temp.save('fam1', 'ann', array['cat', 'ben']), 3::bigint, 'a lead and a team are saved');
select is(pg_temp.staff(null, array['fam1']), array['ann:lead', 'cat:team', 'ben:team'],
  'the lead comes first, then the team in the order given');
select is((select details ->> 'name' from public.audit_events
            where org_id = pg_temp.id('org') and action = 'staff_assignments.updated'),
  'First', 'the change is in the audit log');
select is(pg_temp.save('fam1', 'ann', array['ben', 'cat']), 0::bigint, 'the same people are not a change');
select is((select count(*) from public.audit_events where org_id = pg_temp.id('org')
            and action like 'staff_assignments.%'), 1::bigint,
  'so nothing more is recorded');
select is(pg_temp.save('fam1', 'cat', array['ann']), 2::bigint, 'the lead and a team member swap parts');
select is(pg_temp.staff(null, array['fam1']), array['cat:lead', 'ann:team'], 'and whoever was left out is gone');
select is((select count(*) from public.staff_assignments
            where family_id = pg_temp.id('fam1') and ended_at is not null and ended_by = pg_temp.id('ben-account')),
  3::bigint, 'the ended ones stay as history');

-- ─── What is refused ───
select throws_ok($$ select pg_temp.save('fam1', 'ann', null, '{}') $$, 'PT409', null, 'a stale save is refused');
select throws_ok($$ insert into public.staff_assignments (org_id, staff_profile_id, role, family_id)
    values (pg_temp.id('org'), pg_temp.id('ben'), 'lead', pg_temp.id('fam1')) $$, '23505', null,
  'the database allows one lead');
select throws_ok($$ insert into public.staff_assignments (org_id, staff_profile_id, role, family_id)
    values (pg_temp.id('org'), pg_temp.id('ann'), 'lead', pg_temp.id('fam1')) $$, '23505', null,
  'and one part for each person');
select throws_ok($$ select pg_temp.save('fam2', 'ann', array['ann']) $$, '23505', null,
  'so a lead cannot also be on the team');
select throws_ok($$ insert into public.staff_assignments (org_id, staff_profile_id, role)
    values (pg_temp.id('org'), pg_temp.id('ben'), 'team') $$, '23514', null, 'an assignment needs a target');
select throws_ok($$ insert into public.staff_assignments (org_id, staff_profile_id, role, family_id, learning_space_id)
    values (pg_temp.id('org'), pg_temp.id('ben'), 'team', pg_temp.id('fam2'), pg_temp.id('class')) $$,
  '23514', null, 'and only one');
select throws_ok($$ insert into public.staff_assignments (org_id, staff_profile_id, role, family_id)
    values (pg_temp.id('org'), pg_temp.id('far'), 'team', pg_temp.id('fam1')) $$, '23503', null,
  'someone from another organization cannot be assigned');
select throws_ok($$ insert into public.staff_assignments (org_id, staff_profile_id, role, family_id)
    values (pg_temp.id('org'), pg_temp.id('ben'), 'team', pg_temp.id('fam-far')) $$, '23503', null,
  'nor to another organization''s family');
select throws_ok($$ select pg_temp.save('fam-far', 'ann', null) $$, 'P0002', null, 'which cannot be saved either');
select throws_ok($$ select pg_temp.save('fam2', 'tutor', null) $$, 'P0001', null, 'a tutor is not staff');
select throws_ok($$ select pg_temp.save('fam2', 'far', null) $$, 'P0001', null,
  'nor is someone else''s staff');
select is(pg_temp.staff(null, array['fam2']), '{}'::text[], 'nothing refused was kept');

-- ─── Who can act ───
select is(pg_temp.save('class', 'ben', null), 1::bigint, 'a classroom has its own lead');
select is(pg_temp.save('fam2', 'ann', null), 1::bigint, 'and so does another family');
select is(pg_temp.staff('class', array['fam2', 'fam1']), array['ben:lead', 'ann:lead', 'cat:lead', 'ann:team'],
  'the classroom''s staff first, then each family''s in the order asked');
select is(pg_temp.staff(null, null), '{}'::text[], 'nothing asked, nobody found');
update public.accounts set status = 'suspended' where id = pg_temp.id('ann-account');
select is(pg_temp.staff(null, array['fam1', 'fam2']), array['cat:lead'], 'a suspended person is left out');
select is(pg_temp.save('fam1', 'cat', array['ann', 'ben']), 1::bigint, 'but may stay assigned while others change');
select throws_ok($$ select pg_temp.save('fam1', 'ann', array['cat']) $$, 'P0001', null, 'though not take a new part');
update public.accounts set status = 'active' where id = pg_temp.id('ann-account');
update public.user_roles set deleted_at = now() where account_id = pg_temp.id('cat-account');
select is(pg_temp.staff(null, array['fam1']), array['ann:team', 'ben:team'], 'someone without a staff role is left out');
select is(pg_temp.save('fam1', null, null), 0::bigint, 'everyone can be removed');

select * from finish();
rollback;

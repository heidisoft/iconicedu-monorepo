begin;
create extension if not exists pgtap with schema extensions;
select plan(21);
-- Synthetic people only.
create function pg_temp.id(name text) returns uuid language sql immutable as
  $$ select md5('staff-cover-test:' || name)::uuid $$;
insert into public.orgs (id, name, slug) values (pg_temp.id('org'), 'Cover', 'staff-cover-test');
insert into auth.users (id)
select pg_temp.id(n || '-user') from unnest(array['boss', 'lee', 'sam', 'gus', 'mum', 'kid']) n;
insert into public.accounts (id, org_id, auth_user_id, status, onboarding_completed_at)
select pg_temp.id(n || '-account'), pg_temp.id('org'), pg_temp.id(n || '-user'), 'active', now()
  from unnest(array['boss', 'lee', 'sam', 'gus', 'mum', 'kid']) n;
insert into public.profiles (id, org_id, account_id, kind, display_name, avatar_source, timezone)
select pg_temp.id(n), pg_temp.id('org'), pg_temp.id(n || '-account'), k::public.profile_kind, n, 'seed', z
  from (values ('boss', 'staff', 'UTC'), ('lee', 'staff', 'Pacific/Auckland'), ('sam', 'staff', 'UTC'),
               ('gus', 'staff', 'Not/AZone'), ('mum', 'guardian', 'UTC'), ('kid', 'child', 'UTC')) p(n, k, z);
insert into public.user_roles (org_id, account_id, role_key) values
  (pg_temp.id('org'), pg_temp.id('boss-account'), 'owner'),
  (pg_temp.id('org'), pg_temp.id('lee-account'), 'staff'),
  (pg_temp.id('org'), pg_temp.id('sam-account'), 'staff'),
  (pg_temp.id('org'), pg_temp.id('gus-account'), 'staff');

create function pg_temp.away(who text, first_day date, last_day date) returns uuid language sql as $$
  select public.add_staff_away_period(pg_temp.id('org'), pg_temp.id(who || '-account'), first_day,
    last_day, pg_temp.id('boss-account')) $$;

-- ─── Privileges ───
select ok(not has_table_privilege('authenticated', 'public.staff_away_periods', 'select'),
  'signed-in people cannot read who is away');
select ok(not has_table_privilege('service_role', 'public.staff_away_periods', 'insert, update, delete'),
  'the API changes it only through the functions');
select ok((select relrowsecurity from pg_class where oid = 'public.staff_away_periods'::regclass),
  'row-level security is on');
select ok(not has_function_privilege('authenticated', f, 'execute'), f || ' is not for clients')
  from unnest(array[
    'public.add_staff_away_period(uuid,uuid,date,date,uuid)',
    'public.remove_staff_away_period(uuid,uuid,uuid)',
    'public.hand_over_staff_work(uuid,uuid,uuid,uuid[],uuid[],uuid,uuid)',
    'public.end_staff_work(uuid,uuid)',
    'public.support_route_request(uuid,timestamptz)',
    'public.is_available_org_staff(uuid,uuid)']) f;

-- ─── Away ───
select lives_ok($$ select pg_temp.away('lee', '2099-01-10', '2099-01-12') $$, 'days away are saved');
select is((select array[starts_at, ends_at] from public.staff_away_periods where starts_on = '2099-01-10'),
  array['2099-01-10 00:00 Pacific/Auckland', '2099-01-13 00:00 Pacific/Auckland']::timestamptz[],
  'and last whole days where the person is');
select lives_ok($$ select pg_temp.away('gus', '2099-01-10', '2099-01-10') $$,
  'a timezone nobody knows doesn''t stop it');
select is(public.staff_away_until(pg_temp.id('org'), pg_temp.id('lee')), null, 'later days don''t count yet');
select pg_temp.away('sam', (now() at time zone 'UTC')::date, (now() at time zone 'UTC')::date + 2);
select is(public.staff_away_until(pg_temp.id('org'), pg_temp.id('sam')), (now() at time zone 'UTC')::date + 2,
  'today does');
select ok(public.is_active_org_staff(pg_temp.id('org'), pg_temp.id('sam'))
    and not public.is_available_org_staff(pg_temp.id('org'), pg_temp.id('sam')),
  'someone away is still staff, but not available');

-- ─── Leaving with 40 families ───
insert into public.families (id, org_id, display_name)
select pg_temp.id('fam' || n), pg_temp.id('org'), 'Family ' || n from generate_series(1, 40) n;
insert into public.staff_assignments (org_id, staff_profile_id, role, family_id)
select pg_temp.id('org'), pg_temp.id('lee'), 'lead', pg_temp.id('fam' || n) from generate_series(1, 40) n;
create function pg_temp.lees() returns uuid[] language sql as $$
  select array_agg(id order by id) from public.staff_assignments
   where staff_profile_id = pg_temp.id('lee') and ended_at is null $$;
select is((select families from public.hand_over_staff_work(pg_temp.id('org'), pg_temp.id('lee-account'),
    pg_temp.id('gus'), (pg_temp.lees())[1:15], '{}', pg_temp.id('boss-account'), pg_temp.id('boss'))),
  15, 'some can be handed over');
update public.user_roles set deleted_at = now()
 where account_id = pg_temp.id('lee-account');
select is(pg_temp.lees(), null, 'leaving ends the rest');
select results_eq($$
  select p.display_name, count(*) from public.staff_assignments s
    join public.profiles p on p.id = s.staff_profile_id
   where s.org_id = pg_temp.id('org') and s.ended_at is null group by 1 $$,
  $$ values ('gus', 15::bigint) $$, 'so every family has a lead or needs one');

-- ─── Deleting ───
select lives_ok($$ delete from public.accounts where id = pg_temp.id('gus-account') $$,
  'an account can still be deleted');
select is((select count(*) from public.staff_assignments
            where org_id = pg_temp.id('org') and ended_at is null), 0::bigint, 'and nothing is left with it');
-- Contact history has always had to go before its organization.
select lives_ok($$ do $do$ begin
    alter table public.profile_change_events disable trigger user;
    delete from public.profiles where org_id = pg_temp.id('org');
    delete from public.profile_change_events where org_id = pg_temp.id('org');
    delete from public.orgs where id = pg_temp.id('org');
  end $do$ $$, 'and so can an organization and everyone in it');

select * from finish();
rollback;

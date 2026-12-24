begin;
create extension if not exists pgtap with schema extensions;
select plan(8);
-- ADR-032 Phase 3. Synthetic people only.
create function pg_temp.id(name text) returns uuid language sql immutable as
  $$ select md5('tutor-invitation-links-test:' || name)::uuid $$;
insert into public.orgs (id, name, slug) values
  (pg_temp.id('org'), 'Tutors', 'tutor-invitation-links-test'),
  (pg_temp.id('org2'), 'Elsewhere', 'tutor-invitation-links-test-2');
insert into auth.users (id)
select pg_temp.id(n || '-user') from unnest(array['tutor', 'far']) n;
insert into public.accounts (id, org_id, auth_user_id, status, onboarding_completed_at)
select pg_temp.id(n || '-account'), pg_temp.id(o), pg_temp.id(n || '-user'), 'active', now()
  from (values ('tutor', 'org'), ('far', 'org2')) a(n, o);
insert into public.profiles (id, org_id, account_id, kind, display_name, avatar_source, timezone)
select pg_temp.id(n), pg_temp.id(o), pg_temp.id(n || '-account'), 'educator', n, 'seed', 'UTC'
  from (values ('tutor', 'org'), ('far', 'org2')) p(n, o);
insert into public.educator_profiles (profile_id, org_id) values
  (pg_temp.id('tutor'), pg_temp.id('org')), (pg_temp.id('far'), pg_temp.id('org2'));

create function pg_temp.code(tutor text, org text, value text, issued text,
  revoked boolean default false)
returns void language sql as $$
  insert into public.tutor_booking_codes
    (org_id, tutor_profile_id, code, created_by_account_id, issued_by, revoked_at)
  values (pg_temp.id(org), pg_temp.id(tutor), value, pg_temp.id(tutor || '-account'), issued,
          case when revoked then now() end) $$;

select is((select column_default from information_schema.columns
            where table_schema = 'public' and table_name = 'tutor_booking_codes'
              and column_name = 'issued_by'), '''staff''::text',
  'existing and staff codes stay staff-issued');
select throws_ok($$ select pg_temp.code('tutor', 'org', 'ABCDEFGHJKMN', 'family') $$, '23514', null,
  'only staff or the tutor issue a code');

-- ─── One active link per tutor ───
select lives_ok($$ select pg_temp.code('tutor', 'org', 'ABCDEFGHJKMN', 'tutor') $$,
  'a tutor issues their link');
select throws_ok($$ select pg_temp.code('tutor', 'org', 'BCDEFGHJKMNP', 'tutor') $$, '23505', null,
  'a second active link is refused');
select lives_ok($$ select pg_temp.code('tutor', 'org', 'STAFF123', 'staff') $$,
  'staff codes for the same tutor are not limited');
update public.tutor_booking_codes set revoked_at = now()
 where code = 'ABCDEFGHJKMN';
select lives_ok($$ select pg_temp.code('tutor', 'org', 'BCDEFGHJKMNP', 'tutor') $$,
  'after revoking, a new link');

-- ─── Codes are unique across academies ───
select throws_ok($$ select pg_temp.code('far', 'org2', 'BCDEFGHJKMNP', 'tutor') $$, '23505', null,
  'another academy cannot reuse a tutor link code, as /t/<code> names no academy');

-- ─── Attribution stays in the academy ───
select ok(
  exists (select 1 from pg_constraint where conname = 'tutoring_enrollments_tutor_code_fkey'
           and pg_get_constraintdef(oid) like 'FOREIGN KEY (org_id, tutor_code_id)%'),
  'a booking can only record a code from its own academy');

select * from finish();
rollback;

begin;
create extension if not exists pgtap with schema extensions;
select plan(14);
-- Synthetic people only.
create function pg_temp.id(name text) returns uuid language sql immutable as
  $$ select md5('tutor-option-rules-test:' || name)::uuid $$;
insert into public.orgs (id, name, slug) values
  (pg_temp.id('org'), 'Tutors', 'tutor-option-rules-test'),
  (pg_temp.id('org2'), 'Elsewhere', 'tutor-option-rules-test-2');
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
insert into public.org_subject_catalog (id, org_id, subject, subject_key) values
  (pg_temp.id('maths'), pg_temp.id('org'), 'Maths', 'maths'),
  (pg_temp.id('far-maths'), pg_temp.id('org2'), 'Maths', 'maths');

create function pg_temp.add(scope text, subject text, tutor text, enabled boolean,
  settings jsonb default '{}', opt text default 'move_lessons')
returns void language sql as $$
  insert into public.tutor_option_rules (org_id, option, scope, subject_id, tutor_profile_id, enabled, settings)
  values (pg_temp.id('org'), opt, scope,
          case when subject is not null then pg_temp.id(subject) end,
          case when tutor is not null then pg_temp.id(tutor) end, enabled, settings) $$;

-- ─── Privileges ───
select ok(not has_table_privilege('authenticated', 'public.tutor_option_rules', 'select'),
  'signed-in people cannot read tutor options directly');
select ok(not has_table_privilege('anon', 'public.tutor_option_rules', 'select'), 'nor can visitors');
select ok(not has_table_privilege('service_role', 'public.tutor_option_rules', 'update, delete'),
  'rules are never changed or removed, only added');
select ok((select relrowsecurity from pg_class where oid = 'public.tutor_option_rules'::regclass),
  'row-level security is on');

-- ─── Scopes ───
select lives_ok($$ select pg_temp.add('organization', null, null, true) $$, 'an academy rule');
select lives_ok($$ select pg_temp.add('tutor_subject', 'maths', 'tutor', false) $$,
  'a rule for one tutor in one subject');
select lives_ok($$ select pg_temp.add('subject', 'maths', null, null) $$,
  'a cleared rule, so the wider scope decides');
select throws_ok($$ select pg_temp.add('organization', 'maths', null, true) $$, '23514', null,
  'an academy rule names no subject');
select throws_ok($$ select pg_temp.add('tutor', null, null, true) $$, '23514', null,
  'a tutor rule names the tutor');
select throws_ok($$ select pg_temp.add('tutor_subject', null, 'tutor', true) $$, '23514', null,
  'a tutor-in-subject rule names the subject too');
select throws_ok($$ select pg_temp.add('organization', null, null, true, '[]') $$, '23514', null,
  'settings are an object');
select throws_ok($$ select pg_temp.add('organization', null, null, true, '{}', 'grade_homework') $$,
  '23514', null, 'only known options');

-- ─── Organizations ───
select throws_ok($$ select pg_temp.add('tutor', null, 'far', true) $$, '23503', null,
  'a rule cannot name a tutor from another organization');
select throws_ok($$ select pg_temp.add('subject', 'far-maths', null, true) $$, '23503', null,
  'or a subject from another organization');

select * from finish();
rollback;

begin;
create extension if not exists pgtap with schema extensions;
select plan(28);
-- Synthetic people only. Mum and Dad are guardians of Kid. The tutor teaches Kid in two
-- classes; the second tutor teaches Kid in the second class only.
create function pg_temp.id(name text) returns uuid language sql immutable as
  $$ select md5('group-messages-test:' || name)::uuid $$;
insert into public.orgs (id, name, slug) values (pg_temp.id('org'), 'Groups', 'group-messages-test');
insert into public.accounts (id, org_id, status)
select pg_temp.id(n || '-account'), pg_temp.id('org'), 'active'
  from unnest(array['mum', 'dad', 'kid', 'tutor', 'tutor2', 'staff']) n;
insert into public.profiles (id, org_id, account_id, kind, display_name, avatar_source, timezone)
select pg_temp.id(n), pg_temp.id('org'), pg_temp.id(n || '-account'), k::public.profile_kind, n, 'seed', 'UTC'
  from (values ('mum', 'guardian'), ('dad', 'guardian'), ('kid', 'child'),
               ('tutor', 'educator'), ('tutor2', 'educator'), ('staff', 'staff')) p(n, k);
insert into public.families (id, org_id, display_name) values (pg_temp.id('family'), pg_temp.id('org'), 'Family');
insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
select pg_temp.id('org'), pg_temp.id('family'), pg_temp.id(n || '-account'), pg_temp.id('kid-account'), 'guardian'
  from unnest(array['mum', 'dad']) n;
insert into public.learning_spaces (id, org_id, kind, title)
select pg_temp.id(n), pg_temp.id('org'), 'small_group', n from unnest(array['maths', 'science']) n;
insert into public.learning_space_participants (org_id, learning_space_id, profile_id)
select pg_temp.id('org'), pg_temp.id(c), pg_temp.id(p)
  from (values ('maths', 'kid'), ('maths', 'tutor'), ('science', 'kid'), ('science', 'tutor'), ('science', 'tutor2')) m(c, p);

create function pg_temp.start(actor text, people text[], origin uuid default null) returns jsonb language sql as
  $$ select public.start_group_message(pg_temp.id('org'), pg_temp.id(actor),
       (select array_agg(pg_temp.id(p)) from unnest(people) p), origin) $$;
create function pg_temp.status(channel uuid) returns text language sql as
  $$ select status::text from public.channels where id = channel $$;
create temp table t as select
  (pg_temp.start('mum', array['mum', 'kid', 'tutor']) ->> 'channelId')::uuid as family,
  (pg_temp.start('mum', array['mum', 'tutor', 'tutor2']) ->> 'channelId')::uuid as both_tutors,
  (pg_temp.start('staff', array['staff', 'tutor', 'tutor2']) ->> 'channelId')::uuid as colleagues;

-- ─── Privileges ───
select ok(not has_function_privilege('authenticated', f, 'execute'), 'signed-in people cannot call ' || f)
  from unnest(array[
    'public.start_group_message(uuid,uuid,uuid[],uuid)',
    'public.leave_group_message(uuid,uuid,uuid)',
    'public.group_message_has_active_class(uuid)'
  ]) f;
select ok(has_function_privilege('service_role', 'public.start_group_message(uuid,uuid,uuid[],uuid)', 'execute'), 'the API can start one');

-- ─── Starting ───
select is((select count(*) from public.channel_members where channel_id = (select family from t) and deleted_at is null), 3::bigint, 'everyone is in it');
select is(pg_temp.start('kid', array['tutor', 'kid', 'mum', 'mum']), jsonb_build_object('channelId', (select family from t), 'created', false), 'the same people open the same group in any order');
select throws_ok($$ select pg_temp.start('mum', array['mum', 'kid']) $$, '22023', null, 'two people are a direct message');
select throws_ok($$ select pg_temp.start('dad', array['mum', 'kid', 'tutor']) $$, '22023', null, 'nobody starts a group they are not in');
select throws_ok($$ select public.start_group_message(pg_temp.id('org'), pg_temp.id('mum'), array[pg_temp.id('mum'), pg_temp.id('kid'), gen_random_uuid()]) $$, '22023', null, 'everyone belongs to the academy');
create temp table continued as select (pg_temp.start('mum', array['mum', 'kid', 'tutor', 'staff'], (select family from t)) ->> 'channelId')::uuid as id;
select is((select c.continued_from_channel_id from public.channels c join continued using (id)), (select family from t), 'a group remembers where it came from');

-- ─── When classes end ───
update public.learning_spaces set status = 'archived' where id = pg_temp.id('maths');
select is(pg_temp.status(family), 'active', 'open while another class connects the tutor') from t;
insert into public.scheduled_messages (org_id, channel_id, sender_profile_id, content, send_at)
select pg_temp.id('org'), family, pg_temp.id('tutor'), 'Later', now() + interval '1 day' from t;
update public.learning_spaces set status = 'archived', archived_at = now() where id = pg_temp.id('science');
select is(pg_temp.status(family), 'archived', 'closed when no class is left') from t;
select is(pg_temp.status(both_tutors), 'archived', 'with two tutors too') from t;
select is(pg_temp.status(colleagues), 'active', 'a group of colleagues needs no class') from t;
select is((select status from public.scheduled_messages where channel_id = (select family from t)), 'canceled', 'scheduled messages are canceled');

update public.learning_spaces set status = 'active', archived_at = null where id = pg_temp.id('maths');
select is(pg_temp.status(family), 'active', 'open again with a class') from t;
select is(pg_temp.status(both_tutors), 'archived', 'not until every tutor teaches the family again') from t;
update public.learning_spaces set status = 'active', archived_at = null where id = pg_temp.id('science');
select is(pg_temp.status(both_tutors), 'active', 'then it opens') from t;

update public.channels set status = 'archived', archived_at = '2020-01-01' where id = (select both_tutors from t);
select is(pg_temp.start('mum', array['mum', 'tutor', 'tutor2']) ->> 'created', 'false', 'a group archived by hand is found');
select is(pg_temp.status(both_tutors), 'archived', 'and stays closed') from t;

-- ─── Leaving ───
create function pg_temp.leave(who text, channel uuid) returns text language sql as
  $$ select public.leave_group_message(pg_temp.id('org'), channel, pg_temp.id(who)) $$;
select is(pg_temp.leave('mum', family), 'needs_guardian', 'the only parent of a student there stays') from t;
select is(pg_temp.leave('dad', family), 'not_member', 'only people in it can leave') from t;
insert into public.channel_members (org_id, channel_id, profile_id) select pg_temp.id('org'), family, pg_temp.id('dad') from t;
select is(pg_temp.leave('mum', family), 'left', 'a parent can leave when the other one is there') from t;
select is(pg_temp.leave('mum', family), 'not_member', 'once') from t;
select is((pg_temp.start('mum', array['mum', 'kid', 'tutor']) ->> 'created'), 'true', 'the same people can start again');
select is(pg_temp.status(family), 'active', 'the rest carry on') from t;
select is(pg_temp.leave('staff', colleagues) || pg_temp.leave('tutor', colleagues), 'leftleft', 'colleagues can leave') from t;
select is(pg_temp.status(colleagues), 'archived', 'nobody is left talking alone') from t;

select * from finish();
rollback;

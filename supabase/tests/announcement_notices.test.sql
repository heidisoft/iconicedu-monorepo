begin;
create extension if not exists pgtap with schema extensions;
select plan(8);
-- Synthetic people only.
create function pg_temp.id(name text) returns uuid language sql immutable as
  $$ select md5('announcement-notices-test:' || name)::uuid $$;
insert into public.orgs (id, name, slug) values (pg_temp.id('org'), 'Notices', 'announcement-notices-test');
insert into public.accounts (id, org_id, status) values (pg_temp.id('staff-account'), pg_temp.id('org'), 'active');
insert into public.profiles (id, org_id, account_id, kind, display_name, avatar_source, timezone)
values (pg_temp.id('staff'), pg_temp.id('org'), pg_temp.id('staff-account'), 'staff', 'Staff', 'seed', 'UTC');
insert into public.channels (id, org_id, kind, topic, visibility, purpose, posting_policy_kind)
values (pg_temp.id('lounge'), pg_temp.id('org'), 'channel', 'Lounge', 'private', 'general', 'members-only');
create temp table news as
  select id from public.channels where org_id = pg_temp.id('org') and purpose = 'announcements';

create function pg_temp.post(channel uuid, urgent boolean, ask boolean, parent uuid default null)
returns uuid language sql as $$
  insert into public.messages (org_id, channel_id, sender_profile_id, type, visibility_type,
                               is_urgent, asks_acknowledgement, thread_parent_id)
  values (pg_temp.id('org'), channel, pg_temp.id('staff'), 'text', 'all', urgent, ask, parent)
  returning id $$;

create temp table posted as select pg_temp.post((select id from news), true, true) as id;
select ok((select is_urgent and asks_acknowledgement from public.messages where id = (select id from posted)),
  'an announcement can be urgent and ask to be confirmed');
select throws_ok($$ select pg_temp.post(pg_temp.id('lounge'), true, false) $$, '22023', null,
  'another channel cannot be urgent');
select throws_ok($$ select pg_temp.post(pg_temp.id('lounge'), false, true) $$, '22023', null,
  'nor ask to be confirmed');
select throws_ok($$ select pg_temp.post((select id from news), true, false, (select id from posted)) $$, '22023', null,
  'a reply is never urgent');
select lives_ok($$ select pg_temp.post(pg_temp.id('lounge'), false, false) $$, 'ordinary messages are unaffected');
select throws_ok($$ insert into public.scheduled_messages (org_id, channel_id, sender_profile_id, content, send_at, is_urgent)
  values (pg_temp.id('org'), pg_temp.id('lounge'), pg_temp.id('staff'), 'x', now() + interval '1 day', true) $$,
  '22023', null, 'a scheduled message follows the same rule');

insert into public.message_acknowledgements (org_id, message_id, profile_id)
select pg_temp.id('org'), id, pg_temp.id('staff') from posted;
select ok(not has_table_privilege('authenticated', 'public.message_acknowledgements', 'select'),
  'only the API reads who confirmed');
delete from public.messages where id = (select id from posted);
select is((select count(*) from public.message_acknowledgements where profile_id = pg_temp.id('staff')), 0::bigint,
  'confirmations go with their message');

select * from finish();
rollback;

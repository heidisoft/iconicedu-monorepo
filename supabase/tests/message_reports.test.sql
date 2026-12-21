begin;
create extension if not exists pgtap with schema extensions;
select plan(47);
-- Synthetic people only.
create function pg_temp.id(name text) returns uuid language sql immutable as
  $$ select md5('message-reports-test:' || name)::uuid $$;
insert into public.orgs (id, name, slug) values (pg_temp.id('org'), 'Reports', 'message-reports-test');
insert into auth.users (id)
select pg_temp.id(n || '-user') from unnest(array['parent', 'tutor', 'staff', 'child']) n;
insert into public.accounts (id, org_id, auth_user_id, status, onboarding_completed_at)
select pg_temp.id(n || '-account'), pg_temp.id('org'), pg_temp.id(n || '-user'), 'active', now()
  from unnest(array['parent', 'tutor', 'staff', 'child']) n;
insert into public.profiles (id, org_id, account_id, kind, display_name, avatar_source, timezone)
select pg_temp.id(n), pg_temp.id('org'), pg_temp.id(n || '-account'), k::public.profile_kind, n, 'seed', 'UTC'
  from (values ('parent', 'guardian'), ('tutor', 'educator'), ('staff', 'staff'), ('child', 'child')) p(n, k);
insert into public.user_roles (org_id, account_id, role_key)
values (pg_temp.id('org'), pg_temp.id('staff-account'), 'staff');
insert into public.channels (id, org_id, kind, topic, visibility, purpose, posting_policy_kind, dm_key)
values
  (pg_temp.id('dm'), pg_temp.id('org'), 'dm', 'Direct message', 'private', 'general', 'members-only', 'dm:message-reports-test'),
  (pg_temp.id('general'), pg_temp.id('org'), 'channel', 'General', 'private', 'general', 'everyone', null),
  (pg_temp.id('support'), pg_temp.id('org'), 'channel', 'Support', 'public', 'support', 'everyone', null);
insert into public.channel_members (org_id, channel_id, profile_id)
select pg_temp.id('org'), pg_temp.id(c), pg_temp.id(p)
  from (values ('dm', 'parent'), ('dm', 'tutor'), ('general', 'parent'), ('general', 'tutor')) m(c, p);

create function pg_temp.say(name text, sender text, channel text) returns void language sql as $$
  insert into public.messages (id, org_id, channel_id, sender_profile_id, type, visibility_type)
  values (pg_temp.id(name), pg_temp.id('org'), pg_temp.id(channel), pg_temp.id(sender), 'text', 'all');
  insert into public.message_text (message_id, org_id, payload)
  values (pg_temp.id(name), pg_temp.id('org'), jsonb_build_object('text', name)) $$;
select pg_temp.say(m, 'tutor', 'dm') from unnest(array['bad', 'bad2', 'old']) m;

create function pg_temp.report(message text, reporter text, reason text default 'bullying',
                               confidential boolean default false) returns uuid language sql as $$
  select report_id from public.report_message(
    pg_temp.id('org'), pg_temp.id(message), pg_temp.id(reporter), reason, '  Please look  ',
    confidential, '[{"id": "x", "text": "copy"}]') $$;
create function pg_temp.access(channel text, person text) returns jsonb language sql as $$
  select public.resolve_conversation_access(
    pg_temp.id('org'), pg_temp.id(channel), pg_temp.id(person || '-user'), pg_temp.id(person)) $$;
create function pg_temp.events(p_report uuid) returns text language sql as $$
  select string_agg(kind, ',' order by kind) from public.message_report_events where report_id = p_report $$;
create function pg_temp.audits(p_action text) returns bigint language sql as $$
  select count(*) from public.org_audit_events where org_id = pg_temp.id('org') and action = p_action $$;

-- ─── Privileges ───
select ok(not has_table_privilege('authenticated', 'public.message_reports', 'select'),
  'signed-in people cannot read reports');
select ok(not has_table_privilege('authenticated', 'public.posting_restrictions', 'select'),
  'nor who is paused');
select ok(not has_table_privilege('service_role', 'public.message_reports', 'update'),
  'even the API changes a report only through the functions');
select ok(not has_function_privilege('authenticated', f, 'execute'), f || ' is for the API only')
  from unnest(array[
    'public.report_message(uuid, uuid, uuid, text, text, boolean, jsonb)',
    'public.act_on_message_report(uuid, uuid, text, integer)',
    'public.lift_member_restriction(uuid, uuid, uuid, text)',
    'public.take_rate_limit(uuid, text, integer, integer)',
    'public.is_posting_restricted(uuid, uuid)']) f;

-- ─── Reporting ───
create temp table r as select
  pg_temp.report('bad', 'parent') as parent_report,
  pg_temp.report('bad', 'staff') as staff_report,
  pg_temp.report('bad', 'child', 'child_safety', true) as safety_report;
select is((select subject_profile_id from public.message_reports, r where id = parent_report),
  pg_temp.id('tutor'), 'a report names who wrote the message');
select is((select note from public.message_reports, r where id = parent_report), 'Please look', 'with a tidy note');
select is((select is_new from public.report_message(pg_temp.id('org'), pg_temp.id('bad'), pg_temp.id('parent'),
  'spam', null, false, '[]')), false, 'reporting it again finds the first report');
select is((select count(*) from public.message_reports where message_id = pg_temp.id('bad')), 3::bigint,
  'so each person has one open report');
select is(pg_temp.events((select parent_report from r)), 'reported', 'the history starts');
select throws_ok($$ select * from public.report_message(md5('another org')::uuid, pg_temp.id('bad'),
  pg_temp.id('parent'), 'spam', null, false, '[]') $$, 'P0002', null, 'another organization''s message is not found');
select throws_ok($$ select pg_temp.report('bad2', 'parent', 'because') $$, '23514', null, 'an unknown reason is refused');

-- ─── Removing from a direct message ───
insert into public.activity_events (id, org_id, event_type, occurred_at, source_kind, scope, object_ref, payload)
values (pg_temp.id('event'), pg_temp.id('org'), 'message.posted', now(), 'profile', '{"kind": "global"}',
  jsonb_build_object('kind', 'message', 'id', pg_temp.id('bad')), '{}');
select is((pg_temp.access('dm', 'staff') ->> 'canModerate')::boolean, false,
  'moderators still have no delete of their own in a direct message');
select public.act_on_message_report((select parent_report from r), pg_temp.id('staff'), 'remove');
select isnt((select deleted_at from public.messages where id = pg_temp.id('bad')), null,
  'an open report lets staff remove the message');
select is((select deleted_by from public.messages where id = pg_temp.id('bad')), pg_temp.id('staff'), 'in their name');
select isnt((select deleted_at from public.activity_events where id = pg_temp.id('event')), null,
  'its copies in notifications go too');
select is(pg_temp.audits('message.moderated'), 1::bigint, 'and the audit log says so');
select ok((select not details ? 'reason' from public.org_audit_events
  where org_id = pg_temp.id('org') and action = 'message.moderated'), 'without giving the reason away');
select throws_ok($$ select public.act_on_message_report((select parent_report from r), pg_temp.id('staff'), 'remove') $$,
  'P0001', 'This message is already deleted', 'it cannot be removed twice');

-- ─── Pausing ───
select is(pg_temp.access('general', 'tutor') ->> 'canPost', 'true', 'the tutor can post');
select throws_ok($$ select public.act_on_message_report((select parent_report from r), pg_temp.id('staff'), 'pause') $$,
  'P0001', 'Choose how long to pause posting', 'a pause needs a length');
select public.act_on_message_report((select parent_report from r), pg_temp.id('staff'), 'pause', 24);
select is(pg_temp.access(c, 'tutor') ->> 'reason', 'restricted', 'a paused person cannot post in ' || c)
  from unnest(array['dm', 'general']) c;
select is(pg_temp.access('general', 'tutor') - array['mode', 'reason', 'isMember', 'canLeave', 'canJoin'],
  '{"canRead": true, "canPost": false, "canReply": false, "canReact": false, "canUpload": false, "canPin": false, "canModerate": false, "canAddPeople": false, "needsAgreement": false}'::jsonb,
  'or do anything but read');
select is(pg_temp.access('support', 'tutor') ->> 'canPost', 'true', 'but can still ask support');
select is(pg_temp.access('general', 'parent') ->> 'canPost', 'true', 'and nobody else is affected');
select public.act_on_message_report((select parent_report from r), pg_temp.id('staff'), 'pause', 1);
select is((select count(*) from public.posting_restrictions
  where account_id = pg_temp.id('tutor-account') and lifted_at is null), 1::bigint, 'a new pause replaces the old one');
select ok(public.lift_member_restriction(pg_temp.id('org'), pg_temp.id('tutor-account'), pg_temp.id('staff'), 'pause'),
  'staff can end it early');
select is(pg_temp.access('general', 'tutor') ->> 'canPost', 'true', 'and they can post again');
select ok(not public.lift_member_restriction(pg_temp.id('org'), pg_temp.id('tutor-account'), pg_temp.id('staff'), 'pause'),
  'lifting nothing says so');

-- ─── Suspending ───
select public.act_on_message_report((select parent_report from r), pg_temp.id('staff'), 'suspend');
select is(pg_temp.access('support', 'tutor') ->> 'reason', 'inactive_account', 'a suspended person has no access');
select public.lift_member_restriction(pg_temp.id('org'), pg_temp.id('tutor-account'), pg_temp.id('staff'), 'suspension');
select is((select status::text from public.accounts where id = pg_temp.id('tutor-account')), 'active', 'until restored');

-- ─── Retention holds an open report ───
update public.messages set deleted_at = now() - interval '60 days' where id in (pg_temp.id('bad'), pg_temp.id('old'));
select public.purge_deleted_message_content();
select isnt((select content_purged_at from public.messages where id = pg_temp.id('old')), null, 'old deleted messages are erased');
select is((select content_purged_at from public.messages where id = pg_temp.id('bad')), null, 'but not one in an open report');

-- ─── Closing ───
select public.act_on_message_report((select staff_report from r), pg_temp.id('staff'), 'close');
select is((select string_agg(distinct status || ':' || outcome, ',') from public.message_reports, r
  where id in (parent_report, staff_report)), 'closed:actioned', 'closing settles every report of the message');
select is((select status from public.message_reports, r where id = safety_report), 'open',
  'except a confidential one, which others handle');
select is(pg_temp.events((select parent_report from r)),
  'account_suspended,closed,message_removed,posting_paused,posting_paused,reported', 'the history keeps every action');
select throws_ok($$ select public.act_on_message_report((select staff_report from r), pg_temp.id('staff'), 'suspend') $$,
  'P0001', 'This report is already closed', 'a closed report allows nothing');
select public.act_on_message_report((select safety_report from r), pg_temp.id('staff'), 'close');
select is((select outcome from public.message_reports, r where id = safety_report), 'dismissed', 'closing without acting dismisses');
select public.purge_deleted_message_content();
select isnt((select content_purged_at from public.messages where id = pg_temp.id('bad')), null, 'then the message is erased');
select is((select jsonb_array_length(evidence) from public.message_reports, r where id = parent_report), 1,
  'the copy is kept for the retention period after closing');
update public.message_reports set closed_at = now() - interval '31 days' where id = (select parent_report from r);
select public.purge_deleted_message_content();
select is((select evidence::text || coalesce(note, '') from public.message_reports, r where id = parent_report), '[]',
  'and then erased too');

-- ─── Limits ───
select is((select array_agg(public.take_rate_limit(pg_temp.id('tutor'), 'test', 2, 86400)) from generate_series(1, 3)),
  array[true, true, false], 'a limit stops at its number');
select ok(public.take_rate_limit(pg_temp.id('parent'), 'test', 2, 86400), 'and counts each person separately');

select * from finish();
rollback;

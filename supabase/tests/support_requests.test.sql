begin;
create extension if not exists pgtap with schema extensions;
select plan(44);
-- Synthetic people only.
create function pg_temp.id(name text) returns uuid language sql immutable as
  $$ select md5('support-requests-test:' || name)::uuid $$;
insert into public.orgs (id, name, slug) values (pg_temp.id('org'), 'Support', 'support-requests-test');
insert into auth.users (id)
select pg_temp.id(n || '-user') from unnest(array['parent', 'other', 'tutor', 'staff', 'owner', 'admin']) n;
insert into public.accounts (id, org_id, auth_user_id, status, onboarding_completed_at)
select pg_temp.id(n || '-account'), pg_temp.id('org'), pg_temp.id(n || '-user'), 'active', now()
  from unnest(array['parent', 'other', 'tutor', 'staff', 'owner', 'admin']) n;
insert into public.profiles (id, org_id, account_id, kind, display_name, avatar_source, timezone)
select pg_temp.id(n), pg_temp.id('org'), pg_temp.id(n || '-account'), k::public.profile_kind, n, 'seed', 'UTC'
  from (values ('parent', 'guardian'), ('other', 'guardian'), ('tutor', 'educator'),
               ('staff', 'staff'), ('owner', 'staff'), ('admin', 'staff')) p(n, k);
insert into public.user_roles (org_id, account_id, role_key) values
  (pg_temp.id('org'), pg_temp.id('staff-account'), 'staff'),
  (pg_temp.id('org'), pg_temp.id('owner-account'), 'owner'),
  (pg_temp.id('org'), pg_temp.id('admin-account'), 'admin');
insert into public.channels (id, org_id, kind, topic, visibility, purpose, posting_policy_kind, created_by_profile_id)
values
  (pg_temp.id('support'), pg_temp.id('org'), 'channel', 'Support', 'public', 'support', 'everyone', null),
  (pg_temp.id('classes'), pg_temp.id('org'), 'channel', 'Class Requests · parent', 'private', 'chass-requests',
   'members-only', pg_temp.id('parent'));

create function pg_temp.say(name text, sender text, channel text, parent text default null,
                            at timestamptz default now()) returns uuid language sql as $$
  insert into public.messages (id, org_id, channel_id, sender_profile_id, type, visibility_type,
                               thread_parent_id, created_at)
  values (pg_temp.id(name), pg_temp.id('org'), pg_temp.id(channel), pg_temp.id(sender), 'text', 'all',
          case when parent is null then null else pg_temp.id(parent) end, at)
  returning id $$;
create function pg_temp.req(message text) returns public.support_requests language sql as $$
  select r.* from public.support_request_messages srm
    join public.support_requests r on r.id = srm.request_id
   where srm.message_id = pg_temp.id(message) $$;
create function pg_temp.requests() returns bigint language sql as $$
  select count(*) from public.support_requests where org_id = pg_temp.id('org') $$;

-- ─── Privileges ───
select ok(not has_table_privilege('authenticated', 'public.support_requests', 'select'),
  'signed-in people cannot read requests directly');
select ok(not has_table_privilege('authenticated', 'public.support_request_notes', 'select'),
  'nor internal notes');
select ok(not has_function_privilege('authenticated', 'public.support_track_message(uuid)', 'execute'),
  'nor move a request along');

-- ─── A question and its answers ───
select pg_temp.say('q1', 'parent', 'support', null, now() - interval '40 days');
select is((pg_temp.req('q1')).status, 'new'::public.support_request_status, 'a question opens a new request');
select is((pg_temp.req('q1')).requester_profile_id, pg_temp.id('parent'), 'asked by its sender');
select is((pg_temp.req('q1')).root_message_id, pg_temp.id('q1'), 'starting at the question');
select pg_temp.say('q1b', 'parent', 'support', null, now() - interval '40 days' + interval '1 minute');
select is((pg_temp.req('q1b')).id, (pg_temp.req('q1')).id, 'a follow-up before anyone answers joins it');
select is(pg_temp.requests(), 1::bigint, 'so there is still one request');
select pg_temp.say('a1', 'staff', 'support', 'q1', now() - interval '40 days' + interval '1 hour');
select is((pg_temp.req('q1')).status, 'waiting'::public.support_request_status, 'a staff reply waits on the requester');
select is((pg_temp.req('q1')).first_response_at, now() - interval '40 days' + interval '1 hour',
  'and records the first response');
select pg_temp.say('r1', 'parent', 'support', 'q1', now() - interval '40 days' + interval '2 hours');
select is((pg_temp.req('q1')).status, 'open'::public.support_request_status, 'the requester''s reply opens it again');
select pg_temp.say('a2', 'staff', 'support', 'q1b', now() - interval '40 days' + interval '3 hours');
select is((pg_temp.req('a2')).id, (pg_temp.req('q1')).id, 'a reply to the follow-up belongs to the same request');
select pg_temp.say('q2', 'parent', 'support', null, now() - interval '39 days');
select isnt((pg_temp.req('q2')).id, (pg_temp.req('q1')).id, 'a new question after an answer is a new request');
select is((select count(*) from public.support_request_events where request_id = (pg_temp.req('q1')).id), 4::bigint,
  'its history has created, waiting, open and waiting again');

-- ─── Resolving and reopening ───
update public.support_requests set status = 'resolved', resolved_at = now() - interval '3 days'
 where id = (pg_temp.req('q1')).id;
select pg_temp.say('r2', 'parent', 'support', 'q1');
select is((pg_temp.req('q1')).status, 'open'::public.support_request_status, 'a reply within 14 days reopens it');
select is((pg_temp.req('q1')).resolved_at, null, 'and clears when it was resolved');
update public.support_requests set status = 'resolved', resolved_at = now() - interval '20 days',
       category = 'billing'
 where id = (pg_temp.req('q1')).id;
select pg_temp.say('r3', 'parent', 'support', 'q1');
select is((pg_temp.req('r3')).continued_from_request_id, (pg_temp.req('q1')).id,
  'a reply after 14 days opens a new request, linked to the old one');
select is((pg_temp.req('r3')).category, 'billing', 'keeping its category');
select is((pg_temp.req('q1')).status, 'resolved'::public.support_request_status, 'the old one stays resolved');
select pg_temp.say('a3', 'staff', 'support', 'q1');
select is((pg_temp.req('a3')).id, (pg_temp.req('r3')).id, 'later replies in the thread go to the newest request');
select is(public.support_track_message(pg_temp.id('a3')), (pg_temp.req('r3')).id, 'tracking twice changes nothing');

-- ─── Class requests ───
select pg_temp.say('c1', 'parent', 'classes');
select is((pg_temp.req('c1')).category, 'class_request', 'a class request is a request in its own category');
select pg_temp.say('c2', 'staff', 'classes');
select is((pg_temp.req('c2')).id, (pg_temp.req('c1')).id, 'the whole channel is one request');
select is((pg_temp.req('c1')).status, 'waiting'::public.support_request_status, 'answered by staff');

-- ─── Ordinary channels are left alone ───
insert into public.channels (id, org_id, kind, topic, visibility, purpose, posting_policy_kind)
values (pg_temp.id('lounge'), pg_temp.id('org'), 'channel', 'Lounge', 'private', 'general', 'everyone');
select pg_temp.say('l1', 'parent', 'lounge');
select is((pg_temp.req('l1')).id, null, 'messages elsewhere are not support requests');

-- ─── Staff actions ───
select ok(not has_function_privilege('authenticated', 'public.update_support_request(uuid,uuid,jsonb)', 'execute'),
  'signed-in people cannot change a request directly');
select is((public.update_support_request((pg_temp.req('c1')).id, pg_temp.id('staff'),
  jsonb_build_object('assigneeProfileId', pg_temp.id('staff'), 'priority', 'high'))).assignee_profile_id,
  pg_temp.id('staff'), 'staff assign a request');
select is((pg_temp.req('c1')).priority, 'high'::public.support_request_priority, 'and set its priority in the same change');
select is((select array_agg(kind order by kind) from public.support_request_events
            where request_id = (pg_temp.req('c1')).id and kind in ('assigned', 'priority')),
  array['assigned', 'priority'], 'each change is in its history');
select is((public.update_support_request((pg_temp.req('c1')).id, pg_temp.id('staff'),
  '{"status": "resolved"}'::jsonb)).resolved_at is not null, true, 'resolving records when');
select is((select count(*) from public.support_request_events where request_id = (pg_temp.req('c1')).id), 5::bigint,
  'and changing nothing adds nothing');
select ok(public.add_support_request_note((pg_temp.req('c1')).id, pg_temp.id('staff'), '  Called the family  ') is not null,
  'staff add an internal note');
select is((select body from public.support_request_notes where request_id = (pg_temp.req('c1')).id), 'Called the family',
  'kept apart from the messages');
select throws_ok(format('select public.add_support_request_note(%L, %L, %L)', (pg_temp.req('c1')).id, pg_temp.id('staff'), '   '),
  '23514', null, 'an empty note is refused');

-- "Still need help"
select is(public.reopen_support_request((pg_temp.req('c1')).id, pg_temp.id('parent')), (pg_temp.req('c1')).id,
  'a requester reopens a recently resolved request');
update public.support_requests set status = 'resolved', resolved_at = now() - interval '30 days'
 where id = (pg_temp.req('c1')).id;
create temp table reopened as
  select public.reopen_support_request((pg_temp.req('c1')).id, pg_temp.id('parent')) as id;
select is((select r.continued_from_request_id from public.support_requests r join reopened o on o.id = r.id),
  (pg_temp.req('c1')).id, 'an old one continues as a new request');

-- ─── Who can read a question ───
create temp table seen(person text, n bigint);
grant insert on seen to authenticated;
create function pg_temp.look() returns void language plpgsql as $$
declare p text;
begin
  delete from seen;
  foreach p in array array['parent', 'other', 'tutor', 'staff', 'owner', 'admin'] loop
    perform set_config('request.jwt.claims',
      json_build_object('sub', md5('support-requests-test:' || p || '-user')::uuid, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into seen select p, count(*) from public.messages where id = md5('support-requests-test:q2')::uuid;
    reset role;
  end loop;
end $$;
select pg_temp.look();
select is((select n from seen where person = 'parent'), 1::bigint, 'the requester reads their question');
select is((select n from seen where person = 'other'), 0::bigint, 'another parent does not');
select is((select n from seen where person = 'tutor'), 0::bigint, 'nor a tutor');
select is((select n from seen where person = 'staff'), 1::bigint, 'staff who answer support do');
select is((select n from seen where person = 'admin'), 0::bigint, 'admins do not, unless given Answer support questions');

update public.support_requests set category = 'confidential' where id = (pg_temp.req('q2')).id;
select pg_temp.look();
select is((select n from seen where person = 'staff'), 0::bigint, 'a confidential request is hidden from staff');
select is((select n from seen where person = 'owner'), 1::bigint, 'and kept for the owner');
select is((select n from seen where person = 'parent'), 1::bigint, 'and its requester');

select * from finish();
rollback;

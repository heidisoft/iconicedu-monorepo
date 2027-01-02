begin;
create extension if not exists pgtap with schema extensions;
select plan(37);
-- Synthetic people only. "new" has not finished signing up yet.
create function pg_temp.id(name text) returns uuid language sql immutable as
  $$ select md5('channel-audiences-test:' || name)::uuid $$;
insert into public.orgs (id, name, slug) values (pg_temp.id('org'), 'Audiences', 'channel-audiences-test');
insert into auth.users (id)
select pg_temp.id(n || '-user') from unnest(array['parent', 'new', 'tutor', 'kid', 'staff']) n;
insert into public.accounts (id, org_id, auth_user_id, status, onboarding_completed_at)
select pg_temp.id(n || '-account'), pg_temp.id('org'), pg_temp.id(n || '-user'), 'active',
       case when n = 'new' then null else now() end
  from unnest(array['parent', 'new', 'tutor', 'kid', 'staff']) n;
insert into public.profiles (id, org_id, account_id, kind, display_name, avatar_source, timezone)
select pg_temp.id(n), pg_temp.id('org'), pg_temp.id(n || '-account'), k::public.profile_kind, n, 'seed', 'UTC'
  from (values ('parent', 'guardian'), ('new', 'guardian'), ('tutor', 'educator'),
               ('kid', 'child'), ('staff', 'staff')) p(n, k);

insert into public.channels (id, org_id, kind, topic, visibility, purpose, posting_policy_kind, join_mode, audience_kinds)
values
  (pg_temp.id('news'), pg_temp.id('org'), 'channel', 'Announcements', 'private', 'announcements',
   'staff-only', 'automatic', array['guardian', 'educator']::public.profile_kind[]),
  (pg_temp.id('parents'), pg_temp.id('org'), 'channel', 'Parents', 'public', 'general',
   'members-only', 'open', array['guardian', 'staff']::public.profile_kind[]);

create function pg_temp.members(channel text) returns text[] language sql as $$
  select coalesce(array_agg(p.display_name order by p.display_name), '{}')
    from public.channel_members cm join public.profiles p on p.id = cm.profile_id
   where cm.channel_id = pg_temp.id(channel) and cm.deleted_at is null $$;
create function pg_temp.access(person text, channel text) returns jsonb language sql as $$
  select public.resolve_conversation_access(pg_temp.id('org'), pg_temp.id(channel),
           pg_temp.id(person || '-user'), pg_temp.id(person)) $$;

-- ─── Privileges ───
select ok(not has_function_privilege('authenticated', 'public.sync_automatic_channel_members(uuid,uuid)', 'execute'),
  'signed-in people cannot change who is in a channel');
select ok(has_function_privilege('service_role', 'public.sync_automatic_channel_members(uuid,uuid)', 'execute'),
  'the API can repair members');

-- ─── Automatic members ───
select is(pg_temp.members('news'), array['parent', 'tutor'], 'a new automatic channel fills with its audience, signed up and active');
update public.accounts set onboarding_completed_at = now() where id = pg_temp.id('new-account');
select is(pg_temp.members('news'), array['new', 'parent', 'tutor'], 'a parent is added on finishing sign-up');
update public.accounts set status = 'suspended' where id = pg_temp.id('tutor-account');
select is(pg_temp.members('news'), array['new', 'parent'], 'a suspended tutor is removed');
select ok((select deleted_at is not null from public.channel_members
            where channel_id = pg_temp.id('news') and profile_id = pg_temp.id('tutor')),
  'their membership is kept, marked removed');
update public.accounts set status = 'active' where id = pg_temp.id('tutor-account');
select is(pg_temp.members('news'), array['new', 'parent', 'tutor'], 'they come back when reinstated');
select is((select count(*) from public.channel_members
            where channel_id = pg_temp.id('news') and profile_id = pg_temp.id('tutor')), 1::bigint,
  'with the same membership');
update public.profiles set deleted_at = now() where id = pg_temp.id('new');
select is(pg_temp.members('news'), array['parent', 'tutor'], 'a deleted profile is removed');
update public.profiles set kind = 'staff' where id = pg_temp.id('parent');
select is(pg_temp.members('news'), array['tutor'], 'changing kind out of the audience removes them');
update public.profiles set kind = 'guardian' where id = pg_temp.id('parent');
update public.channels set audience_kinds = null where id = pg_temp.id('news');
select is(pg_temp.members('news'), array['kid', 'parent', 'staff', 'tutor'], 'no audience means everyone');
update public.channels set audience_kinds = array['guardian']::public.profile_kind[] where id = pg_temp.id('news');
select is(pg_temp.members('news'), array['parent'], 'narrowing the audience removes the rest');

-- The nightly repair puts back what a trigger could not see.
update public.channel_members set deleted_at = now()
 where channel_id = pg_temp.id('news') and profile_id = pg_temp.id('parent');
select is(public.sync_automatic_channel_members() -> 'added', '1'::jsonb, 'the repair adds a missing member');
select is(pg_temp.members('news'), array['parent'], 'and the members match again');
select is(pg_temp.members('parents'), '{}'::text[], 'nobody is put in an open channel');

-- ─── Rules ───
select throws_ok($$ insert into public.channels (org_id, kind, topic, visibility, purpose, posting_policy_kind, join_mode, dm_key)
  values (pg_temp.id('org'), 'dm', 'x', 'private', 'general', 'members-only', 'open', 'x') $$,
  '23514', null, 'a direct message is by invitation');
select throws_ok($$ insert into public.channels (org_id, kind, topic, visibility, purpose, posting_policy_kind, join_mode)
  values (pg_temp.id('org'), 'channel', 'x', 'public', 'support', 'members-only', 'automatic') $$,
  '23514', null, 'support is by invitation');
select throws_ok($$ insert into public.channels (org_id, kind, topic, visibility, purpose, posting_policy_kind, join_mode, audience_kinds)
  values (pg_temp.id('org'), 'channel', 'x', 'private', 'general', 'members-only', 'automatic', '{}') $$,
  '23514', null, 'an audience names someone');

-- ─── Finding open channels ───
select is((pg_temp.access('parent', 'parents') ->> 'canJoin')::boolean, true, 'a parent can join the parents channel');
select is((pg_temp.access('tutor', 'parents') ->> 'canJoin')::boolean, false, 'a tutor cannot');
select is((pg_temp.access('parent', 'news') ->> 'canLeave')::boolean, false, 'nobody leaves an automatic channel');
insert into public.channel_members (org_id, channel_id, profile_id)
values (pg_temp.id('org'), pg_temp.id('parents'), pg_temp.id('staff'));
select is((pg_temp.access('staff', 'parents') ->> 'canLeave')::boolean, true, 'a member can leave an open channel');

create temp table found(person text, n bigint);
grant insert on found to authenticated;
do $$
declare p text;
begin
  foreach p in array array['parent', 'tutor'] loop
    perform set_config('request.jwt.claims',
      json_build_object('sub', md5('channel-audiences-test:' || p || '-user')::uuid, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into found select p, count(*) from public.channels where id = md5('channel-audiences-test:parents')::uuid;
    reset role;
  end loop;
end;
$$;
select is((select n from found where person = 'parent'), 1::bigint, 'the audience can find an open channel');
select is((select n from found where person = 'tutor'), 0::bigint, 'others cannot');

-- ─── Browse channels ───
select is((select array_agg(topic::text) from public.channel_directory(pg_temp.id('org'), pg_temp.id('parent'))),
  array['Parents'], 'a parent finds the parents channel');
select is((select count(*) from public.channel_directory(pg_temp.id('org'), pg_temp.id('tutor'))), 0::bigint,
  'a tutor does not');
select is((select is_member from public.channel_directory(pg_temp.id('org'), pg_temp.id('staff'))), true,
  'it says who is already in');
select is(public.leave_open_channel(pg_temp.id('org'), pg_temp.id('news'), pg_temp.id('parent')), 'not_open',
  'nobody leaves an automatic channel');
insert into public.scheduled_messages (org_id, channel_id, sender_profile_id, content, send_at)
values (pg_temp.id('org'), pg_temp.id('parents'), pg_temp.id('staff'), 'Later', now() + interval '1 day');
select is(public.leave_open_channel(pg_temp.id('org'), pg_temp.id('parents'), pg_temp.id('staff')), 'left',
  'a member leaves an open channel');
select is((select status from public.scheduled_messages where channel_id = pg_temp.id('parents')), 'canceled',
  'and what they scheduled there is cancelled');
select is(public.leave_open_channel(pg_temp.id('org'), pg_temp.id('parents'), pg_temp.id('staff')), 'not_member',
  'leaving twice says so');

-- ─── Every organization has announcements ───
create temp table org_news as
  select id from public.channels
   where org_id = pg_temp.id('org') and purpose = 'announcements' and topic = 'Announcements'
     and id <> pg_temp.id('news');
select is((select count(*) from org_news), 1::bigint, 'a new organization gets an Announcements channel');
select is((select join_mode::text || ' ' || audience_kinds::text || ' ' || posting_policy_kind::text
             from public.channels where id = (select id from org_news)),
  'automatic {guardian,educator,staff} staff-only', 'for parents, tutors and staff; staff post');
select is(public.ensure_org_announcements(pg_temp.id('org')),
  (select id from public.channels where org_id = pg_temp.id('org') and purpose = 'announcements'
    order by created_at limit 1),
  'asking again finds the one it has');
select ok(not has_function_privilege('authenticated', 'public.ensure_org_announcements(uuid)', 'execute'),
  'signed-in people cannot make one');

-- Done when (plan, Phase 3): a new parent sees announcements on first login, and a
-- suspended tutor loses them.
insert into public.accounts (id, org_id, status) values (pg_temp.id('newer-account'), pg_temp.id('org'), 'invited');
insert into public.profiles (id, org_id, account_id, kind, display_name, avatar_source, timezone)
values (pg_temp.id('newer'), pg_temp.id('org'), pg_temp.id('newer-account'), 'guardian', 'newer', 'seed', 'UTC');
update public.accounts set status = 'active', onboarding_completed_at = now() where id = pg_temp.id('newer-account');
select ok(pg_temp.id('newer') in (select profile_id from public.channel_members
            where channel_id = (select id from org_news) and deleted_at is null),
  'a new parent is in announcements once signed up');
update public.accounts set status = 'suspended' where id = pg_temp.id('tutor-account');
select ok(pg_temp.id('tutor') not in (select profile_id from public.channel_members
            where channel_id = (select id from org_news) and deleted_at is null),
  'a suspended tutor is not');

select * from finish();
rollback;

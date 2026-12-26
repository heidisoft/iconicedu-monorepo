-- Conversations are written only by apps/api (ADR-004, ADR-028 §4). A signed-in
-- browser or phone can read what row-level security allows and write nothing, so
-- nobody can enter, change or erase a conversation by calling the database.
begin;
create extension if not exists pgtap with schema extensions;
select plan(39);

-- Suffixes: 01 parent, 02 their tutor, 03 another tutor (outsider), 04 staff
-- observer, 05 student, 06 suspended parent who is a member, 07 owner.
insert into public.orgs(id, name, slug)
values ('d1000000-0000-4000-8000-000000000001', 'Write boundaries', 'write-boundaries');
insert into auth.users(id)
select ('d2000000-0000-4000-8000-0000000000' || n)::uuid from unnest(array['01','02','03','04','05','06','07']) n;
insert into public.accounts(id, org_id, auth_user_id, status)
select ('d3000000-0000-4000-8000-0000000000' || n)::uuid, 'd1000000-0000-4000-8000-000000000001', ('d2000000-0000-4000-8000-0000000000' || n)::uuid,
       (case when n = '06' then 'suspended' else 'active' end)::public.account_status
  from unnest(array['01','02','03','04','05','06','07']) n;
insert into public.profiles(id, org_id, account_id, kind, display_name, avatar_source, timezone)
select ('d4000000-0000-4000-8000-0000000000' || n)::uuid, 'd1000000-0000-4000-8000-000000000001', ('d3000000-0000-4000-8000-0000000000' || n)::uuid, k::public.profile_kind, 'Person ' || n, 'seed', 'UTC'
  from (values ('01','guardian'),('02','educator'),('03','educator'),('04','staff'),('05','child'),('06','guardian'),('07','staff')) v(n, k);
insert into public.user_roles(org_id, account_id, role_key) values
  ('d1000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000004', 'staff'),
  ('d1000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000007', 'owner');

-- 01 a private DM, 02 a public channel, 03 an ordinary private channel.
insert into public.channels(id, org_id, kind, topic, visibility, purpose, dm_key) values
  ('d5000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 'dm', 'DM', 'private', 'general', 'dm:boundaries'),
  ('d5000000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-000000000001', 'channel', 'Announcements', 'public', 'announcements', null),
  ('d5000000-0000-4000-8000-000000000003', 'd1000000-0000-4000-8000-000000000001', 'channel', 'Class', 'private', 'learning-space', null);
insert into public.channel_members(org_id, channel_id, profile_id)
select 'd1000000-0000-4000-8000-000000000001', ('d5000000-0000-4000-8000-0000000000' || c)::uuid, ('d4000000-0000-4000-8000-0000000000' || p)::uuid
  from (values ('01','01'),('01','02'),('03','01'),('03','02'),('03','05'),('03','06')) v(c, p);

insert into public.messages(id, org_id, channel_id, sender_profile_id, type, visibility_type) values
  ('d6000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000002', 'text', 'all');
insert into public.message_text(message_id, org_id, payload)
values ('d6000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', '{"text":"Original words"}');
insert into public.threads(id, org_id, channel_id, parent_message_id)
values ('d7000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000001', 'd6000000-0000-4000-8000-000000000001');

create function pg_temp.sign_in(p_suffix text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', 'd2000000-0000-4000-8000-0000000000' || p_suffix, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end;
$$;

-- ---------------------------------------------------------------------------
-- No conversation table can be written with a user's own session.
-- ---------------------------------------------------------------------------
select ok(
  not has_table_privilege('authenticated', 'public.' || t, 'INSERT, UPDATE, DELETE, TRUNCATE')
  and not has_table_privilege('anon', 'public.' || t, 'INSERT, UPDATE, DELETE, TRUNCATE'),
  t || ' cannot be written with a user session'
)
from unnest(array[
  'channels', 'channel_members', 'channel_capabilities', 'messages', 'message_text',
  'message_file', 'message_image', 'message_reactions', 'message_reaction_counts',
  'threads', 'thread_participants', 'channel_files', 'channel_media',
  'support_thread_assignments', 'learning_space_channels'
]) t;
select is(
  (select count(*)::int
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'message\_%'
      and c.relname <> 'message_saves'
      and has_table_privilege('authenticated', c.oid, 'INSERT, UPDATE, DELETE')),
  0, 'No message payload table can be written with a user session'
);

-- ---------------------------------------------------------------------------
-- SEC-01, SEC-02: a tutor is not a manager of every conversation.
-- ---------------------------------------------------------------------------
select pg_temp.sign_in('03');
select throws_ok(
  $$insert into public.channel_members(org_id, channel_id, profile_id) values ('d1000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000003')$$,
  '42501', null, 'A tutor cannot add themselves to a private direct message'
);
select throws_ok(
  $$update public.channels set visibility = 'public' where id = 'd5000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'A tutor cannot make a private direct message public'
);
select throws_ok(
  $$update public.channels set topic = 'Changed' where id = 'd5000000-0000-4000-8000-000000000002'$$,
  '42501', null, 'A tutor cannot rename the announcements channel'
);
select throws_ok(
  $$insert into public.channel_members(org_id, channel_id, profile_id) values ('d1000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000002', 'd4000000-0000-4000-8000-000000000003')$$,
  '42501', null, 'Joining a public channel goes through the API'
);
select is((select count(*)::int from public.messages), 0, 'A tutor outside the conversation reads none of it');
reset role;

-- ---------------------------------------------------------------------------
-- SEC-03, SEC-04: nobody erases a message, their own or anyone else's.
-- ---------------------------------------------------------------------------
select pg_temp.sign_in('01');
select is(
  (select payload ->> 'text' from public.message_text where message_id = 'd6000000-0000-4000-8000-000000000001'),
  'Original words', 'A parent in the conversation still reads the message'
);
select throws_ok(
  $$delete from public.message_text where message_id = 'd6000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'A parent cannot erase the text of a tutor''s message'
);
-- SEC-06, SEC-07: conversations are started through the API.
select throws_ok(
  $$insert into public.channels(org_id, kind, topic, visibility, purpose, dm_key) values ('d1000000-0000-4000-8000-000000000001', 'dm', 'Sneaky', 'public', 'general', 'dm:sneaky')$$,
  '42501', null, 'A parent cannot create a direct message in the database'
);
select throws_ok(
  $$insert into public.messages(org_id, channel_id, sender_profile_id, type, visibility_type) values ('d1000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000002', 'd4000000-0000-4000-8000-000000000001', 'text', 'all')$$,
  '42501', null, 'A parent cannot post around the API''s posting rules'
);
reset role;

select pg_temp.sign_in('02');
select throws_ok(
  $$delete from public.messages where id = 'd6000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'A sender cannot hard-delete their own message'
);
select is((select count(*)::int from public.threads), 1, 'A member still reads threads');
reset role;

-- ---------------------------------------------------------------------------
-- SEC-08: people who may only read cannot leave anything behind.
-- ---------------------------------------------------------------------------
select pg_temp.sign_in('04');
select throws_ok(
  $$insert into public.threads(org_id, channel_id, parent_message_id) values ('d1000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000001', 'd6000000-0000-4000-8000-000000000001')$$,
  '42501', null, 'A staff observer cannot start a thread'
);
select throws_ok(
  $$delete from public.threads where id = 'd7000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'A staff observer cannot delete a thread'
);
select throws_ok(
  $$insert into public.message_reactions(org_id, message_id, account_id, emoji) values ('d1000000-0000-4000-8000-000000000001', 'd6000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000004', '👍')$$,
  '42501', null, 'A staff observer cannot react'
);
reset role;

-- ---------------------------------------------------------------------------
-- SEC-09: only an active account may post, whoever asks the question.
-- ---------------------------------------------------------------------------
select pg_temp.sign_in('06');
select ok(
  not public.can_post_to_channel_as_profile('d1000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000003', 'd4000000-0000-4000-8000-000000000006'),
  'A suspended member cannot post'
);
reset role;
select pg_temp.sign_in('01');
select ok(
  public.can_post_to_channel_as_profile('d1000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000003', 'd4000000-0000-4000-8000-000000000001'),
  'An active member can'
);
reset role;

-- ---------------------------------------------------------------------------
-- What people still write for themselves.
-- ---------------------------------------------------------------------------
select pg_temp.sign_in('01');
select lives_ok(
  $$insert into public.message_saves(org_id, channel_id, message_id, profile_id) values ('d1000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000001', 'd6000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000001')$$,
  'A member can still save a message for themselves'
);
reset role;

-- ---------------------------------------------------------------------------
-- SEC-10: nobody grants themselves a role or lifts their own suspension.
-- ---------------------------------------------------------------------------
select pg_temp.sign_in('01');
select throws_ok(
  $$update public.accounts set primary_role = 'owner' where id = 'd3000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'A parent cannot make themselves an owner'
);
select lives_ok(
  $$update public.accounts set phone_e164 = '+61255500001' where id = 'd3000000-0000-4000-8000-000000000001'$$,
  'A parent can still change their phone number'
);
reset role;
select pg_temp.sign_in('06');
select throws_ok(
  $$update public.accounts set status = 'active' where id = 'd3000000-0000-4000-8000-000000000006'$$,
  '42501', null, 'A suspended person cannot lift their own suspension'
);
reset role;
select pg_temp.sign_in('07');
select throws_ok(
  $$update public.accounts set primary_role = 'owner' where id = 'd3000000-0000-4000-8000-000000000003'$$,
  '42501', null, 'Even an owner changes roles through the API, where it is recorded'
);
reset role;

-- The API, with the service role, still writes everything.
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
select lives_ok(
  $$insert into public.message_reactions(org_id, message_id, account_id, emoji) values ('d1000000-0000-4000-8000-000000000001', 'd6000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000001', '👍')$$,
  'The API can still add a reaction'
);
select lives_ok(
  $$update public.channels set topic = 'Changed by staff' where id = 'd5000000-0000-4000-8000-000000000002'$$,
  'The API can still change a channel'
);
reset role;

select * from finish();
rollback;

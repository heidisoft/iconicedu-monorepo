-- Edits keep the earlier text, deleted messages are erased after the organization's
-- retention period, and nobody reads direct messages around the audit (ADR-028 §5).
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into public.orgs(id, name, slug) values
  ('b1000000-0000-4000-8000-000000000001', 'Keeps 30', 'keeps-30'),
  ('b1000000-0000-4000-8000-000000000002', 'Keeps 90', 'keeps-90'),
  ('b1000000-0000-4000-8000-000000000003', 'Odd value', 'keeps-odd');
insert into public.org_member_policies(org_id, policies) values
  ('b1000000-0000-4000-8000-000000000002', '{"messaging":{"deletedMessageRetentionDays":90}}'),
  ('b1000000-0000-4000-8000-000000000003', '{"messaging":{"deletedMessageRetentionDays":"soon"}}');
insert into auth.users(id) values
  ('b2000000-0000-4000-8000-000000000001'), ('b2000000-0000-4000-8000-000000000002');
insert into public.accounts(id, org_id, auth_user_id, status)
select ('b3000000-0000-4000-8000-00000000000' || n)::uuid, 'b1000000-0000-4000-8000-000000000001',
       ('b2000000-0000-4000-8000-00000000000' || n)::uuid, 'active' from generate_series(1, 2) n;
insert into public.accounts(id, org_id, status) values
  ('b3000000-0000-4000-8000-000000000003', 'b1000000-0000-4000-8000-000000000002', 'active');
insert into public.profiles(id, org_id, account_id, kind, display_name, avatar_source, timezone)
select ('b4000000-0000-4000-8000-00000000000' || n)::uuid,
       (case n when 3 then 'b1000000-0000-4000-8000-000000000002' else 'b1000000-0000-4000-8000-000000000001' end)::uuid,
       ('b3000000-0000-4000-8000-00000000000' || n)::uuid,
       (case n when 2 then 'staff' else 'guardian' end)::public.profile_kind, 'Person ' || n, 'seed', 'UTC'
  from generate_series(1, 3) n;
insert into public.user_roles(org_id, account_id, role_key)
values ('b1000000-0000-4000-8000-000000000001', 'b3000000-0000-4000-8000-000000000002', 'owner');
insert into public.channels(id, org_id, kind, topic, visibility, purpose, dm_key) values
  ('b5000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'dm', 'DM', 'private', 'general', 'dm:history'),
  ('b5000000-0000-4000-8000-000000000002', 'b1000000-0000-4000-8000-000000000002', 'channel', 'Other', 'private', 'general', null);
insert into public.channel_members(org_id, channel_id, profile_id) values
  ('b1000000-0000-4000-8000-000000000001', 'b5000000-0000-4000-8000-000000000001', 'b4000000-0000-4000-8000-000000000001');

-- 1 live, 2 deleted 10 days ago, 3 deleted 40 days ago, 4 the same in the 90-day org.
insert into public.messages(id, org_id, channel_id, sender_profile_id, type, deleted_at)
select ('b6000000-0000-4000-8000-00000000000' || n)::uuid,
       (case n when 4 then 'b1000000-0000-4000-8000-000000000002' else 'b1000000-0000-4000-8000-000000000001' end)::uuid,
       (case n when 4 then 'b5000000-0000-4000-8000-000000000002' else 'b5000000-0000-4000-8000-000000000001' end)::uuid,
       (case n when 4 then 'b4000000-0000-4000-8000-000000000003' else 'b4000000-0000-4000-8000-000000000001' end)::uuid,
       'text', now() - make_interval(days => d)
  from (values (1, null), (2, 10), (3, 40), (4, 40)) v(n, d);
insert into public.message_text(message_id, org_id, payload)
select id, org_id, '{"text":"first words"}' from public.messages where channel_id::text like 'b5%';

update public.message_text set payload = '{"text":"second words"}'
 where message_id = 'b6000000-0000-4000-8000-000000000001';
update public.message_text set updated_at = now()
 where message_id = 'b6000000-0000-4000-8000-000000000001';
select results_eq(
  $$select payload ->> 'text' from public.message_revisions where message_id = 'b6000000-0000-4000-8000-000000000001'$$,
  array['first words'], 'An edit keeps what was there, and only a changed text counts');

set local role service_role;
select throws_ok(
  $$update public.message_revisions set payload = '{}'$$, '42501', null,
  'Not even the API can rewrite history');
select throws_ok(
  $$delete from public.message_revisions$$, '42501', null, 'nor erase it');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b2000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(
  $$select 1 from public.message_revisions$$, '42501', null, 'The sender cannot read earlier versions');
select throws_ok(
  $$select public.purge_deleted_message_content()$$, '42501', null, 'nor start the clean-up');
select is((select count(*)::int from public.messages where channel_id = 'b5000000-0000-4000-8000-000000000001'),
  1, 'A member reads the message that is still there');
select set_config('request.jwt.claims', '{"sub":"b2000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select is((select count(*)::int from public.messages where channel_id = 'b5000000-0000-4000-8000-000000000001')
        + (select count(*)::int from public.message_text where message_id::text like 'b6%')
        + (select count(*)::int from public.channels where id = 'b5000000-0000-4000-8000-000000000001')
        + (select count(*)::int from public.channel_members where channel_id = 'b5000000-0000-4000-8000-000000000001'),
  0, 'An owner who may audit reads nothing directly');
reset role;

-- Files: one only the old message used, one a live message still shows.
insert into public.channel_files(org_id, channel_id, message_id, kind, url, name)
select 'b1000000-0000-4000-8000-000000000001', 'b5000000-0000-4000-8000-000000000001', m::uuid,
       (enum_range(null::public.channel_file_kind))[1], u, 'f'
  from (values ('b6000000-0000-4000-8000-000000000003', 'org/chan/files/p/only.pdf'),
               ('b6000000-0000-4000-8000-000000000003', 'org/chan/files/p/shared.pdf'),
               ('b6000000-0000-4000-8000-000000000001', 'org/chan/files/p/shared.pdf')) v(m, u);

select is(public.deleted_message_retention_days('b1000000-0000-4000-8000-000000000003'), 30,
  'An unreadable setting means the default');
select is(public.purge_deleted_message_content(1, 1) ->> 'messages', '1', 'It works in batches');
select public.purge_deleted_message_content();
select results_eq(
  $$select right(message_id::text, 1) from public.message_text where message_id::text like 'b6%' order by 1$$,
  array['1', '2', '4'], 'Only text past its organization''s retention is erased');
select isnt((select content_purged_at from public.messages where id = 'b6000000-0000-4000-8000-000000000003'),
  null, 'The message row stays, marked as erased');
select results_eq(
  $$select path from public.storage_purge_queue where path like 'org/chan/%'$$,
  array['org/chan/files/p/only.pdf'], 'A file another message shows is kept');

-- An earlier version ages out on its own.
update public.message_revisions set created_at = now() - interval '31 days';
select is(public.purge_deleted_message_content() ->> 'revisions', '1', 'Old versions are erased too');

select * from finish();
rollback;

begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
-- Synthetic people only.
create function pg_temp.id(name text) returns uuid language sql immutable as
  $$ select md5('community-test:' || name)::uuid $$;
insert into public.orgs (id, name, slug) values (pg_temp.id('org'), 'Community', 'community-test');
insert into public.org_add_ons (org_id, add_on, enabled) values (pg_temp.id('org'), 'community_channels', true);
create temp table people (n text, k public.profile_kind);
insert into people values ('owner', 'staff'), ('mod', 'staff'), ('staff', 'staff'), ('ann', 'guardian'),
  ('ben', 'guardian'), ('tutor', 'educator'), ('unconfirmed', 'guardian'), ('newbie', 'guardian'),
  ('child', 'child');
insert into auth.users (id, email_confirmed_at)
select pg_temp.id(n || '-user'), case when n <> 'unconfirmed' then now() end from people;
insert into public.accounts (id, org_id, auth_user_id, status, onboarding_completed_at)
select pg_temp.id(n || '-account'), pg_temp.id('org'), pg_temp.id(n || '-user'), 'active',
       case when n <> 'newbie' then now() end from people;
insert into public.profiles (id, org_id, account_id, kind, display_name, first_name, avatar_source, timezone)
select pg_temp.id(n), pg_temp.id('org'), pg_temp.id(n || '-account'), k, initcap(n) || ' Surname', initcap(n), 'seed', 'UTC'
  from people;
insert into public.user_roles (org_id, account_id, role_key) values
  (pg_temp.id('org'), pg_temp.id('owner-account'), 'owner'),
  (pg_temp.id('org'), pg_temp.id('mod-account'), 'staff'),
  (pg_temp.id('org'), pg_temp.id('staff-account'), 'staff');
insert into public.org_custom_roles (id, org_id, name, permissions)
values (pg_temp.id('role'), pg_temp.id('org'), 'Moderator', '["messages.moderate", "community.moderate"]');
insert into public.org_member_custom_roles (org_id, account_id, custom_role_id)
values (pg_temp.id('org'), pg_temp.id('mod-account'), pg_temp.id('role'));
insert into public.families (id, org_id, display_name) values (pg_temp.id('family'), pg_temp.id('org'), 'Family');
insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
values (pg_temp.id('org'), pg_temp.id('family'), pg_temp.id('ann-account'), pg_temp.id('child-account'), 'guardian');

create function pg_temp.channel(name text, kinds text, mode text default 'open', p_kind text default 'channel')
returns void language sql as $$
  insert into public.channels (id, org_id, kind, topic, visibility, purpose, join_mode, audience_kinds, dm_key)
  values (pg_temp.id(name), pg_temp.id('org'), p_kind::public.channel_kind, name, 'public', 'community',
          mode::public.channel_join_mode, kinds::public.profile_kind[],
          case when p_kind = 'channel' then null else name end) $$;
create function pg_temp.access(channel text, person text, p_as text default null) returns jsonb language sql as $$
  select public.resolve_conversation_access(pg_temp.id('org'), pg_temp.id(channel),
    pg_temp.id(person || '-user'), pg_temp.id(coalesce(p_as, person))) $$;
create function pg_temp.agree(person text) returns void language sql as $$
  insert into public.community_agreements (org_id, account_id, rules_version)
  values (pg_temp.id('org'), pg_temp.id(person || '-account'), public.community_rules_version()) $$;
create function pg_temp.join(person text, channel text default 'maths') returns void language sql as $$
  insert into public.channel_members (org_id, channel_id, profile_id)
  values (pg_temp.id('org'), pg_temp.id(channel), pg_temp.id(person)) $$;
create function pg_temp.say(name text, sender text, parent text default null, at timestamptz default now(), channel text default 'maths')
returns void language sql as $$
  insert into public.messages (id, org_id, channel_id, sender_profile_id, type, visibility_type, thread_parent_id, created_at)
  values (pg_temp.id(name), pg_temp.id('org'), pg_temp.id(channel), pg_temp.id(sender), 'text', 'all', pg_temp.id(parent), at);
  insert into public.message_text (message_id, org_id, payload)
  values (pg_temp.id(name), pg_temp.id('org'), jsonb_build_object('text', name)) $$;
create function pg_temp.reads(person text, message text) returns boolean language plpgsql as $$
declare seen boolean;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(person || '-user'), 'role', 'authenticated')::text, true);
  set local role authenticated;
  select exists (select 1 from public.messages where id = md5('community-test:' || message)::uuid) into seen;
  reset role;
  return seen;
end $$;

-- ─── Privileges ───
select ok(not has_table_privilege(r, 'public.' || t, 'select'), r || ' cannot read ' || t)
  from unnest(array['anon', 'authenticated']) r,
       unnest(array['community_agreements', 'member_blocks', 'held_posts', 'community_publications',
                    'community_publication_items']) t;
select ok(not has_function_privilege(r, 'public.' || f, 'execute'), r || ' cannot call ' || f)
  from unnest(array['anon', 'authenticated']) r,
       unnest(array['approve_held_post(uuid, uuid, uuid)', 'community_pages(text)',
                    'create_community_publication(uuid, uuid, uuid, text, text, jsonb)',
                    'answer_community_publication(uuid, uuid, uuid, boolean)',
                    'community_measures(uuid, timestamptz)']) f;

-- ─── The permission ───
select ok(public.has_org_permission_for_user(pg_temp.id('org'), pg_temp.id('owner-user'), 'community.moderate'),
  'the owner moderates communities');
select ok(public.has_org_permission_for_user(pg_temp.id('org'), pg_temp.id('mod-user'), 'community.moderate'),
  'so does anyone whose role has the permission');
select ok(not public.has_org_permission_for_user(pg_temp.id('org'), pg_temp.id('staff-user'), 'community.moderate'),
  'other staff do not');

-- ─── Shape ───
select throws_ok($$ select pg_temp.channel('a', '{guardian,child}') $$, '23514', null, 'students are never in a community');
select throws_ok($$ select pg_temp.channel('b', null) $$, '23514', null, 'nor is everyone');
select throws_ok($$ select pg_temp.channel('c', '{guardian}', 'automatic') $$, '23514', null, 'nobody is put into one');
select throws_ok($$ select pg_temp.channel('d', '{guardian}', 'invite') $$, '23514', null, 'or added by staff');
select lives_ok($$ select pg_temp.channel('maths', '{guardian,educator,staff}') $$, 'adults may join one');

-- ─── Joining ───
select throws_ok($$ select pg_temp.join('ann') $$, 'P0001', 'Agree to the community rules first', 'the rules come first');
select ok((pg_temp.access('maths', 'ann') ->> 'canJoin')::boolean, 'a parent may join');
select ok((pg_temp.access('maths', 'ann') ->> 'needsAgreement')::boolean, 'after agreeing');
select is(pg_temp.access('maths', 'unconfirmed') ->> 'reason', 'verify_first', 'an unconfirmed email is asked for');
select ok(not (pg_temp.access('maths', p) ->> 'canJoin')::boolean, p || ' cannot join')
  from unnest(array['unconfirmed', 'newbie', 'child']) p;
select is(pg_temp.access('maths', 'child') ->> 'mode', 'none', 'a student is not told it exists');
select is(pg_temp.access('maths', 'ann', 'child') ->> 'mode', 'none', 'nor is a parent acting for one');
select pg_temp.agree(p) from unnest(array['ann', 'ben', 'tutor', 'unconfirmed', 'child']) p;
select throws_ok($$ select pg_temp.join('child') $$, 'P0001', 'Only adults with a confirmed email can join a community channel', 'the database refuses a student');
select throws_ok($$ select pg_temp.join('unconfirmed') $$, 'P0001', null, 'and an unconfirmed email');
select lives_ok($$ select pg_temp.join(p) from unnest(array['ann', 'ben', 'tutor', 'staff']) p $$, 'the rest join');
select ok((pg_temp.access('maths', 'ann') ->> 'canPost')::boolean, 'and may post');
select ok(not (pg_temp.access('maths', 'ann') ->> 'canUpload')::boolean, 'but not share files');
select is(pg_temp.access('maths', 'mod') ->> 'mode', 'observer', 'a moderator need not join');
select ok((pg_temp.access('maths', 'mod') ->> k)::boolean, 'a moderator: ' || k)
  from unnest(array['canRead', 'canPost', 'canReply', 'canModerate']) k;
update auth.users set email_confirmed_at = null where id = pg_temp.id('ben-user');
select is(pg_temp.access('maths', 'ben') ->> 'reason', 'verify_first', 'a member who loses their email stops posting');
update auth.users set email_confirmed_at = now() where id = pg_temp.id('ben-user');
delete from public.community_agreements where account_id = pg_temp.id('ben-account');
select is(pg_temp.access('maths', 'ben') ->> 'reason', 'agree_first', 'new rules are agreed to again');
select ok(not (pg_temp.access('maths', 'ben') ->> 'canReact')::boolean, 'before reacting too');
select pg_temp.agree('ben');

-- ─── Reading and blocking ───
select pg_temp.say('question', 'ben', null, now() - interval '3 days');
select ok(pg_temp.reads('ann', 'question'), 'members read posts');
select ok(pg_temp.reads('mod', 'question'), 'and so do moderators who never joined');
select ok(not pg_temp.reads('newbie', 'question'), 'people outside do not');
insert into public.member_blocks (org_id, blocker_account_id, blocked_account_id)
values (pg_temp.id('org'), pg_temp.id('ann-account'), pg_temp.id('ben-account'));
select ok(not pg_temp.reads('ann', 'question'), 'a blocked person’s posts are hidden');
select ok(pg_temp.reads('tutor', 'question'), 'only from the one who blocked them');
insert into public.channels (id, org_id, kind, topic, visibility, purpose, dm_key)
values (pg_temp.id('dm'), pg_temp.id('org'), 'dm', 'Direct message', 'private', 'general', 'dm:community-test');
select pg_temp.join(p, 'dm') from unnest(array['ann', 'ben']) p;
select is(pg_temp.access('dm', p) ->> 'reason', 'blocked', p || ' cannot write to the other')
  from unnest(array['ann', 'ben']) p;
select ok(not (pg_temp.access('dm', 'ben') ->> 'canPost')::boolean, 'the conversation is closed');
select ok((pg_temp.access('dm', 'ben') ->> 'canRead')::boolean, 'but still readable');
select pg_temp.say('private', 'ben', null, now(), 'dm');
select ok(pg_temp.reads('ann', 'private'), 'what was said before stays');
delete from public.member_blocks where org_id = pg_temp.id('org');
select ok((pg_temp.access('dm', 'ann') ->> 'canPost')::boolean, 'unblocking opens it again');

-- ─── Held posts ───
create function pg_temp.hold(name text, author text, parent text default null) returns void language sql as $$
  insert into public.held_posts (id, org_id, channel_id, author_profile_id, thread_parent_id, content, reasons)
  values (pg_temp.id(name), pg_temp.id('org'), pg_temp.id('maths'), pg_temp.id(author), pg_temp.id(parent), name, '{new_member}') $$;
create function pg_temp.approve(name text) returns void language sql as $$
  select public.approve_held_post(pg_temp.id('org'), pg_temp.id(name), pg_temp.id('mod')) $$;
select pg_temp.hold('answer', 'tutor', 'question');
select ok(not exists (select 1 from public.messages where id = pg_temp.id('answer')), 'a held post is not a message');
select ok(public.last_community_post_at(pg_temp.id('maths'), pg_temp.id('tutor-account')) is not null, 'slow mode counts it');
select is(public.community_post_count(pg_temp.id('org'), pg_temp.id('tutor-account')), 0::bigint, 'it is not one of their posts yet');
select lives_ok($$ select pg_temp.approve('answer') $$, 'a moderator approves it');
select results_eq($$ select sender_profile_id, thread_parent_id from public.messages where id = pg_temp.id('answer') $$,
  $$ values (pg_temp.id('tutor'), pg_temp.id('question')) $$, 'it is posted as its author, in the thread');
select is((select t.message_count from public.threads t where t.parent_message_id = pg_temp.id('question')), 1, 'the thread starts');
select is((select count(*) from public.thread_participants tp join public.threads t on t.id = tp.thread_id
  where t.parent_message_id = pg_temp.id('question')), 2::bigint, 'with both people');
select is((select content from public.held_posts where id = pg_temp.id('answer')), null, 'the held copy is cleared');
select is(public.community_post_count(pg_temp.id('org'), pg_temp.id('tutor-account')), 1::bigint, 'now it counts');
select throws_ok($$ select pg_temp.approve('answer') $$, 'P0001', 'Someone has already decided this post', 'once only');
select pg_temp.hold('answer2', 'staff', 'question');
select pg_temp.approve('answer2');
select is((select t.message_count from public.threads t where t.parent_message_id = pg_temp.id('question')), 2, 'later replies are counted');
select pg_temp.hold('late', 'ann');
insert into public.posting_restrictions (org_id, account_id, ends_at)
values (pg_temp.id('org'), pg_temp.id('ann-account'), now() + interval '1 hour');
select throws_ok($$ select pg_temp.approve('late') $$, 'P0001', null, 'someone paused since is not posted');
select ok(not exists (select 1 from public.messages where id = pg_temp.id('late')), 'and nothing is left behind');
delete from public.posting_restrictions where org_id = pg_temp.id('org');
select throws_ok($$ select public.approve_held_post(md5('other')::uuid, pg_temp.id('late'), pg_temp.id('mod')) $$, 'P0002', null, 'another organization cannot');
select is((select count(*) from public.audit_events where org_id = pg_temp.id('org') and action = 'community.post_approved'), 2::bigint, 'approvals are recorded');

-- ─── Published answers ───
create function pg_temp.publish(slug text, variadic items text[]) returns uuid language sql as $$
  select public.create_community_publication(pg_temp.id('org'), pg_temp.id('mod'), pg_temp.id('question'), slug,
    'Helping with fractions', (select jsonb_agg(jsonb_build_object('messageId', pg_temp.id(i), 'body', 'About ' || i) order by ord)
      from unnest(items) with ordinality x(i, ord))) $$;
create function pg_temp.pages(p_slug text) returns bigint language sql as $$ select count(*) from public.community_pages(p_slug) $$;
select throws_ok($$ select pg_temp.publish('alone', 'question') $$, 'P0001', null, 'a page needs an answer');
select throws_ok($$ select pg_temp.publish('order', 'answer', 'question') $$, 'P0001', null, 'and starts with its question');
select throws_ok($$ select pg_temp.publish('dm', 'question', 'private') $$, 'P0001', null, 'a private message cannot be put on one');
create temp table pub as select pg_temp.publish('fractions', 'question', 'answer', 'answer2') as id;
select throws_ok($$ select pg_temp.publish('again', 'question', 'answer') $$, 'P0001', null, 'one page for a question');
select is(pg_temp.pages('fractions'), 0::bigint, 'nothing is public before anyone agrees');
create function pg_temp.answer(person text, yes boolean) returns boolean language sql as $$
  select public.answer_community_publication(pg_temp.id('org'), (select id from pub), pg_temp.id(person), yes) $$;
select ok(pg_temp.answer('ben', true), 'the person who asked agrees');
select is(pg_temp.pages('fractions'), 0::bigint, 'a question alone is not a page');
select ok(not pg_temp.answer('ann', true), 'someone else cannot agree');
select ok(pg_temp.answer('tutor', true), 'an answer is agreed');
select is((select items from public.community_pages('fractions')),
  '[{"body": "About question", "authorKind": "guardian", "authorName": "Ben"}, {"body": "About answer", "authorKind": "educator", "authorName": "Tutor"}]'::jsonb,
  'the page has first names, and only what was agreed');
update public.accounts set status = 'suspended' where id = pg_temp.id('tutor-account');
select is(pg_temp.pages('fractions'), 0::bigint, 'a suspended author’s words come down');
update public.accounts set status = 'active' where id = pg_temp.id('tutor-account');
select ok(pg_temp.answer('staff', false), 'someone says no');
select is((select body from public.community_publication_items where publication_id = (select id from pub) and position = 2), null, 'and their copy is erased');
select ok(not pg_temp.answer('staff', true), 'so a no cannot turn into a yes');
select ok(pg_temp.answer('tutor', false), 'a yes can be taken back');
select is(pg_temp.pages('fractions'), 0::bigint, 'which takes the page down');
select ok(public.withdraw_community_publication(pg_temp.id('org'), (select id from pub)), 'staff can take a page down');
select is((select count(*) from public.community_publication_items where publication_id = (select id from pub) and body is not null), 0::bigint, 'leaving no copies');
delete from pub;
insert into pub select pg_temp.publish('fractions-2', 'question', 'answer');
select pg_temp.answer(p, true) from unnest(array['ben', 'tutor']) p;
select is(pg_temp.pages(null), 1::bigint, 'the question can have a new page');

-- ─── Measures ───
select results_eq($$ select questions, due_questions, answered_in_a_day, held, waiting
    from public.community_measures(pg_temp.id('org'), now() - interval '8 weeks') $$,
  $$ values (1::bigint, 1::bigint, 0::bigint, 3::bigint, 1::bigint) $$, 'a reply three days later is not an answer in a day');
select pg_temp.say('soon', 'staff', 'question', now() - interval '70 hours');
select is((select answered_in_a_day from public.community_measures(pg_temp.id('org'), now() - interval '8 weeks')), 1::bigint, 'one within a day is');

-- ─── Deleting and retention ───
update public.messages set deleted_at = now() where id = pg_temp.id('answer');
select is(pg_temp.pages('fractions-2'), 0::bigint, 'deleting a message takes it off its page');
select is((select consent || coalesce(body, '') from public.community_publication_items where message_id = pg_temp.id('answer') and publication_id = (select id from pub)), 'withdrawn', 'and erases the copy');
update public.held_posts set status = 'returned', decided_at = now() - interval '29 days' where id = pg_temp.id('late');
select is(public.purge_held_posts(), 0::bigint, 'a returned post is kept for the retention period');
update public.held_posts set decided_at = now() - interval '31 days' where id = pg_temp.id('late');
select is(public.purge_held_posts(), 1::bigint, 'then erased');
select is((select schedule from cron.job where jobname = 'held-post-retention'), '3 4 * * *', 'every night');

select * from finish();
rollback;

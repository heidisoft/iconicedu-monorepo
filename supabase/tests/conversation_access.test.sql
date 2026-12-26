-- resolve_conversation_access (ADR-028 §3): every type, posting level and role, and that
-- it agrees with what row-level security lets the same person read.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- People: 01 parent (member), 02 tutor (member), 03 parent outside, 04 staff outside,
-- 05 student (member), 06 suspended member, 07 owner outside, 08 admin outside,
-- 09 guardian of 05 (outside), 10 staff member, 11 parent marked manager.
insert into public.orgs(id, name, slug) values
  ('a1000000-0000-4000-8000-000000000001', 'Access', 'conversation-access'),
  ('a1000000-0000-4000-8000-000000000002', 'Other', 'conversation-access-other');
insert into auth.users(id)
select ('a2000000-0000-4000-8000-0000000000' || n)::uuid
  from unnest(array['01','02','03','04','05','06','07','08','09','10','11','12']) n;
insert into public.accounts(id, org_id, auth_user_id, status)
select ('a3000000-0000-4000-8000-0000000000' || n)::uuid,
       (case when n = '12' then 'a1000000-0000-4000-8000-000000000002' else 'a1000000-0000-4000-8000-000000000001' end)::uuid,
       ('a2000000-0000-4000-8000-0000000000' || n)::uuid,
       (case when n = '06' then 'suspended' else 'active' end)::public.account_status
  from unnest(array['01','02','03','04','05','06','07','08','09','10','11','12']) n;
insert into public.profiles(id, org_id, account_id, kind, display_name, avatar_source, timezone)
select ('a4000000-0000-4000-8000-0000000000' || n)::uuid,
       (case when n = '12' then 'a1000000-0000-4000-8000-000000000002' else 'a1000000-0000-4000-8000-000000000001' end)::uuid,
       ('a3000000-0000-4000-8000-0000000000' || n)::uuid, k::public.profile_kind, 'Person ' || n, 'seed', 'UTC'
  from (values ('01','guardian'),('02','educator'),('03','guardian'),('04','staff'),('05','child'),
               ('06','guardian'),('07','staff'),('08','staff'),('09','guardian'),('10','staff'),
               ('11','guardian'),('12','staff')) v(n, k);
insert into public.user_roles(org_id, account_id, role_key)
select 'a1000000-0000-4000-8000-000000000001', ('a3000000-0000-4000-8000-0000000000' || n)::uuid, r::public.role_key
  from (values ('04','staff'),('07','owner'),('08','admin'),('10','staff'),('06','staff')) v(n, r);
insert into public.user_roles(org_id, account_id, role_key) values
  ('a1000000-0000-4000-8000-000000000002', 'a3000000-0000-4000-8000-000000000012', 'owner');
insert into public.families(id, org_id, display_name)
values ('a8000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'Family');
insert into public.family_links(org_id, family_id, guardian_account_id, child_account_id, relation)
values ('a1000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000001',
        'a3000000-0000-4000-8000-000000000009', 'a3000000-0000-4000-8000-000000000005', 'guardian');

-- One channel per kind of rule. The name is what the cases below use.
create temp table chan(name text primary key, id uuid not null default gen_random_uuid()) on commit drop;
insert into chan(name) values
  ('dm'), ('dm_archived'), ('group'), ('class'), ('class_quiet'), ('support'), ('news'), ('news_threads'),
  ('private'), ('quiet'), ('public_everyone'), ('public_members'), ('owners'), ('system'), ('no_extras');
insert into public.channels(id, org_id, kind, topic, visibility, purpose, posting_policy_kind,
                            allow_threads, allow_reactions, status, dm_key)
select c.id, 'a1000000-0000-4000-8000-000000000001', v.kind::public.channel_kind, c.name,
       v.vis::public.channel_visibility, v.purpose::public.channel_purpose,
       v.policy::public.channel_posting_policy_kind, v.threads, v.reactions,
       v.status::public.channel_status,
       case when v.kind = 'channel' then null else 'access:' || c.name end
  from (values
    ('dm',              'dm',       'private', 'general',        'members-only', false, false, 'active'),
    ('dm_archived',     'dm',       'private', 'general',        'members-only', true,  true,  'archived'),
    ('group',           'group_dm', 'private', 'general',        'members-only', true,  true,  'active'),
    ('class',           'channel',  'private', 'learning-space', 'members-only', true,  true,  'active'),
    ('class_quiet',     'channel',  'private', 'learning-space', 'staff-only',   true,  true,  'active'),
    ('support',         'channel',  'public',  'support',        'members-only', true,  true,  'active'),
    ('news',            'channel',  'private', 'announcements',  'staff-only',   false, false, 'active'),
    ('news_threads',    'channel',  'private', 'announcements',  'staff-only',   true,  true,  'active'),
    ('private',         'channel',  'private', 'general',        'members-only', true,  true,  'active'),
    ('quiet',           'channel',  'private', 'general',        'staff-only',   true,  true,  'active'),
    ('public_everyone', 'channel',  'public',  'general',        'everyone',     true,  true,  'active'),
    ('public_members',  'channel',  'public',  'general',        'members-only', true,  true,  'active'),
    ('owners',          'channel',  'public',  'general',        'owners_only',  true,  true,  'active'),
    ('system',          'channel',  'private', 'general',        'read-only',    true,  true,  'active'),
    ('no_extras',       'channel',  'private', 'general',        'members-only', false, false, 'active')
  ) v(name, kind, vis, purpose, policy, threads, reactions, status)
  join chan c using (name);
-- Public channels are the open ones; an open channel is found by its audience.
update public.channels set join_mode = 'open'
 where id in (select id from chan where name in ('public_everyone', 'public_members', 'owners'));
insert into public.channel_members(org_id, channel_id, profile_id, role_in_channel)
select 'a1000000-0000-4000-8000-000000000001', c.id, ('a4000000-0000-4000-8000-0000000000' || p)::uuid,
       case when p = '11' then 'manager' end
  from chan c
  cross join lateral unnest(
    case when c.name like 'dm%' then array['02','05']
         when c.name = 'support' then array[]::text[]
         when c.name = 'group' then array['01','02','10']
         else array['01','02','05','06','10','11'] end) p;

create function pg_temp.can(p_person text, p_channel text) returns jsonb language sql as $$
  select public.resolve_conversation_access(
    'a1000000-0000-4000-8000-000000000001',
    (select id from chan where name = p_channel),
    ('a2000000-0000-4000-8000-0000000000' || p_person)::uuid,
    ('a4000000-0000-4000-8000-0000000000' || p_person)::uuid);
$$;

-- ---------------------------------------------------------------------------
-- Who can do what. Letters: P post, R reply, E react, N pin, M moderate, J join.
-- ---------------------------------------------------------------------------
select is(
  (a ->> 'mode') || ' ' || concat(
    case when (a ->> 'canPost')::boolean then 'P' end,
    case when (a ->> 'canReply')::boolean then 'R' end,
    case when (a ->> 'canReact')::boolean then 'E' end,
    case when (a ->> 'canPin')::boolean then 'N' end,
    case when (a ->> 'canModerate')::boolean then 'M' end,
    case when (a ->> 'canJoin')::boolean then 'J' end)
  || ' ' || coalesce(a ->> 'reason', '-'),
  expected, who || ' in ' || channel
)
from (values
  -- Direct messages: only the two people, whatever switches are stored.
  ('dm', '02 tutor', 'member PREN -'), ('dm', '05 student', 'member PRE -'),
  ('dm', '09 guardian of the student', 'supervisor  supervisor'),
  ('dm', '04 staff', 'none  no_access'), ('dm', '07 owner', 'none  no_access'),
  ('dm', '08 admin', 'none  no_access'), ('dm', '03 other parent', 'none  no_access'),
  ('dm_archived', '02 tutor', 'member  archived'), ('dm_archived', '04 staff', 'none  no_access'),
  ('group', '01 parent', 'member PRE -'), ('group', '10 staff in it', 'member PRE -'),
  ('group', '04 staff', 'none  no_access'), ('group', '03 other parent', 'none  no_access'),
  -- Classrooms: members, and staff with messages.post without joining.
  ('class', '01 parent', 'member PRE -'), ('class', '02 tutor', 'member PREN -'),
  ('class', '04 staff', 'observer PRNM -'), ('class', '08 admin', 'none PR -'),
  ('class', '03 other parent', 'none  no_access'), ('class', '06 suspended', 'none  inactive_account'),
  ('class_quiet', '01 parent', 'member E staff_only'), ('class_quiet', '02 tutor', 'member PREN -'),
  ('class_quiet', '04 staff', 'observer PRNM -'),
  -- Support: everyone, about their own questions.
  ('support', '03 any parent', 'support PRE -'), ('support', '05 student', 'support PRE -'),
  ('support', '06 suspended', 'none  inactive_account'),
  -- Announcements.
  ('news', '01 parent', 'member  staff_only'), ('news', '02 tutor', 'member N staff_only'),
  ('news', '10 staff in it', 'member PNM -'), ('news', '04 staff', 'observer PNM -'),
  ('news', '08 admin', 'none P -'), ('news', '11 manager', 'member PN -'),
  ('news_threads', '01 parent', 'member RE staff_only'),
  ('news_threads', '03 other parent', 'none  no_access'),
  -- General channels.
  ('private', '01 parent', 'member PRE -'), ('private', '04 staff', 'observer NM observer'),
  ('private', '08 admin', 'none  no_access'), ('private', '03 other parent', 'none  no_access'),
  ('quiet', '01 parent', 'member E staff_only'), ('quiet', '10 staff in it', 'member PRENM -'),
  ('quiet', '11 manager', 'member PREN -'), ('quiet', '04 staff', 'observer NM observer'),
  ('public_everyone', '03 other parent', 'visitor PRJ -'),
  ('public_members', '03 other parent', 'visitor J join_first'),
  ('public_members', '01 parent', 'member PRE -'),
  ('owners', '01 parent', 'member E owners_only'), ('owners', '10 staff in it', 'member ENM owners_only'),
  ('owners', '07 owner', 'observer PRNMJ -'),
  ('system', '10 staff in it', 'member ENM system_only'), ('system', '01 parent', 'member E system_only'),
  ('no_extras', '01 parent', 'member P -')
) v(channel, who, expected)
cross join lateral pg_temp.can(left(who, 2), channel) a;

-- ---------------------------------------------------------------------------
-- Acting for a child, and asking about someone else's profile.
-- ---------------------------------------------------------------------------
create function pg_temp.can_as(p_person text, p_profile text, p_channel text) returns jsonb language sql as $$
  select public.resolve_conversation_access(
    'a1000000-0000-4000-8000-000000000001', (select id from chan where name = p_channel),
    ('a2000000-0000-4000-8000-0000000000' || p_person)::uuid,
    ('a4000000-0000-4000-8000-0000000000' || p_profile)::uuid);
$$;
select is(pg_temp.can_as('09', '05', 'class') ->> 'canPost', 'true', 'a guardian can post as their linked child');
select is(pg_temp.can_as('03', '05', 'class') ->> 'reason', 'no_access', 'nobody acts as an unrelated child');
select is(pg_temp.can_as('12', '12', 'public_everyone') ->> 'reason', 'no_access', 'another organization has no access');
select is(pg_temp.can_as('04', '01', 'class') ->> 'reason', 'no_access', 'staff cannot act as a parent');

-- Students attach files only where the organization allows it.
select is(pg_temp.can('05', 'class') ->> 'canUpload', 'true', 'students attach files by default');
insert into public.org_member_policies(org_id, policies) values
  ('a1000000-0000-4000-8000-000000000001', '{"messaging":{"studentAttachments":false}}');
select is(pg_temp.can('05', 'class') ->> 'canUpload', 'false', 'unless the organization turns it off');
select is(pg_temp.can('01', 'class') ->> 'canUpload', 'true', 'which leaves parents alone');

-- ---------------------------------------------------------------------------
-- Class tutors manage their class; nobody else is marked.
-- ---------------------------------------------------------------------------
select results_eq(
  $$select p.kind::text, coalesce(m.role_in_channel, '-') from public.channel_members m
      join public.profiles p on p.id = m.profile_id
     where m.channel_id = (select id from chan where name = 'class') and p.id <> 'a4000000-0000-4000-8000-000000000011'
     order by 1, 2$$,
  $$values ('child', '-'), ('educator', 'manager'), ('guardian', '-'), ('guardian', '-'), ('staff', '-')$$,
  'a class marks its tutor as manager');
select is(
  (select count(*)::int from public.channel_members m join chan c on c.id = m.channel_id
    where c.name = 'private' and m.role_in_channel = 'manager'
      and m.profile_id = 'a4000000-0000-4000-8000-000000000002'),
  0, 'a tutor in an ordinary channel is not a manager');

-- ---------------------------------------------------------------------------
-- canRead is what row-level security allows, for every person and channel.
-- ---------------------------------------------------------------------------
insert into public.messages(id, org_id, channel_id, sender_profile_id, type, visibility_type)
select gen_random_uuid(), 'a1000000-0000-4000-8000-000000000001', id,
       'a4000000-0000-4000-8000-000000000002', 'text', 'all' from chan;
grant select on chan to authenticated;
create temp table seen(person text, name text) on commit drop;
grant insert on seen to authenticated;
do $$
declare p text;
begin
  foreach p in array array['01','02','03','04','05','06','07','08','09','10','11','12'] loop
    perform set_config('request.jwt.claims', json_build_object('sub', 'a2000000-0000-4000-8000-0000000000' || p, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into seen select p, c.name from chan c
     where exists (select 1 from public.messages m where m.channel_id = c.id);
    reset role;
  end loop;
end;
$$;
-- In support, canRead means opening the channel: each message is read by its requester and
-- those who answer support (support_requests.test.sql).
select set_eq(
  $$select person, name from seen where name <> 'support'$$,
  $$select p, c.name from chan c, unnest(array['01','02','03','04','05','06','07','08','09','10','11','12']) p
     where (pg_temp.can(p, c.name) ->> 'canRead')::boolean and c.name <> 'support'$$,
  'canRead matches row-level security');

select is(
  (select count(*)::int from chan c, unnest(array['01','02','03','04','05','06','07','08','09','10','11','12']) p,
     jsonb_each(pg_temp.can(p, c.name)) e where e.key like 'can%' and jsonb_typeof(e.value) <> 'boolean'),
  0, 'every answer is yes or no, never empty');

-- Only the API may ask about other people.
select ok(not has_function_privilege('authenticated', 'public.resolve_conversation_access(uuid,uuid,uuid,uuid)', 'EXECUTE'),
  'a signed-in user cannot ask about someone else');

select * from finish();
rollback;

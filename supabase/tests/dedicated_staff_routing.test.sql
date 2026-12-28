begin;
create extension if not exists pgtap with schema extensions;
select plan(28);
-- Synthetic people only. Two separated parents share a child; each has their own family.
create function pg_temp.id(name text) returns uuid language sql immutable as
  $$ select md5('dedicated-routing-test:' || name)::uuid $$;
insert into public.orgs (id, name, slug) values (pg_temp.id('org'), 'Routing', 'dedicated-routing-test');
insert into public.org_add_ons (org_id, add_on, enabled) values (pg_temp.id('org'), 'dedicated_staff', true);
create temp table people(n text, k text, r text);
insert into people values
  ('mum', 'guardian', null), ('dad', 'guardian', null), ('child', 'child', null),
  ('alone', 'guardian', null), ('kid', 'child', null), ('tutor', 'educator', null),
  ('lead', 'staff', 'staff'), ('second', 'staff', 'staff'), ('other', 'staff', 'staff'),
  ('admin', 'staff', 'admin');
insert into auth.users (id) select pg_temp.id(n || '-user') from people;
insert into public.accounts (id, org_id, auth_user_id, status, onboarding_completed_at)
select pg_temp.id(n || '-account'), pg_temp.id('org'), pg_temp.id(n || '-user'), 'active', now() from people;
insert into public.profiles (id, org_id, account_id, kind, display_name, avatar_source, timezone)
select pg_temp.id(n), pg_temp.id('org'), pg_temp.id(n || '-account'), k::public.profile_kind, n, 'seed', 'UTC'
  from people;
insert into public.user_roles (org_id, account_id, role_key)
select pg_temp.id('org'), pg_temp.id(n || '-account'), r::public.role_key from people where r is not null;
insert into public.families (id, org_id, display_name)
select pg_temp.id(f), pg_temp.id('org'), f from unnest(array['mum-family', 'dad-family', 'alone-family']) f;
insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
select pg_temp.id('org'), pg_temp.id(f), pg_temp.id(g || '-account'), pg_temp.id(c || '-account'), 'guardian'
  from (values ('mum-family', 'mum', 'child'), ('dad-family', 'dad', 'child'),
               ('alone-family', 'alone', 'kid')) l(f, g, c);
insert into public.channels (id, org_id, kind, topic, visibility, purpose, posting_policy_kind)
values (pg_temp.id('support'), pg_temp.id('org'), 'channel', 'Support', 'public', 'support', 'everyone');

create function pg_temp.assign(person text, part text, target text) returns void language sql as $$
  insert into public.staff_assignments (org_id, staff_profile_id, role, family_id, created_at)
  values (pg_temp.id('org'), pg_temp.id(person), part, pg_temp.id(target), clock_timestamp()) $$;
create function pg_temp.unassign() returns void language sql as $$
  update public.staff_assignments set ended_at = now() where org_id = pg_temp.id('org') and ended_at is null $$;
create function pg_temp.ask(name text, sender text) returns public.support_requests language plpgsql as $$
declare r public.support_requests;
begin
  -- An unanswered question would be joined, so each starts afresh.
  update public.support_requests set status = 'resolved', resolved_at = now()
   where org_id = pg_temp.id('org') and status <> 'resolved';
  insert into public.messages (id, org_id, channel_id, sender_profile_id, type, visibility_type)
  values (pg_temp.id(name), pg_temp.id('org'), pg_temp.id('support'), pg_temp.id(sender), 'text', 'all');
  select q.* into r from public.support_requests q where q.root_message_id = pg_temp.id(name);
  return r;
end $$;
select ok(not has_function_privilege('authenticated', f, 'execute'), 'clients cannot call ' || f)
  from unnest(array['public.profile_family_ids(uuid,uuid[])',
    'public.dedicated_support_owner(uuid,uuid)', 'public.assigned_family_profile_ids(uuid,uuid)']) f;

-- ─── Whose family ───
select is(public.profile_family_ids(pg_temp.id('org'), array[pg_temp.id('mum')]), array[pg_temp.id('mum-family')],
  'a separated parent has only their own family');
select is(cardinality(public.profile_family_ids(pg_temp.id('org'), array[pg_temp.id('child')])), 2,
  'their child has both');
select is(public.profile_family_ids(pg_temp.id('org'), array[pg_temp.id('tutor'), pg_temp.id('lead')]), '{}'::uuid[],
  'tutors and staff have none');

-- ─── Who owns a question ───
select is((pg_temp.ask('q0', 'mum')).assignee_profile_id, null, 'with nobody assigned, nobody owns it');
select pg_temp.assign('second', 'team', 'mum-family'), pg_temp.assign('lead', 'lead', 'mum-family');
select is((pg_temp.ask('q1', 'mum')).assignee_profile_id, pg_temp.id('lead'), 'a parent''s question is their lead''s');
select results_eq($$ select kind, actor_profile_id, to_value from public.support_request_events
    where request_id = (select id from public.support_requests where root_message_id = pg_temp.id('q1'))
    order by created_at $$,
  $$ values ('created', pg_temp.id('mum'), 'new'), ('assigned', null::uuid, pg_temp.id('lead')::text) $$,
  'recorded, after the question, as nobody''s doing');
select is((pg_temp.ask('q2', 'dad')).assignee_profile_id, null, 'the other parent''s is not');
select is((pg_temp.ask('q3', 'child')).assignee_profile_id, null, 'nor the child''s, while one family has nobody');
select pg_temp.assign('other', 'lead', 'dad-family');
select is((pg_temp.ask('q4', 'child')).assignee_profile_id, null, 'nor when the two leads differ');
update public.staff_assignments set staff_profile_id = pg_temp.id('lead')
 where family_id = pg_temp.id('dad-family') and ended_at is null;
select is((pg_temp.ask('q5', 'child')).assignee_profile_id, pg_temp.id('lead'), 'but it is when both have the same lead');
select is((pg_temp.ask('q6', 'tutor')).assignee_profile_id, null, 'a tutor''s question is nobody''s');

update public.accounts set status = 'suspended' where id = pg_temp.id('lead-account');
select is((pg_temp.ask('q7', 'mum')).assignee_profile_id, pg_temp.id('second'), 'the team covers a suspended lead');
select is((pg_temp.ask('q8', 'dad')).assignee_profile_id, null, 'and with no team nobody owns it');
update public.accounts set status = 'active' where id = pg_temp.id('lead-account');
select pg_temp.unassign();
select pg_temp.assign('admin', 'lead', 'mum-family'), pg_temp.assign('second', 'team', 'mum-family');
select is((pg_temp.ask('q9', 'mum')).assignee_profile_id, pg_temp.id('second'), 'a lead who can''t answer support is passed over');

-- ─── A question that continues an old one ───
create function pg_temp.follow_up(name text, was text, topic text, owner text) returns public.support_requests
language plpgsql as $$
declare r public.support_requests;
begin
  update public.support_requests
     set status = 'resolved', resolved_at = now() - interval '30 days', category = topic,
         assignee_profile_id = case when owner is null then null else pg_temp.id(owner) end
   where root_message_id = pg_temp.id(was);
  insert into public.messages (id, org_id, channel_id, sender_profile_id, type, visibility_type, thread_parent_id)
  values (pg_temp.id(name), pg_temp.id('org'), pg_temp.id('support'), pg_temp.id('mum'), 'text', 'all', pg_temp.id(was));
  select q.* into r from public.support_requests q where q.root_message_id = pg_temp.id(name);
  return r;
end $$;
select is((pg_temp.follow_up('f1', 'q1', 'general', 'other')).assignee_profile_id, pg_temp.id('other'),
  'a continued question stays with whoever had it');
select is((pg_temp.follow_up('f2', 'q7', 'general', null)).assignee_profile_id, pg_temp.id('second'),
  'or goes to the family''s staff when nobody did');
select is((pg_temp.follow_up('f3', 'q9', 'confidential', null)).assignee_profile_id, null,
  'but never when it is confidential');

-- ─── Asked in confidence ───
create function pg_temp.confide(name text, conf boolean) returns public.support_requests
language plpgsql as $$
declare r public.support_requests;
begin
  -- The latest waiting question is the one joined, so each needs its own time.
  insert into public.messages (id, org_id, channel_id, sender_profile_id, type, visibility_type, is_confidential, created_at)
  values (pg_temp.id(name), pg_temp.id('org'), pg_temp.id('support'), pg_temp.id('mum'), 'text', 'all', conf,
          clock_timestamp());
  select q.* into r from public.support_requests q
    join public.support_request_messages m on m.request_id = q.id where m.message_id = pg_temp.id(name);
  return r;
end $$;
select pg_temp.ask('c0', 'mum');
select is((pg_temp.confide('c1', true)).category, 'confidential', 'a question marked confidential is one from the start');
select isnt((pg_temp.confide('c2', true)).id, (select id from public.support_requests where root_message_id = pg_temp.id('c0')),
  'and never joins an ordinary question still waiting');
select is((pg_temp.confide('c3', true)).root_message_id, pg_temp.id('c1'), 'the next one marked so joins it');
select is((pg_temp.confide('c4', false)).root_message_id, pg_temp.id('c1'), 'as does what is said straight after');
select is((select assignee_profile_id from public.support_requests where root_message_id = pg_temp.id('c1')), null,
  'the family''s staff don''t get it');
select is((select count(*) from public.support_request_events e join public.support_requests r on r.id = e.request_id
            where r.root_message_id = pg_temp.id('c1') and e.kind = 'assigned'), 0::bigint, 'nor ever did');

-- ─── My families in the queue ───
select is((select array_agg(display_name order by display_name) from public.profiles
            where id = any(public.assigned_family_profile_ids(pg_temp.id('org'), pg_temp.id('second-account')))),
  array['child', 'mum'], 'the people in someone''s families, without the other parent');
select is(public.assigned_family_profile_ids(pg_temp.id('org'), pg_temp.id('lead-account')), '{}'::uuid[],
  'and nobody once their assignments end');
select * from finish();
rollback;

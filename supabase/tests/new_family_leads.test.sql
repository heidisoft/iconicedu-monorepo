begin;
create extension if not exists pgtap with schema extensions;
select plan(23);
-- Synthetic people only.
create function pg_temp.id(name text) returns uuid language sql immutable as
  $$ select md5('new-family-leads-test:' || name)::uuid $$;
insert into public.orgs (id, name, slug) values
  (pg_temp.id('org'), 'New families', 'new-family-leads-test'),
  (pg_temp.id('other-org'), 'Elsewhere', 'new-family-leads-other');
insert into public.org_add_ons (org_id, add_on, enabled) values (pg_temp.id('org'), 'dedicated_staff', true);
create temp table people(n text, k text, r text);
insert into people values ('mum', 'guardian', null), ('dad', 'guardian', null), ('kid', 'child', null),
  ('lead', 'staff', 'staff'), ('second', 'staff', 'staff'), ('admin', 'staff', 'admin');
insert into auth.users (id) select pg_temp.id(n || '-user') from people;
insert into public.accounts (id, org_id, auth_user_id, status, onboarding_completed_at)
select pg_temp.id(n || '-account'), pg_temp.id('org'), pg_temp.id(n || '-user'), 'active', now() from people;
insert into public.profiles (id, org_id, account_id, kind, display_name, avatar_source, timezone)
select pg_temp.id(n), pg_temp.id('org'), pg_temp.id(n || '-account'), k::public.profile_kind, n, 'seed', 'UTC'
  from people;
insert into public.user_roles (org_id, account_id, role_key)
select pg_temp.id('org'), pg_temp.id(n || '-account'), r::public.role_key from people where r is not null;
insert into public.channels (id, org_id, kind, topic, visibility, purpose, posting_policy_kind)
values (pg_temp.id('support'), pg_temp.id('org'), 'channel', 'Support', 'public', 'support', 'everyone');

create function pg_temp.ask(name text, sender text) returns void language sql as $$
  insert into public.messages (id, org_id, channel_id, sender_profile_id, type, visibility_type)
  values (pg_temp.id(name), pg_temp.id('org'), pg_temp.id('support'), pg_temp.id(sender), 'text', 'all') $$;
create function pg_temp.owner(name text) returns uuid language sql as $$
  select assignee_profile_id from public.support_requests where root_message_id = pg_temp.id(name) $$;
create function pg_temp.settle(name text) returns void language sql as $$
  update public.support_requests set status = 'resolved', resolved_at = now()
   where root_message_id = pg_temp.id(name) $$;
create function pg_temp.family(name text, age interval default '0') returns void language sql as $$
  insert into public.families (id, org_id, display_name, created_at)
  values (pg_temp.id(name), pg_temp.id('org'), name, now() - age) $$;
create function pg_temp.link(family text, guardian text) returns void language sql as $$
  insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
  values (pg_temp.id('org'), pg_temp.id(family), pg_temp.id(guardian || '-account'), pg_temp.id('kid-account'), 'guardian') $$;
create function pg_temp.assign(person text, part text, family text) returns void language sql as $$
  insert into public.staff_assignments (org_id, staff_profile_id, role, family_id, created_at)
  values (pg_temp.id('org'), pg_temp.id(person), part, pg_temp.id(family), clock_timestamp()) $$;
create function pg_temp.choose(person text) returns void language sql as $$
  select public.set_default_family_lead(pg_temp.id('org'), pg_temp.id(person), pg_temp.id('admin-account')) $$;
create function pg_temp.default_for(family text) returns bigint language sql as $$
  select count(*) from public.assign_default_family_lead(pg_temp.id('org'), pg_temp.id(family)) $$;

select ok(not has_function_privilege('authenticated', f, 'execute'), 'clients cannot call ' || f)
  from unnest(array['public.claim_waiting_family_questions(uuid,uuid)',
    'public.set_default_family_lead(uuid,uuid,uuid)', 'public.assign_default_family_lead(uuid,uuid)']) f;
select ok(not has_table_privilege('authenticated', 'public.default_family_leads', 'select'),
  'nor read who is chosen');

-- ─── Questions asked before there were staff ───
select pg_temp.family('mum-family'), pg_temp.link('mum-family', 'mum');
select pg_temp.ask('q1', 'mum');
select is(pg_temp.owner('q1'), null, 'a question waits without an owner');
select pg_temp.assign('admin', 'lead', 'mum-family');
select is(pg_temp.owner('q1'), null, 'a lead who can''t answer support doesn''t take it');
select pg_temp.assign('second', 'team', 'mum-family');
select is(pg_temp.owner('q1'), pg_temp.id('second'), 'the first of the team who can does');
select results_eq($$ select kind, actor_profile_id, to_value from public.support_request_events
    where request_id = (select id from public.support_requests where root_message_id = pg_temp.id('q1'))
      and kind = 'assigned' $$,
  $$ values ('assigned', null::uuid, pg_temp.id('second')::text) $$, 'and its history says so');
update public.staff_assignments set ended_at = now() where org_id = pg_temp.id('org');
select pg_temp.assign('lead', 'lead', 'mum-family');
select is(pg_temp.owner('q1'), pg_temp.id('second'), 'a question with an owner keeps them');

update public.support_requests set assignee_profile_id = null, category = 'confidential'
 where root_message_id = pg_temp.id('q1');
update public.staff_assignments set ended_at = now() where org_id = pg_temp.id('org');
select pg_temp.assign('lead', 'lead', 'mum-family');
select is(pg_temp.owner('q1'), null, 'a confidential one is never taken');
update public.support_requests set category = 'general' where root_message_id = pg_temp.id('q1');
select pg_temp.settle('q1');
select is(public.claim_waiting_family_questions(pg_temp.id('org'), pg_temp.id('mum-family')), 0,
  'nor a resolved one');

-- A child invited by email is linked to the family later, when they accept.
select pg_temp.family('dad-family'), pg_temp.assign('second', 'lead', 'dad-family');
select pg_temp.ask('q2', 'dad');
select is(pg_temp.owner('q2'), null, 'someone not in the family yet has no owner');
select pg_temp.link('dad-family', 'dad');
select is(pg_temp.owner('q2'), pg_temp.id('second'), 'joining it hands their question over');

-- ─── The lead for new families ───
select pg_temp.family('early');
select is(pg_temp.default_for('early'), 0::bigint, 'nobody is assigned until someone is chosen');
select throws_ok($$ select pg_temp.choose('mum') $$, 'P0001', null, 'only staff can be chosen');
select pg_temp.choose('lead');
select pg_temp.choose('lead');
select is((select count(*) from public.audit_events where org_id = pg_temp.id('org')
    and action = 'staff_assignments.default_lead'), 1::bigint, 'the choice is in the audit log, once');
select pg_temp.family('old', '1 day');
select is(pg_temp.default_for('old'), 0::bigint, 'a family from before the choice is left alone');
select pg_temp.family('new');
select is((select staff_profile_id from public.assign_default_family_lead(pg_temp.id('org'), pg_temp.id('new'))),
  pg_temp.id('lead'), 'a new one gets the lead');
select is(pg_temp.default_for('new'), 0::bigint, 'once');
update public.staff_assignments set ended_at = now() where family_id = pg_temp.id('new');
select is(pg_temp.default_for('new'), 0::bigint, 'and not again after someone removes them');
select is((select count(*) from public.assign_default_family_lead(pg_temp.id('other-org'), pg_temp.id('early'))),
  0::bigint, 'another organization''s family is not found');
select pg_temp.family('later');
update public.accounts set status = 'suspended' where id = pg_temp.id('lead-account');
select is(pg_temp.default_for('later'), 0::bigint, 'someone who can''t act isn''t assigned');
update public.accounts set status = 'active' where id = pg_temp.id('lead-account');
select public.set_default_family_lead(pg_temp.id('org'), null, pg_temp.id('admin-account'));
select is(pg_temp.default_for('later'), 0::bigint, 'and nobody is once it is turned off');

select * from finish();
rollback;

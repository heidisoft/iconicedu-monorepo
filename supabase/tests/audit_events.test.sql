begin;
create extension if not exists pgtap with schema extensions;
select plan(25);
-- Synthetic people only.
create function pg_temp.id(name text) returns uuid language sql immutable as
  $$ select md5('audit-events-test:' || name)::uuid $$;

-- Access ----------------------------------------------------------------------------
select ok(not has_table_privilege('authenticated', 'public.audit_events', 'SELECT'),
  'Signed-in clients cannot read the audit log');
select ok(not has_table_privilege('anon', 'public.audit_events', 'INSERT'),
  'Anonymous clients cannot write the audit log');
select ok(not has_table_privilege('service_role', 'public.audit_events', 'UPDATE')
          and not has_table_privilege('service_role', 'public.audit_events', 'DELETE'),
  'Even the API can only read and add audit events');
select ok(not has_function_privilege('authenticated',
  'public.record_audit_event(uuid, text, uuid, text, text, jsonb, text, jsonb, jsonb, uuid, uuid[], text, text, text, text, uuid, timestamptz, uuid)',
  'EXECUTE'), 'Clients cannot record audit events');

-- The catalog -----------------------------------------------------------------------
select is(
  (select count(*)::int from public.audit_actions
    where category = 'safeguarding' and visible_to_subjects),
  0, 'No safeguarding action is shown to the person it is about');
select throws_ok($$
  insert into public.audit_actions (action, category, visible_to_subjects)
  values ('conversation.peeked', 'safeguarding', true)
$$, '23514', null, 'A safeguarding action cannot be made visible to its subject');
select throws_ok($$
  insert into public.audit_events (org_id, actor_kind, action, source)
  values (gen_random_uuid(), 'system', 'nobody.declared_this', 'api')
$$, '23503', null, 'An action missing from the catalog is refused');

-- Fixtures --------------------------------------------------------------------------
insert into public.orgs (id, name, slug) values (pg_temp.id('org'), 'Audit', 'audit-events-test');
insert into auth.users (id)
select pg_temp.id(n || '-user') from unnest(array['staff', 'parent', 'child']) n;
insert into public.accounts (id, org_id, auth_user_id, status, onboarding_completed_at)
select pg_temp.id(n || '-account'), pg_temp.id('org'), pg_temp.id(n || '-user'), 'active', now()
  from unnest(array['staff', 'parent', 'child']) n;
insert into public.profiles (id, org_id, account_id, kind, display_name, avatar_source, timezone)
select pg_temp.id(n), pg_temp.id('org'), pg_temp.id(n || '-account'), k::public.profile_kind,
       initcap(n), 'seed', 'UTC'
  from (values ('staff', 'staff'), ('parent', 'guardian'), ('child', 'child')) p(n, k);
insert into public.families (id, org_id, display_name)
values (pg_temp.id('family'), pg_temp.id('org'), 'Family');

-- Writing ---------------------------------------------------------------------------
select ok(
  public.record_audit_event(
    p_org_id => pg_temp.id('org'),
    p_action => 'role.assigned',
    p_actor_account_id => pg_temp.id('staff-account'),
    p_target_type => 'account',
    p_target_id => pg_temp.id('parent-account')::text,
    p_details => jsonb_build_object('roleKey', 'admin', 'password', 'hunter2')
  ) is not null,
  'The database records an event');
select is(
  (select actor_label from public.audit_events
    where action = 'role.assigned' and org_id = pg_temp.id('org')),
  'Staff', 'The actor''s name is kept with the event');
select ok(
  (select pg_temp.id('parent-account') = any(subject_account_ids) from public.audit_events
    where action = 'role.assigned' and org_id = pg_temp.id('org')),
  'The account a change targets is one of its subjects');
select ok(
  (select not (details ? 'password') from public.audit_events
    where action = 'role.assigned' and org_id = pg_temp.id('org')),
  'Secret fields are dropped from the details');

select throws_ok($$
  select public.record_audit_event(
    p_org_id => pg_temp.id('org'),
    p_action => 'billing.discount_published',
    p_actor_account_id => pg_temp.id('staff-account'))
$$, '23514', null, 'A money change needs a reason');

insert into public.audit_events (org_id, actor_kind, actor_account_id, action, target_type, target_id, source)
values (pg_temp.id('org'), 'account', pg_temp.id('staff-account'), 'role.removed', 'account',
        pg_temp.id('parent-account')::text, 'api');
select results_eq(
  $$ select actor_label, pg_temp.id('parent-account') = any(subject_account_ids) from public.audit_events
      where action = 'role.removed' and org_id = pg_temp.id('org') $$,
  $$ values ('Staff'::text, true) $$,
  'A direct insert gets the same name and subjects as the function');

-- Append-only -----------------------------------------------------------------------
select throws_ok($$
  update public.audit_events set action = 'role.removed' where org_id = pg_temp.id('org')
$$, '42501', null, 'Audit events cannot be changed');
select throws_ok($$
  delete from public.audit_events where org_id = pg_temp.id('org')
$$, '42501', null, 'Audit events cannot be deleted');

-- The older logs are gone; their writers use audit_events ------------------------
select ok(
  to_regclass('public.org_audit_events') is null
    and to_regclass('public.billing_audit_events') is null
    and to_regclass('public.profile_change_events') is null
    and to_regclass('public.channel_live_session_audit_events') is null,
  'The four older audit tables are retired');

insert into public.family_billing_accounts (id, org_id, family_id, currency)
values (pg_temp.id('billing-account'), pg_temp.id('org'), pg_temp.id('family'), 'USD');
insert into public.audit_events
  (id, org_id, actor_kind, actor_account_id, actor_role, action, target_type, target_id,
   reason, after_values, details)
values (pg_temp.id('billing-event'), pg_temp.id('org'), 'account', pg_temp.id('staff-account'),
        'staff', 'billing.payment_method_removed', 'billing_record',
        pg_temp.id('billing-account')::text, 'Card expired', '{"brand":"visa"}',
        '{"requestSource":"billing-api"}');
select results_eq(
  $$ select family_id, actor_label from public.audit_events where id = pg_temp.id('billing-event') $$,
  $$ values (pg_temp.id('family'), 'Staff'::text) $$,
  'A billing record finds its family from the billing account');

insert into public.audit_events (id, org_id, actor_kind, action, target_type, target_id, reason)
values (pg_temp.id('billing-new'), pg_temp.id('org'), 'system', 'billing.brand_new_thing',
        'billing_record', gen_random_uuid()::text, 'Automatic');
select results_eq(
  $$ select a.category, a.visible_to_subjects, a.retention from public.audit_events e
       join public.audit_actions a using (action) where e.id = pg_temp.id('billing-new') $$,
  $$ values ('billing'::text, false, 'financial'::text) $$,
  'An undeclared billing action is declared privately instead of failing the write');

update public.profiles set display_name = 'Parent Renamed' where id = pg_temp.id('parent');
select results_eq(
  $$ select before_values, after_values from public.audit_events
      where action = 'profile.updated' and target_id = pg_temp.id('parent')::text
      order by occurred_at desc limit 1 $$,
  $$ values ('{"display_name":"Parent"}'::jsonb, '{"display_name":"Parent Renamed"}'::jsonb) $$,
  'A profile change keeps only the fields that changed');
select ok(
  (select pg_temp.id('parent-account') = any(subject_account_ids) from public.audit_events
    where action = 'profile.updated' and target_id = pg_temp.id('parent')::text
    order by occurred_at desc limit 1),
  'The person whose profile changed can see it');

-- Retention and erasure -------------------------------------------------------------
select is(public.purge_expired_audit_events(), 0, 'Recent events are kept');

-- An organization may keep its log longer, never shorter.
insert into public.org_audit_settings (org_id, keep_years) values (pg_temp.id('org'), 10);
insert into public.audit_events (id, occurred_at, org_id, actor_kind, action, source)
values (pg_temp.id('old-kept'), now() - interval '8 years', pg_temp.id('org'), 'system',
        'role.removed', 'api'),
       (pg_temp.id('old-gone'), now() - interval '8 years', pg_temp.id('elsewhere'), 'system',
        'role.removed', 'api');
select is(public.purge_expired_audit_events(), 1,
  'An 8-year-old event goes where the minimum applies');
select ok(exists (select 1 from public.audit_events where id = pg_temp.id('old-kept')),
  'and stays where the organization keeps its log for 10 years');

select ok(public.erase_account_from_audit(pg_temp.id('staff-account')) > 0,
  'Erasing an account updates its events');
select results_eq(
  $$ select distinct actor_label, actor_account_id from public.audit_events
      where org_id = pg_temp.id('org') and actor_account_id = pg_temp.id('staff-account') $$,
  $$ values ('Deleted user'::text, pg_temp.id('staff-account')) $$,
  'An erased actor keeps their id but loses their name');

select * from finish();
rollback;

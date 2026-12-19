begin;
create extension if not exists pgtap with schema extensions;
select plan(22);

insert into public.orgs(id, name, slug)
values ('b1000000-0000-4000-8000-000000000001', 'Projection test', 'projection-test');
insert into auth.users(id) values ('b2000000-0000-4000-8000-000000000001');
insert into public.accounts(id, org_id, auth_user_id)
values ('b3000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000001');
insert into public.profiles(id, org_id, account_id, kind, display_name, avatar_source)
values ('b4000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'b3000000-0000-4000-8000-000000000001', 'guardian', 'Projection recipient', 'seed');
insert into public.activity_events(
  id, org_id, event_type, occurred_at, source_kind, scope, payload, audience_rules
) values (
  'b5000000-0000-4000-8000-000000000001',
  'b1000000-0000-4000-8000-000000000001',
  'test.projected', now(), 'system', '{"kind":"global"}', '{}', '[]'
);

select ok(
  not has_function_privilege('anon', 'public.upsert_activity_feed_projection(jsonb)', 'execute'),
  'anonymous callers cannot project activity'
);
select ok(
  not has_function_privilege('authenticated', 'public.upsert_activity_feed_projection(jsonb)', 'execute'),
  'authenticated callers cannot project activity'
);
select ok(
  has_function_privilege('service_role', 'public.upsert_activity_feed_projection(jsonb)', 'execute'),
  'service role can project activity'
);

create temp table projection_input(payload jsonb);
insert into projection_input values (jsonb_build_object(
  'org_id', 'b1000000-0000-4000-8000-000000000001',
  'recipient_profile_id', 'b4000000-0000-4000-8000-000000000001',
  'source_event_id', 'b5000000-0000-4000-8000-000000000001',
  'dedupe_key', 'test.projected:recipient',
  'kind', 'leaf',
  'occurred_at', '2026-12-19T10:00:00Z',
  'tab_key', 'all',
  'audience', '{"scope":"global"}'::jsonb,
  'verb', 'created',
  'content', '{"headline":{"primary":"Created"}}'::jsonb,
  'summary', 'Original',
  'importance', 'normal',
  'is_read', false,
  'metadata', '{}'::jsonb,
  'created_at', '2026-12-19T10:00:00Z',
  'updated_at', '2026-12-19T10:00:00Z'
));

create temp table first_result as
select * from public.upsert_activity_feed_projection((select payload from projection_input));
select is((select write_action from first_result), 'inserted', 'first projection inserts');
select is((select count(*) from public.activity_feed_items where source_event_id='b5000000-0000-4000-8000-000000000001'), 1::bigint, 'one feed row exists');

create temp table first_version as
select ctid::text as tuple_location, updated_at, created_at
from public.activity_feed_items
where source_event_id='b5000000-0000-4000-8000-000000000001';

create temp table replay_result as
select * from public.upsert_activity_feed_projection(
  (select payload || '{"updated_at":"2026-12-19T11:00:00Z"}'::jsonb from projection_input)
);
select is((select write_action from replay_result), 'unchanged', 'identical replay is unchanged');
select is(
  (select ctid::text from public.activity_feed_items where source_event_id='b5000000-0000-4000-8000-000000000001'),
  (select tuple_location from first_version),
  'identical replay creates no tuple version'
);
select is(
  (select updated_at from public.activity_feed_items where source_event_id='b5000000-0000-4000-8000-000000000001'),
  (select updated_at from first_version),
  'identical replay preserves updated_at'
);

create temp table update_result as
select * from public.upsert_activity_feed_projection(
  (select payload || '{"summary":"Changed","updated_at":"2026-12-19T12:00:00Z"}'::jsonb from projection_input)
);
select is((select write_action from update_result), 'updated', 'semantic change updates');
select is(
  (select summary from public.activity_feed_items where source_event_id='b5000000-0000-4000-8000-000000000001'),
  'Changed',
  'semantic content is updated'
);
select is(
  (select created_at from public.activity_feed_items where source_event_id='b5000000-0000-4000-8000-000000000001'),
  (select created_at from first_version),
  'semantic update preserves creation time'
);

update public.activity_feed_items set is_read = true, read_at = now()
where source_event_id='b5000000-0000-4000-8000-000000000001';
select is((select write_action from public.upsert_activity_feed_projection(
  (select payload || '{"summary":"Changed"}'::jsonb from projection_input)
)), 'unchanged', 'replay preserves recipient read state');
select ok((select is_read from public.activity_feed_items where source_event_id='b5000000-0000-4000-8000-000000000001'), 'recipient remains read');
update public.activity_feed_items set dedupe_key = null
where source_event_id='b5000000-0000-4000-8000-000000000001';
select is((select write_action from public.upsert_activity_feed_projection(
  (select payload || '{"summary":"Changed","dedupe_key":null}'::jsonb from projection_input)
)), 'unchanged', 'source-event conflict also skips identical replay');

-- Reproduce the production schema where the obsolete completion table is absent.
-- The cleanup must commit the notification update independently of that table.
alter table if exists public.class_session_completion_votes rename to test_legacy_completion_votes;
select ok(to_regclass('public.class_session_completion_votes') is null, 'legacy completion table is absent');
update public.activity_feed_items set is_read = false, read_at = null
where source_event_id='b5000000-0000-4000-8000-000000000001';
select lives_ok($$select * from public.run_stale_activity_cleanup('2027-01-01'::timestamptz)$$,
  'stale cleanup succeeds independently of legacy completion processing');
select ok((select is_read from public.activity_feed_items where source_event_id='b5000000-0000-4000-8000-000000000001'), 'stale row is marked read');
select is((select notifications_marked_read from public.run_stale_activity_cleanup('2027-01-01'::timestamptz)), 0, 'second cleanup writes no rows');
select is((select write_action from public.upsert_activity_feed_projection(
  (select payload || '{"summary":"Changed","dedupe_key":null}'::jsonb from projection_input)
)), 'unchanged', 'system read metadata does not cause a projection rewrite');

-- A deliberate dedupe refresh updates the same row and reopens its read state.
update public.activity_feed_items set dedupe_key = 'test.projected:recipient'
where source_event_id='b5000000-0000-4000-8000-000000000001';
insert into public.activity_events(id, org_id, event_type, occurred_at, source_kind, scope, payload, audience_rules)
values ('b5000000-0000-4000-8000-000000000002', 'b1000000-0000-4000-8000-000000000001', 'test.projected', now(), 'system', '{"kind":"global"}', '{}', '[]');
select is((select write_action from public.upsert_activity_feed_projection(
  (select payload || '{"source_event_id":"b5000000-0000-4000-8000-000000000002","summary":"New event"}'::jsonb from projection_input)
)), 'updated', 'new source event refreshes an intentional dedupe key');
select is((select id from public.activity_feed_items where source_event_id='b5000000-0000-4000-8000-000000000002'), (select item_id from first_result), 'dedupe refresh preserves identity');
select ok((select not is_read from public.activity_feed_items where source_event_id='b5000000-0000-4000-8000-000000000002'), 'intentional refresh reopens read state');

select * from finish();
rollback;

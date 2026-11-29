-- Real-schema regression for the tutor and staff confirmation write contracts.
-- All schema changes and synthetic fixtures are rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);
set session_replication_role = replica;

insert into public.class_session_completions
  (id, org_id, schedule_id, occurrence_key, profile_id, role, status, session_end_at, expires_at, updated_by)
values
  ('e1000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000001', 'e3000000-0000-4000-8000-000000000001', '2030-01-01 10:00Z', 'e4000000-0000-4000-8000-000000000001', 'educator', 'pending', '2030-01-01 11:00Z', '2030-01-04 11:00Z', null),
  ('e1000000-0000-4000-8000-000000000002', 'e2000000-0000-4000-8000-000000000001', 'e3000000-0000-4000-8000-000000000002', '2030-01-01 10:00Z', 'e4000000-0000-4000-8000-000000000001', 'educator', 'pending', '2030-01-01 11:00Z', '2030-01-04 11:00Z', null),
  ('e1000000-0000-4000-8000-000000000003', 'e2000000-0000-4000-8000-000000000001', 'e3000000-0000-4000-8000-000000000002', '2030-01-01 10:00Z', 'e4000000-0000-4000-8000-000000000002', 'guardian', 'pending', '2030-01-01 11:00Z', '2030-01-04 11:00Z', null),
  ('e1000000-0000-4000-8000-000000000004', 'e2000000-0000-4000-8000-000000000001', 'e3000000-0000-4000-8000-000000000003', '2030-01-01 10:00Z', 'e4000000-0000-4000-8000-000000000001', 'educator', 'confirmed', '2030-01-01 11:00Z', '2030-01-04 11:00Z', 'e4000000-0000-4000-8000-000000000003');

-- Reproduce production drift even on a fully migrated developer database.
alter table public.class_session_completions drop column confirmed_by;
select throws_ok($$update public.class_session_completions set status='confirmed', confirmed_by=profile_id where id='e1000000-0000-4000-8000-000000000001'$$,
  '42703', null, 'tutor confirmation fails before the schema repair');
select throws_ok($$update public.class_session_completions set status='confirmed', confirmed_by='e4000000-0000-4000-8000-000000000003' where schedule_id='e3000000-0000-4000-8000-000000000002'$$,
  '42703', null, 'staff confirmation fails on the same missing column');

\ir ../migrations/20261128220000_repair_session_completion_confirmation_schema.sql
select has_column('public', 'class_session_completions', 'confirmed_by', 'repair restores confirmer attribution');
select ok((select count(*)=3 from information_schema.columns where table_schema='public' and table_name='class_session_completions' and column_name in ('reported_at','report_category','report_reason')), 'reporting contract is also present');
select is((select confirmed_by from public.class_session_completions where id='e1000000-0000-4000-8000-000000000004'), 'e4000000-0000-4000-8000-000000000003'::uuid, 'legacy staff confirmation is backfilled');

select lives_ok($$update public.class_session_completions set status='confirmed', confirmed_at=now(), confirmed_by=profile_id, resolved_at=now(), updated_at=now(), updated_by=profile_id where id='e1000000-0000-4000-8000-000000000001' and status='pending'$$, 'tutor confirmation write succeeds after repair');
select is((select confirmed_by from public.class_session_completions where id='e1000000-0000-4000-8000-000000000001'), 'e4000000-0000-4000-8000-000000000001'::uuid, 'tutor remains the confirmer');
select lives_ok($$update public.class_session_completions set status='confirmed', confirmed_at=now(), confirmed_by='e4000000-0000-4000-8000-000000000003', resolved_at=now(), verified_minutes=45, verification_note='Synthetic shorter lesson', updated_at=now(), updated_by='e4000000-0000-4000-8000-000000000003' where schedule_id='e3000000-0000-4000-8000-000000000002' and status='pending'$$, 'staff confirmation writes both parties and verified duration');
select is((select count(*)::integer from public.class_session_completions where schedule_id='e3000000-0000-4000-8000-000000000002' and status='confirmed' and verified_minutes=45 and confirmed_by='e4000000-0000-4000-8000-000000000003'), 2, 'staff confirmation resolves both participant rows');

-- A later participant rating must not erase the staff's confirmation identity.
update public.class_session_completions set updated_by=profile_id, rating=5,
 reported_at=now(), report_category='did_not_happen', report_reason='Synthetic report'
 where id='e1000000-0000-4000-8000-000000000002';
\ir ../migrations/20261128220000_repair_session_completion_confirmation_schema.sql
select is((select confirmed_by from public.class_session_completions where id='e1000000-0000-4000-8000-000000000002'), 'e4000000-0000-4000-8000-000000000003'::uuid, 'rerunning repair preserves staff attribution after rating');
select is((select report_reason from public.class_session_completions where id='e1000000-0000-4000-8000-000000000002'), 'Synthetic report', 'rerunning repair preserves existing report data');
select throws_ok($$update public.class_session_completions set report_category='invalid' where id='e1000000-0000-4000-8000-000000000002'$$, '23514', null, 'report constraints remain enforced');
select * from finish();
rollback;

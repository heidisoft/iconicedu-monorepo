begin;
create extension if not exists pgtap with schema extensions;
select plan(16);
-- ADR-032 Phase 4. Synthetic people only.

create temporary table ids as
select gen_random_uuid() as org, gen_random_uuid() as family, gen_random_uuid() as staff,
       gen_random_uuid() as tutor_account, gen_random_uuid() as tutor,
       gen_random_uuid() as learner_account, gen_random_uuid() as learner,
       gen_random_uuid() as subject, gen_random_uuid() as offering,
       gen_random_uuid() as hold, gen_random_uuid() as enrollment,
       gen_random_uuid() as proposal, gen_random_uuid() as other_hold;

insert into public.orgs (id, name, slug) select org, 'Proposals', 'proposals-' || org from ids;
insert into public.families (id, org_id, display_name) select family, org, 'Family' from ids;
insert into public.accounts (id, org_id)
select staff, org from ids union all select tutor_account, org from ids
union all select learner_account, org from ids;
insert into public.profiles (id, org_id, account_id, kind)
select tutor, org, tutor_account, 'educator'::public.profile_kind from ids
union all select learner, org, learner_account, 'child'::public.profile_kind from ids;
insert into public.educator_profiles (profile_id, org_id) select tutor, org from ids;
insert into public.org_subject_catalog (id, org_id, subject, subject_key)
select subject, org, 'Algebra', 'algebra' from ids;
insert into public.tutoring_class_offerings (id, org_id, subject_id, effective_from, duration_minutes,
  base_minutes, default_payment_option, allowed_first_purchases, default_first_purchase,
  created_by_account_id, meeting_provider)
select offering, org, subject, '2026-12-01', 60, 60, 'pay_after', array['first_lesson'],
       'first_lesson', staff, 'zoom' from ids;
insert into public.booking_holds (id, org_id, operation_key, billing_family_id, learner_profile_id,
  tutor_profile_id, subject_id, offering_id, payment_option, weekday, tutor_local_time,
  tutor_timezone, currency, quote_version, quote, status, resolved_at, expires_at,
  created_by_kind, created_by_account_id)
select h, org, 'op-' || h, family, learner, tutor, subject, offering, 'pay_after', 'TU', '17:00',
       'UTC', 'USD', repeat('a', 64), '{}'::jsonb, s, r, now() + interval '20 minutes',
       'guardian', staff
  from ids, lateral (values (hold, 'confirmed', now()), (other_hold, 'held', null::timestamptz))
       as x(h, s, r);
insert into public.tutoring_enrollments (id, org_id, hold_id, billing_family_id, learner_profile_id,
  tutor_profile_id, subject_id, offering_id, payment_option, billing_start_date, policy_snapshot,
  quote, paying_guardian_account_id, accepted_terms_version, confirmed_by_kind,
  confirmed_by_account_id, confirmation_method)
select enrollment, org, hold, family, learner, tutor, subject, offering, 'pay_after', '2026-12-01',
       '{}', '{}', staff, 'terms-v', 'guardian', staff, 'self_service' from ids;

create function pg_temp.claim(time_id uuid, from_at timestamptz) returns void language sql as $$
  insert into public.booking_occurrence_claims
    (org_id, proposal_time_id, tutor_profile_id, learner_profile_id, slot)
  select org, time_id, tutor, learner, tstzrange(from_at, from_at + interval '1 hour', '[)')
    from ids $$;

-- ─── Privileges ───
select ok(not has_table_privilege('authenticated', 'public.tutoring_lesson_proposals', 'select'),
  'signed-in people cannot read proposals directly');
select ok(not has_table_privilege('anon', 'public.tutoring_lesson_proposal_times', 'select'),
  'nor proposal times');
select ok(not has_function_privilege('authenticated', 'public.expire_lesson_proposals(uuid)', 'EXECUTE'),
  'expiry is service-role only');

-- ─── A proposal holds its times ───
insert into public.tutoring_lesson_proposals (id, org_id, enrollment_id, tutor_profile_id,
  proposed_by_account_id, status, expires_at, operation_key, created_at)
select proposal, org, enrollment, tutor, tutor_account, 'awaiting_family',
       now() + interval '2 days', 'proposal-1', now() - interval '1 day' from ids;
insert into public.tutoring_lesson_proposal_times (org_id, proposal_id, start_at, end_at)
select org, proposal, t, t + interval '1 hour'
  from ids, unnest(array['2099-03-10 17:00+00'::timestamptz, '2099-03-11 17:00+00']) t;
select pg_temp.claim(id, start_at) from public.tutoring_lesson_proposal_times;

select is((select count(*)::int from public.booking_occurrence_claims
            where proposal_time_id is not null and active), 2,
  'each proposed time claims the tutor and learner');
select throws_ok($$
  insert into public.booking_occurrence_claims
    (org_id, hold_id, tutor_profile_id, learner_profile_id, slot)
  select org, other_hold, tutor, learner,
         tstzrange('2099-03-10 17:30+00', '2099-03-10 18:30+00', '[)') from ids $$,
  '23P01', null, 'a booking hold cannot take a time a proposal holds');
select throws_ok($$
  insert into public.booking_occurrence_claims
    (org_id, hold_id, proposal_time_id, tutor_profile_id, learner_profile_id, slot)
  select org, other_hold, (select id from public.tutoring_lesson_proposal_times limit 1), tutor,
         learner, tstzrange('2099-04-10 17:00+00', '2099-04-10 18:00+00', '[)') from ids $$,
  '23514', null, 'a claim comes from a hold or a proposal time, not both');

-- ─── Accepting some frees the rest ───
update public.tutoring_lesson_proposal_times set status = 'released'
 where start_at = '2099-03-11 17:00+00';
select is((select count(*)::int from public.booking_occurrence_claims
            where proposal_time_id is not null and active), 1,
  'a time not chosen is freed at once');

-- ─── Statuses move forward ───
select throws_ok($$ update public.tutoring_lesson_proposals set status = 'awaiting_staff' $$,
  '23514', null, 'a proposal never goes back to waiting for staff');
select throws_ok($$ update public.tutoring_lesson_proposals set status = 'awaiting_payment' $$,
  '23514', null, 'waiting for payment needs the payment');
select throws_ok($$ update public.tutoring_lesson_proposals set operation_key = 'other' $$,
  '23514', null, 'its identity cannot change');

-- ─── Expiry ───
update public.tutoring_lesson_proposals set expires_at = now() - interval '1 second';
select is(public.expire_lesson_proposals((select org from ids)), 1, 'a proposal past its time expires');
select is((select status from public.tutoring_lesson_proposals), 'expired', 'and is marked expired');
select is((select count(*)::int from public.booking_occurrence_claims
            where proposal_time_id is not null and active), 0,
  'its times are freed');
select is((select count(*)::int from public.event_outbox
            where dedupe_key like 'billing_notice:lesson_proposal:%:expired'
              and org_id = (select org from ids)), 1,
  'the tutor is told');
select is(public.expire_lesson_proposals((select org from ids)), 0, 'expiring again does nothing');

-- ─── Tutors book extra lessons ───
select ok(exists (select 1 from pg_constraint
                   where conname = 'tutoring_extra_lessons_booked_by_check'
                     and pg_get_constraintdef(oid) like '%tutor%'),
  'an extra lesson can be booked by the tutor');

select * from finish();
rollback;

begin;
create extension if not exists pgtap with schema extensions;
select plan(17);
-- ADR-032 Phase 5 (§7): a tutor's new class offer. Synthetic people only.

create temporary table ids as
select gen_random_uuid() as org, gen_random_uuid() as family, gen_random_uuid() as staff,
       gen_random_uuid() as tutor_account, gen_random_uuid() as tutor,
       gen_random_uuid() as learner_account, gen_random_uuid() as learner,
       gen_random_uuid() as subject, gen_random_uuid() as offering,
       gen_random_uuid() as offer, gen_random_uuid() as hold, gen_random_uuid() as other_offer;

insert into public.orgs (id, name, slug) select org, 'Class offers', 'class-offers-' || org from ids;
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

create function pg_temp.offer(offer_id uuid, key text) returns void language sql as $$
  insert into public.tutoring_class_offers (id, org_id, family_id, tutor_profile_id, subject_id,
    grade_id, first_lesson_at, duration_minutes, recurrence_weekday, recurrence_local_time,
    recurrence_timezone, status, expires_at, proposed_by_account_id, operation_key, created_at)
  select offer_id, org, family, tutor, subject, 'grade-7', '2099-03-11 10:00+00', 60, 'WE',
         '10:00', 'UTC', 'awaiting_family', now() + interval '2 days', tutor_account, key,
         now() - interval '1 day'
    from ids $$;

create function pg_temp.claim(offer_id uuid, from_at timestamptz) returns void language sql as $$
  insert into public.booking_occurrence_claims
    (org_id, class_offer_id, tutor_profile_id, learner_profile_id, slot)
  select org, offer_id, tutor, null, tstzrange(from_at, from_at + interval '1 hour', '[)')
    from ids $$;

-- ─── Privileges ───
select ok(not has_table_privilege('authenticated', 'public.tutoring_class_offers', 'select'),
  'signed-in people cannot read offers directly');
select ok(not has_function_privilege('authenticated', 'public.expire_class_offers(uuid)', 'EXECUTE'),
  'expiry is service-role only');
select ok(not has_function_privilege('authenticated',
  'public.enqueue_class_offer_tutor_notice(uuid, text)', 'EXECUTE'),
  'nor can anyone else write the tutor''s notices');

-- ─── An offer holds the tutor's time, with no learner ───
select pg_temp.offer(offer, 'offer-1') from ids;
select pg_temp.claim(offer, t) from ids,
  unnest(array['2099-03-11 10:00+00'::timestamptz, '2099-03-18 10:00+00']) t;

select is((select count(*)::int from public.booking_occurrence_claims
            where class_offer_id is not null and active and learner_profile_id is null), 2,
  'each weekly lesson claims the tutor, with no learner yet');
select throws_ok($$
  select pg_temp.offer(gen_random_uuid(), 'offer-again') $$,
  '23505', null, 'a second open offer to the same family is refused');
select throws_ok($$
  insert into public.booking_occurrence_claims
    (org_id, proposal_time_id, tutor_profile_id, learner_profile_id, slot)
  select org, null, tutor, null, tstzrange('2099-04-01 10:00+00', '2099-04-01 11:00+00', '[)')
    from ids $$,
  '23514', null, 'only an offer may leave the learner out');

-- Another family's offer from the same tutor cannot take the same time.
insert into public.families (id, org_id, display_name)
select other_offer, org, 'Other family' from ids;
insert into public.tutoring_class_offers (id, org_id, family_id, tutor_profile_id, subject_id,
  grade_id, first_lesson_at, duration_minutes, recurrence_weekday, recurrence_local_time,
  recurrence_timezone, status, expires_at, proposed_by_account_id, operation_key, created_at)
select other_offer, org, other_offer, tutor, subject, 'grade-7', '2099-03-11 10:00+00', 60, 'WE',
       '10:00', 'UTC', 'awaiting_family', now() + interval '2 days', tutor_account, 'offer-2',
       now() - interval '1 day' from ids;
select pg_temp.claim(other_offer, '2099-03-25 10:00+00') from ids;
select throws_ok($$
  select pg_temp.claim(other_offer, '2099-03-11 10:30+00') from ids $$,
  '23P01', null, 'two offers cannot hold the tutor at the same time');

-- ─── Statuses move forward only ───
select throws_ok($$
  update public.tutoring_class_offers set status = 'booked', resolved_at = now()
   where id = (select offer from ids) $$,
  '23514', null, 'an offer is chosen before it is booked');
select throws_ok($$
  update public.tutoring_class_offers set grade_id = 'grade-8' where id = (select offer from ids) $$,
  '23514', null, 'what was offered cannot change');

-- ─── Choosing a child: the offer follows its booking hold ───
insert into public.booking_holds (id, org_id, operation_key, billing_family_id, learner_profile_id,
  tutor_profile_id, subject_id, offering_id, payment_option, weekday, tutor_local_time,
  tutor_timezone, currency, quote_version, quote, expires_at, created_by_kind,
  created_by_account_id, class_offer_id)
select hold, org, 'op-' || hold, family, learner, tutor, subject, offering, 'pay_after', 'WE',
       '10:00', 'UTC', 'USD', repeat('a', 64), '{}'::jsonb, now() + interval '2 days',
       'guardian', staff, offer from ids;
update public.tutoring_class_offers set status = 'chosen', hold_id = (select hold from ids),
       learner_profile_id = (select learner from ids)
 where id = (select offer from ids);

select is((select count(*)::int from public.booking_occurrence_claims
            where class_offer_id = (select offer from ids) and active), 0,
  'choosing a child frees the offer''s claims');

insert into public.tutoring_enrollments (org_id, hold_id, billing_family_id, learner_profile_id,
  tutor_profile_id, subject_id, offering_id, payment_option, billing_start_date, policy_snapshot,
  quote, paying_guardian_account_id, accepted_terms_version, confirmed_by_kind,
  confirmed_by_account_id, confirmation_method)
select org, hold, family, learner, tutor, subject, offering, 'pay_after', '2099-03-01',
       '{}', '{}', staff, 'terms-v', 'guardian', staff, 'self_service' from ids;
select is((select class_offer_id from public.tutoring_enrollments
            where hold_id = (select hold from ids)), (select offer from ids),
  'the enrollment records the offer it came from');

update public.booking_holds set status = 'confirmed', resolved_at = now()
 where id = (select hold from ids);
select is((select status from public.tutoring_class_offers where id = (select offer from ids)),
  'booked', 'a confirmed hold books its offer');
select is((select payload ->> 'verb' from public.event_outbox
            where dedupe_key = 'billing_notice:class_offer:' || (select offer from ids) || ':booked'),
  'billing.class_offer.booked', 'and the tutor is told');
select is((select (payload -> 'recipientProfileIds' ->> 0)::uuid from public.event_outbox
            where dedupe_key = 'billing_notice:class_offer:' || (select offer from ids) || ':booked'),
  (select tutor from ids), 'only the tutor');

-- ─── Expiry ───
select is(public.expire_class_offers((select org from ids)), 0,
  'an offer still within its time is left alone');
update public.tutoring_class_offers set expires_at = now()
 where id = (select other_offer from ids);
select is(public.expire_class_offers((select org from ids)), 1, 'a lapsed offer expires');
select is((select count(*)::int from public.booking_occurrence_claims
            where class_offer_id = (select other_offer from ids) and active), 0,
  'and frees the tutor''s time');

select * from finish();
rollback;

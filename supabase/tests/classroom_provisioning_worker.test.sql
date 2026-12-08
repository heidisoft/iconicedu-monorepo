begin;
select plan(9);

select ok(not has_function_privilege('authenticated', 'public.claim_classroom_provisioning(integer,text,integer,uuid,uuid)', 'EXECUTE'),
  'Provisioning claims are service-role-only');

create temporary table ids as
select gen_random_uuid() as org, gen_random_uuid() as family, gen_random_uuid() as staff,
       gen_random_uuid() as tutor_account, gen_random_uuid() as tutor,
       gen_random_uuid() as learner_account, gen_random_uuid() as learner,
       gen_random_uuid() as subject, gen_random_uuid() as offering,
       gen_random_uuid() as hold_due, gen_random_uuid() as hold_later,
       gen_random_uuid() as due, gen_random_uuid() as later;

insert into public.orgs (id, name, slug) select org, 'Provisioning', 'provisioning-' || org from ids;
insert into public.families (id, org_id, display_name) select family, org, 'Family' from ids;
insert into public.accounts (id, org_id)
select staff, org from ids union all select tutor_account, org from ids union all select learner_account, org from ids;
insert into public.profiles (id, org_id, account_id, kind)
select tutor, org, tutor_account, 'educator'::public.profile_kind from ids
union all select learner, org, learner_account, 'child'::public.profile_kind from ids;
insert into public.educator_profiles (profile_id, org_id) select tutor, org from ids;
insert into public.org_subject_catalog (id, org_id, subject, subject_key) select subject, org, 'Algebra', 'algebra' from ids;
insert into public.tutoring_class_offerings (id, org_id, subject_id, effective_from, duration_minutes, base_minutes,
  default_payment_option, allowed_first_purchases, default_first_purchase, created_by_account_id, meeting_provider)
select offering, org, subject, '2026-12-01', 60, 60, 'pay_after', array['first_lesson'], 'first_lesson', staff, 'zoom' from ids;
insert into public.booking_holds (id, org_id, operation_key, kind, billing_family_id, learner_profile_id, tutor_profile_id,
  subject_id, offering_id, payment_option, weekday, tutor_local_time, tutor_timezone, currency, quote_version, quote,
  status, resolved_at, expires_at, created_by_kind, created_by_account_id)
select hold, org, 'op-' || hold, 'recurring', family, learner, tutor, subject, offering, 'pay_after', 'TU', '17:00', 'UTC', 'USD',
       repeat('a', 64), '{}'::jsonb, 'confirmed', now(), now() + interval '20 minutes', 'guardian', staff
  from ids, lateral (values (hold_due), (hold_later)) as h(hold);
insert into public.tutoring_enrollments (id, org_id, hold_id, kind, billing_family_id, learner_profile_id, tutor_profile_id,
  subject_id, offering_id, payment_option, billing_start_date, policy_snapshot, quote, paying_guardian_account_id,
  accepted_terms_version, confirmed_by_kind, confirmed_by_account_id, confirmation_method, provisioning_next_attempt_at)
select enrollment, org, hold, 'recurring', family, learner, tutor, subject, offering, 'pay_after', '2026-12-01', '{}', '{}',
       staff, 'terms-v', 'guardian', staff, 'self_service', next_at
  from ids, lateral (values (due, hold_due, now() - interval '1 minute'),
                            (later, hold_later, now() + interval '1 hour')) as e(enrollment, hold, next_at);

select is(
  (select array_agg(enrollment_id) from public.claim_classroom_provisioning(100, 'worker-a', 300)
    where org_id = (select org from ids)),
  (select array[due] from ids),
  'The worker claims only enrollments whose next attempt is due'
);
select is(
  (select count(*)::integer from public.claim_classroom_provisioning(100, 'worker-b', 300)
    where org_id = (select org from ids)),
  0,
  'A leased enrollment is not claimed by another worker'
);
select is(
  (select count(*)::integer from ids, public.claim_classroom_provisioning(1, 'confirmation', 300, org, due)),
  0,
  'Confirmation cannot take an enrollment another worker is provisioning'
);
select is(
  (select array_agg(enrollment_id) from ids, public.claim_classroom_provisioning(1, 'confirmation', 300, org, later)),
  (select array[later] from ids),
  'Confirmation and staff retry claim a named enrollment before its backoff ends'
);

update public.tutoring_enrollments set provisioning_lease_expires_at = now() - interval '1 second'
 where id = (select due from ids);
select is(
  (select array_agg(enrollment_id) from public.claim_classroom_provisioning(100, 'worker-b', 300)
    where org_id = (select org from ids)),
  (select array[due] from ids),
  'An expired lease is recovered by the next worker'
);

select throws_ok(
  $$select * from public.claim_classroom_provisioning(1, ' ', 300)$$,
  '22023', null, 'A claim names its worker'
);

-- Cron registration is part of the deployment contract.
select public.configure_edge_function_cron('https://provisioning-test.invalid');
select ok(exists (
  select 1 from cron.job where jobname = 'edge-function-classroom-provisioning-dispatch'
    and active and schedule = '* * * * *'
    and strpos(command, 'https://provisioning-test.invalid/functions/v1/classroom-provisioning-dispatch') > 0
), 'The classroom provisioning cron targets this project every minute');
select ok(exists (
  select 1 from cron.job where jobname = 'edge-function-scheduled-messages-dispatch'
    and strpos(command, 'https://provisioning-test.invalid/functions/v1/scheduled-messages-dispatch') > 0
), 'Existing worker crons are kept');

select * from finish();
rollback;

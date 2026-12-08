begin;
select plan(9);

select ok(not has_function_privilege('authenticated', 'public.claim_enrollment_member_sync(integer,text,integer)', 'EXECUTE'),
  'Member sync claims are service-role-only');

create temporary table ids as
select gen_random_uuid() as org, gen_random_uuid() as family, gen_random_uuid() as other_family,
       gen_random_uuid() as staff, gen_random_uuid() as tutor_account, gen_random_uuid() as tutor,
       gen_random_uuid() as learner_account, gen_random_uuid() as learner,
       gen_random_uuid() as guardian_account, gen_random_uuid() as subject, gen_random_uuid() as offering,
       gen_random_uuid() as hold, gen_random_uuid() as enrollment, gen_random_uuid() as space;

insert into public.orgs (id, name, slug) select org, 'Member sync', 'member-sync-' || org from ids;
insert into public.families (id, org_id, display_name)
select family, org, 'Family' from ids union all select other_family, org, 'Other' from ids;
insert into public.accounts (id, org_id)
select staff, org from ids union all select tutor_account, org from ids
union all select learner_account, org from ids union all select guardian_account, org from ids;
insert into public.profiles (id, org_id, account_id, kind)
select tutor, org, tutor_account, 'educator'::public.profile_kind from ids
union all select learner, org, learner_account, 'child'::public.profile_kind from ids;
insert into public.educator_profiles (profile_id, org_id) select tutor, org from ids;
insert into public.org_subject_catalog (id, org_id, subject, subject_key) select subject, org, 'Algebra', 'algebra' from ids;
insert into public.learning_spaces (id, org_id, kind, status, title)
select space, org, 'one_on_one', 'active', 'Algebra' from ids;
insert into public.tutoring_class_offerings (id, org_id, subject_id, effective_from, duration_minutes, base_minutes,
  default_payment_option, allowed_first_purchases, default_first_purchase, created_by_account_id, meeting_provider)
select offering, org, subject, '2026-12-01', 60, 60, 'pay_after', array['first_lesson'], 'first_lesson', staff, 'zoom' from ids;
insert into public.booking_holds (id, org_id, operation_key, kind, billing_family_id, learner_profile_id, tutor_profile_id,
  subject_id, offering_id, payment_option, weekday, tutor_local_time, tutor_timezone, currency, quote_version, quote,
  status, resolved_at, expires_at, created_by_kind, created_by_account_id)
select hold, org, 'op-' || hold, 'recurring', family, learner, tutor, subject, offering, 'pay_after', 'TU', '17:00', 'UTC', 'USD',
       repeat('a', 64), '{}'::jsonb, 'confirmed', now(), now() + interval '20 minutes', 'guardian', staff from ids;
insert into public.tutoring_enrollments (id, org_id, hold_id, kind, billing_family_id, learner_profile_id, tutor_profile_id,
  subject_id, offering_id, payment_option, billing_start_date, policy_snapshot, quote, paying_guardian_account_id,
  accepted_terms_version, confirmed_by_kind, confirmed_by_account_id, confirmation_method,
  provisioning_status, classroom_id, provisioned_at)
select enrollment, org, hold, 'recurring', family, learner, tutor, subject, offering, 'pay_after', '2026-12-01', '{}', '{}',
       staff, 'terms-v', 'guardian', staff, 'self_service', 'provisioned', space, now() from ids;

-- A guardian linked to the learner in another family does not touch this classroom.
insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
select org, other_family, guardian_account, learner_account, 'guardian' from ids;
select is((select members_sync_requested_at from public.tutoring_enrollments where id = (select enrollment from ids)),
  null, 'A link in another family requests no sync');

insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
select org, family, guardian_account, learner_account, 'guardian' from ids;
select isnt((select members_sync_requested_at from public.tutoring_enrollments where id = (select enrollment from ids)),
  null, 'Linking a guardian in the billing family requests a member sync');

select is(
  (select array_agg(enrollment_id) from public.claim_enrollment_member_sync(100, 'worker-a', 300)
    where org_id = (select org from ids)),
  (select array[enrollment] from ids),
  'The worker claims the enrollment whose members changed'
);
select is(
  (select count(*)::integer from public.claim_enrollment_member_sync(100, 'worker-b', 300)
    where org_id = (select org from ids)),
  0,
  'A leased sync is not claimed by another worker'
);

update public.tutoring_enrollments
   set members_sync_requested_at = null, members_sync_lease_owner = null, members_sync_lease_expires_at = null
 where id = (select enrollment from ids);
update public.family_links set deleted_at = now()
 where family_id = (select family from ids) and guardian_account_id = (select guardian_account from ids);
select isnt((select members_sync_requested_at from public.tutoring_enrollments where id = (select enrollment from ids)),
  null, 'Unlinking a guardian requests a member sync');

select throws_ok(
  $$select * from public.claim_enrollment_member_sync(1, '', 300)$$,
  '22023', null, 'A claim names its worker'
);

-- TASK-040: new-class notice is a tenant setting, seven days by default, with an offering override.
select col_default_is('public', 'org_billing_settings', 'new_class_notice_days', '7',
  'Organizations default to seven days of new-class notice');
select col_is_null('public', 'tutoring_class_offerings', 'new_class_notice_days',
  'An offering inherits the organization notice unless it overrides it');

select * from finish();
rollback;

begin;
select plan(19);

select ok(not has_table_privilege('authenticated', 'public.billing_ledger_postings', 'SELECT'), 'Frontend roles cannot read ledger postings');
select ok(not has_table_privilege('authenticated', 'public.booking_holds', 'INSERT'), 'Frontend roles cannot create booking holds');
select ok(not has_table_privilege('service_role', 'public.billing_ledger_lines', 'UPDATE'), 'Even the API role cannot update ledger lines');
select ok(not has_table_privilege('service_role', 'public.billing_audit_events', 'DELETE'), 'The API role cannot delete audit events');

create temporary table ids as
select gen_random_uuid() as org_a, gen_random_uuid() as org_b,
       gen_random_uuid() as family_a, gen_random_uuid() as family_b,
       gen_random_uuid() as billing_a, gen_random_uuid() as billing_b,
       gen_random_uuid() as staff_a, gen_random_uuid() as tutor_account, gen_random_uuid() as tutor,
       gen_random_uuid() as learner_account, gen_random_uuid() as learner, gen_random_uuid() as learner_two_account,
       gen_random_uuid() as learner_two, gen_random_uuid() as subject, gen_random_uuid() as offering,
       gen_random_uuid() as purchase;

insert into public.orgs (id, name, slug)
select org_a, 'Ledger A', 'ledger-a-' || org_a from ids
union all select org_b, 'Ledger B', 'ledger-b-' || org_b from ids;
insert into public.families (id, org_id, display_name)
select family_a, org_a, 'Family A' from ids union all select family_b, org_b, 'Family B' from ids;
insert into public.accounts (id, org_id)
select staff_a, org_a from ids union all select tutor_account, org_a from ids
union all select learner_account, org_a from ids union all select learner_two_account, org_a from ids;
insert into public.profiles (id, org_id, account_id, kind)
select tutor, org_a, tutor_account, 'educator'::public.profile_kind from ids
union all select learner, org_a, learner_account, 'child'::public.profile_kind from ids
union all select learner_two, org_a, learner_two_account, 'child'::public.profile_kind from ids;
insert into public.educator_profiles (profile_id, org_id) select tutor, org_a from ids;
insert into public.org_subject_catalog (id, org_id, subject, subject_key) select subject, org_a, 'Algebra', 'algebra' from ids;
insert into public.tutoring_class_offerings (id, org_id, subject_id, effective_from, duration_minutes, base_minutes,
  default_payment_option, allowed_first_purchases, default_first_purchase, created_by_account_id)
select offering, org_a, subject, '2026-12-01', 60, 60, 'lesson_credit', array['first_lesson'], 'first_lesson', staff_a from ids;
insert into public.family_billing_accounts (id, org_id, family_id, currency)
select billing_a, org_a, family_a, 'USD' from ids union all select billing_b, org_b, family_b, 'USD' from ids;

-- Tenant isolation: an account in another organization cannot be referenced.
select throws_ok(
  format($$insert into public.family_billing_accounts (org_id, family_id, currency) values (%L, %L, 'USD')$$, org_a, family_b),
  '23503', null, 'A billing account cannot point at another tenant''s family'
) from ids;

-- A balanced purchase posts.
select lives_ok(
  format($$
    insert into public.billing_ledger_postings (id, org_id, billing_account_id, operation_key, entry_type, actor_kind)
      values (%L, %L, %L, 'purchase-1', 'purchase', 'stripe');
    insert into public.billing_ledger_lines (org_id, posting_id, billing_account_id, currency, bucket, amount)
      values (%L, %L, %L, 'USD', 'funding', -4500), (%L, %L, %L, 'USD', 'paid_available', 4500);
    set constraints all immediate;
    set constraints all deferred;
  $$, purchase, org_a, billing_a, org_a, purchase, billing_a, org_a, purchase, billing_a),
  'A balanced credit purchase posts'
) from ids;

select throws_ok(
  format($$
    insert into public.billing_ledger_postings (id, org_id, billing_account_id, operation_key, entry_type, actor_kind)
      values (gen_random_uuid(), %L, %L, 'purchase-1', 'purchase', 'stripe')
  $$, org_a, billing_a),
  '23505', null, 'An operation key applies at most once per tenant'
) from ids;

select throws_ok(
  format($$
    with posting as (
      insert into public.billing_ledger_postings (org_id, billing_account_id, operation_key, entry_type, actor_kind)
      values (%L, %L, 'unbalanced', 'purchase', 'stripe') returning id
    )
    insert into public.billing_ledger_lines (org_id, posting_id, billing_account_id, currency, bucket, amount)
    select %L, id, %L, 'USD', 'paid_available', 100 from posting;
    set constraints all immediate;
  $$, org_a, billing_a, org_a, billing_a),
  '23514', null, 'An unbalanced posting is rejected at commit'
) from ids;

select throws_ok(
  format($$
    with posting as (
      insert into public.billing_ledger_postings (org_id, billing_account_id, operation_key, entry_type, actor_kind)
      values (%L, %L, 'empty', 'purchase', 'stripe') returning id
    ) select 1 from posting;
    set constraints all immediate;
  $$, org_a, billing_a),
  '23514', null, 'A posting without lines is rejected'
) from ids;

select throws_ok(
  format($$
    with posting as (
      insert into public.billing_ledger_postings (org_id, billing_account_id, operation_key, entry_type, actor_kind)
      values (%L, %L, 'overdraw', 'refund', 'stripe') returning id
    )
    insert into public.billing_ledger_lines (org_id, posting_id, billing_account_id, currency, bucket, amount)
    select %L, id, %L, 'USD', b.bucket, b.amount from posting,
      (values ('paid_available', -5000::bigint), ('funding', 5000::bigint)) as b(bucket, amount);
    set constraints all immediate;
  $$, org_a, billing_a, org_a, billing_a),
  '23514', null, 'Available credit never goes negative'
) from ids;

select throws_ok(
  format($$
    with posting as (
      insert into public.billing_ledger_postings (org_id, billing_account_id, operation_key, entry_type, actor_kind)
      values (%L, %L, 'wrong-currency', 'purchase', 'stripe') returning id
    )
    insert into public.billing_ledger_lines (org_id, posting_id, billing_account_id, currency, bucket, amount)
    select %L, id, %L, 'EUR', b.bucket, b.amount from posting,
      (values ('paid_available', 100::bigint), ('funding', -100::bigint)) as b(bucket, amount);
  $$, org_a, billing_a, org_a, billing_a),
  '23503', null, 'A line must use its account''s currency'
) from ids;

select throws_ok(
  format($$
    with posting as (
      insert into public.billing_ledger_postings (org_id, billing_account_id, operation_key, entry_type, actor_kind)
      values (%L, %L, 'cross-account', 'purchase', 'stripe') returning id
    )
    insert into public.billing_ledger_lines (org_id, posting_id, billing_account_id, currency, bucket, amount)
    select %L, id, %L, 'USD', 'funding', -100 from posting;
  $$, org_a, billing_a, org_b, billing_b),
  '23503', null, 'A posting''s lines cannot land in another tenant''s account'
) from ids;

select throws_ok(
  format($$update public.billing_ledger_lines set amount = 1 where posting_id = %L$$, purchase),
  '42501', null, 'Posted ledger lines cannot be edited'
) from ids;
select throws_ok(
  format($$delete from public.billing_ledger_postings where id = %L$$, purchase),
  '42501', null, 'Posted ledger entries cannot be deleted'
) from ids;
select throws_ok('truncate public.billing_audit_events', '42501', null, 'The billing audit log cannot be truncated');

select throws_ok(
  format($$
    with refund as (
      insert into public.billing_ledger_postings (org_id, billing_account_id, operation_key, entry_type, actor_kind)
      values (%L, %L, 'over-allocated', 'refund', 'stripe') returning id
    ), lines as (
      insert into public.billing_ledger_lines (org_id, posting_id, billing_account_id, currency, bucket, amount)
      select %L, id, %L, 'USD', b.bucket, b.amount from refund,
        (values ('paid_available', -4500::bigint), ('funding', 4500::bigint)) as b(bucket, amount)
    )
    insert into public.billing_credit_allocations (org_id, billing_account_id, source_posting_id, target_posting_id, amount)
    select %L, %L, %L, id, 4600 from refund;
    set constraints all immediate;
  $$, org_a, billing_a, org_a, billing_a, org_a, billing_a, purchase),
  '23514', null, 'A refund cannot draw more than the purchase funded'
) from ids;

-- Holds: the database excludes overlapping claims for the same tutor.
insert into public.booking_holds (id, org_id, operation_key, kind, billing_family_id, learner_profile_id, tutor_profile_id,
  subject_id, offering_id, payment_option, first_purchase, weekday, tutor_local_time, tutor_timezone, currency,
  quote_version, quote, expires_at, created_by_kind, created_by_account_id)
select gen_random_uuid(), org_a, 'hold-' || n, 'recurring', family_a, case n when 1 then learner else learner_two end, tutor,
  subject, offering, 'lesson_credit', 'first_lesson', 'TU', '17:00', 'UTC', 'USD', repeat('a', 64), '{}',
  now() + interval '20 minutes', 'staff', staff_a
from ids, generate_series(1, 2) n;

insert into public.booking_occurrence_claims (org_id, hold_id, tutor_profile_id, learner_profile_id, slot)
select h.org_id, h.id, h.tutor_profile_id, h.learner_profile_id, tstzrange('2026-12-15 17:00Z', '2026-12-15 18:00Z')
from public.booking_holds h join ids on h.org_id = ids.org_a where h.operation_key = 'hold-1';

select throws_ok(
  $$insert into public.booking_occurrence_claims (org_id, hold_id, tutor_profile_id, learner_profile_id, slot)
    select h.org_id, h.id, h.tutor_profile_id, h.learner_profile_id, tstzrange('2026-12-15 17:30Z', '2026-12-15 18:30Z')
    from public.booking_holds h where h.operation_key = 'hold-2'$$,
  '23P01', null, 'Two families cannot hold overlapping time with the same tutor'
);

update public.booking_holds set status = 'released', resolved_at = now() where operation_key = 'hold-1';
select lives_ok(
  $$insert into public.booking_occurrence_claims (org_id, hold_id, tutor_profile_id, learner_profile_id, slot)
    select h.org_id, h.id, h.tutor_profile_id, h.learner_profile_id, tstzrange('2026-12-15 17:30Z', '2026-12-15 18:30Z')
    from public.booking_holds h where h.operation_key = 'hold-2'$$,
  'Releasing a hold frees its capacity'
);
select throws_ok(
  $$update public.booking_holds set status = 'held', resolved_at = null where operation_key = 'hold-1'$$,
  '23514', null, 'A released hold cannot be reopened'
);

select * from finish();
rollback;

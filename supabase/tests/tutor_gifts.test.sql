begin;
create extension if not exists pgtap with schema extensions;
select plan(10);
-- ADR-033: gifts from families to tutors. Synthetic people only.

create temporary table ids as
select gen_random_uuid() as org, gen_random_uuid() as family, gen_random_uuid() as guardian_account,
       gen_random_uuid() as guardian, gen_random_uuid() as tutor_account, gen_random_uuid() as tutor,
       gen_random_uuid() as gift;

insert into public.orgs (id, name, slug) select org, 'Gifts', 'gifts-' || org from ids;
insert into public.families (id, org_id, display_name) select family, org, 'Family' from ids;
insert into public.accounts (id, org_id)
select guardian_account, org from ids union all select tutor_account, org from ids;
insert into public.profiles (id, org_id, account_id, kind)
select guardian, org, guardian_account, 'guardian'::public.profile_kind from ids
union all select tutor, org, tutor_account, 'educator'::public.profile_kind from ids;
insert into public.educator_profiles (profile_id, org_id) select tutor, org from ids;

insert into public.tutor_gifts (id, org_id, family_id, giver_account_id, giver_profile_id,
  tutor_profile_id, currency, gift_minor, fee_minor, card_design, message, stripe_account_id,
  operation_key)
select gift, org, family, guardian_account, guardian, tutor, 'USD', 2500, 103, 'festive',
       'Merry Christmas!', 'acct_1', 'op-' || gift from ids;

select ok(not has_table_privilege('authenticated', 'public.tutor_gifts', 'SELECT'),
  'Signed-in users cannot read gifts directly; the API does');
select ok(not has_table_privilege('anon', 'public.org_gift_settings', 'SELECT'),
  'Gift settings are API-only');
select ok(not has_table_privilege('authenticated', 'public.gift_moments', 'INSERT'),
  'Gift moments are API-only');

select throws_ok(
  $$update public.tutor_gifts set gift_minor = 1 where id = (select gift from ids)$$,
  '42501', null, 'A gift''s amount cannot change');
select throws_ok(
  $$update public.tutor_gifts set thank_you_note = 'Thanks', thanked_at = now() where id = (select gift from ids)$$,
  '23514', null, 'An unpaid gift cannot be thanked');

update public.tutor_gifts set status = 'paid', paid_at = now() where id = (select gift from ids);
select throws_ok(
  $$update public.tutor_gifts set status = 'open', paid_at = null where id = (select gift from ids)$$,
  '42501', null, 'A paid gift stays paid');

update public.tutor_gifts set thank_you_note = 'Thank you!', thanked_at = now() where id = (select gift from ids);
select throws_ok(
  $$update public.tutor_gifts set thank_you_note = 'Edited' where id = (select gift from ids)$$,
  '42501', null, 'A thank-you note is sent once');

select throws_ok(
  $$insert into public.tutor_gifts (org_id, family_id, giver_account_id, giver_profile_id, tutor_profile_id,
      currency, gift_minor, fee_minor, card_design, stripe_account_id, operation_key)
    select org, family, guardian_account, guardian, tutor, 'USD', 2500, 0, 'balloons', 'acct_1', 'op-2' from ids$$,
  '23514', null, 'Only the offered card designs are accepted');
select throws_ok(
  $$insert into public.gift_moments (org_id, title, starts_on, ends_on, created_by_account_id)
    select org, 'Too long', '2027-01-01', '2027-06-01', guardian_account from ids$$,
  '23514', null, 'A moment lasts two months at most');
select throws_ok(
  $$insert into public.org_gift_settings (org_id, min_amount_minor, max_amount_minor)
    select org, 1000, 500 from ids$$,
  '23514', null, 'The largest gift is at least the smallest');

select * from finish();
rollback;

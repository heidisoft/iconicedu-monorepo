-- Family auto-reload: settings stay on their own billing account, need consent to be
-- on, and the weekly maximum always covers one reload. Org credit bounds stay sane.
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

insert into public.orgs(id, name, slug) values
  ('e1000000-0000-4000-8000-000000000001', 'Reload test', 'reload-test'),
  ('e1000000-0000-4000-8000-000000000002', 'Other org', 'reload-test-other');
insert into public.families(id, org_id, display_name) values
  ('e2000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'Family A');
insert into public.family_billing_accounts(id, org_id, family_id, currency) values
  ('e3000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000001', 'USD');

select lives_ok(
  $$insert into public.family_auto_reload_settings
      (billing_account_id, org_id, currency, enabled, threshold_minor, reload_minor, weekly_cap_minor,
       consented_by_account_id, consented_at, consent_text)
    values ('e3000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'USD',
            true, 5000, 20000, 40000, gen_random_uuid(), now(), 'I agree')$$,
  'auto-reload with consent and a weekly maximum covering one reload is accepted'
);
select throws_ok(
  $$update public.family_auto_reload_settings
       set consented_at = null, consented_by_account_id = null, consent_text = null
     where billing_account_id = 'e3000000-0000-4000-8000-000000000001'$$,
  '23514',
  null,
  'auto-reload cannot be on without consent'
);
select throws_ok(
  $$update public.family_auto_reload_settings set weekly_cap_minor = 10000
     where billing_account_id = 'e3000000-0000-4000-8000-000000000001'$$,
  '23514',
  null,
  'the weekly maximum must cover one reload'
);
select lives_ok(
  $$update public.family_auto_reload_settings
       set enabled = false, consented_at = null, consented_by_account_id = null, consent_text = null
     where billing_account_id = 'e3000000-0000-4000-8000-000000000001'$$,
  'turning it off clears the consent'
);
select throws_ok(
  $$insert into public.family_auto_reload_settings
      (billing_account_id, org_id, currency, threshold_minor, reload_minor, weekly_cap_minor)
    values ('e3000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000002', 'USD',
            0, 1000, 1000)$$,
  null,
  'settings cannot point at another organization''s billing account'
);
select throws_ok(
  $$insert into public.org_billing_settings
      (org_id, effective_from, currency, billing_timezone, created_by_account_id,
       credit_top_up_min_minor, credit_top_up_max_minor)
    values ('e1000000-0000-4000-8000-000000000001', '2027-01-01', 'USD', 'UTC', gen_random_uuid(), 5000, 1000)$$,
  '23514',
  null,
  'the largest top-up cannot be below the smallest'
);
select throws_ok(
  $$insert into public.org_billing_settings
      (org_id, effective_from, currency, billing_timezone, created_by_account_id, auto_reload_max_per_day)
    values ('e1000000-0000-4000-8000-000000000001', '2027-01-01', 'USD', 'UTC', gen_random_uuid(), 9)$$,
  '23514',
  null,
  'reloads a day stay between 1 and 5'
);

set local role authenticated;
select throws_ok(
  $$select * from public.family_auto_reload_settings$$,
  '42501',
  null,
  'auto-reload settings are not readable with a user session'
);
reset role;

select * from finish();
rollback;

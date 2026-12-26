begin;
select plan(17);

select ok(not has_table_privilege('authenticated', 'public.org_payment_providers', 'SELECT'),
  'Clients cannot read payment provider connections');
select ok(not has_table_privilege('anon', 'public.payment_provider_events', 'SELECT'),
  'Clients cannot read provider webhook events');

create temporary table ids as
select gen_random_uuid() as org, gen_random_uuid() as other_org;
insert into public.orgs (id, name, slug)
select org, 'Payments', 'payments-' || org from ids
union all select other_org, 'Other', 'payments-' || other_org from ids;

select lives_ok($$
  insert into public.org_payment_providers
    (org_id, provider, status, external_account_id, connection_method,
     api_key_secret_id, webhook_secret_id, api_key_hint, livemode)
  select org, 'stripe', 'pending', 'acct_pgtap', 'api_key',
         gen_random_uuid(), gen_random_uuid(), 'rk_test_…abcd', false from ids
$$, 'An organization connects its Stripe account with its own key');

select throws_ok($$
  insert into public.org_payment_providers
    (org_id, provider, status, external_account_id, connection_method,
     api_key_secret_id, webhook_secret_id, api_key_hint, livemode)
  select other_org, 'stripe', 'pending', 'acct_pgtap', 'api_key',
         gen_random_uuid(), gen_random_uuid(), 'rk_test_…abcd', false from ids
$$, '23505', null, 'One Stripe account serves one organization');

select throws_ok($$
  update public.org_payment_providers set status = 'active' where external_account_id = 'acct_pgtap'
$$, '23514', null, 'Stripe is active only once Stripe enables charges');

select lives_ok($$
  update public.org_payment_providers set status = 'active', charges_enabled = true
   where external_account_id = 'acct_pgtap'
$$, 'Stripe becomes active with charges enabled');

select throws_ok($$
  insert into public.org_payment_providers (org_id, provider, status) select org, 'manual', 'active' from ids
$$, '23514', null, 'Manual payments need instructions for families');

select throws_ok($$
  insert into public.org_payment_providers (org_id, provider, status, external_account_id)
  select other_org, 'manual', 'disabled', 'acct_other' from ids
$$, '23514', null, 'Manual payments have no provider account');

-- ADR-030: no platform fee, and an own key's publishable key.
select throws_ok($$
  update public.org_payment_providers set application_fee_basis_points = 250
   where external_account_id = 'acct_pgtap'
$$, '23514', null, 'The platform takes no fee on payments');

-- ADR-030: Stripe Connect is retired; academies connect with their own key only.
select throws_ok($$
  insert into public.org_payment_providers (org_id, provider, status, external_account_id, connection_method)
  select other_org, 'stripe', 'pending', 'acct_pgtap_connect', 'created' from ids
$$, '23514', null, 'A new Stripe Connect connection is refused');

select lives_ok($$
  insert into public.org_payment_providers (org_id, provider, status, external_account_id, connection_method)
  select other_org, 'stripe', 'disconnected', 'acct_pgtap_connect', 'oauth' from ids
$$, 'A retired Connect connection stays, disconnected, for past payments');

select throws_ok($$
  update public.org_payment_providers set stripe_publishable_key = 'pk_test_0123456789abcdefABCD'
   where external_account_id = 'acct_pgtap_connect'
$$, '23514', null, 'A retired Connect connection holds no publishable key');

select throws_ok($$
  update public.org_payment_providers
     set oauth_state_hash = 'abc', oauth_state_expires_at = now()
   where external_account_id = 'acct_pgtap'
$$, '23514', null, 'No Stripe OAuth link can be started');

delete from public.org_payment_providers where external_account_id = 'acct_pgtap_connect';

select lives_ok($$
  insert into public.org_payment_providers
    (org_id, provider, status, external_account_id, connection_method, livemode,
     stripe_publishable_key)
  select other_org, 'stripe', 'disconnected', 'acct_pgtap_own', 'api_key', false,
         'pk_test_0123456789abcdefABCD' from ids
$$, 'An own-key academy stores its publishable key');

select throws_ok($$
  update public.org_payment_providers set stripe_publishable_key = 'pk_live_0123456789abcdefABCD'
   where external_account_id = 'acct_pgtap_own'
$$, '23514', null, 'A live publishable key cannot pair with a test secret key');

select throws_ok($$
  update public.org_payment_providers set stripe_publishable_key = 'sk_test_0123456789abcdefABCD'
   where external_account_id = 'acct_pgtap_own'
$$, '23514', null, 'A secret key is never stored as the publishable key');

select throws_ok($$
  update public.org_payment_providers set payment_method_domain = 'https://app.example.com/'
   where external_account_id = 'acct_pgtap_own'
$$, '23514', null, 'The payment domain is a host name, not a URL');

select * from finish();
rollback;

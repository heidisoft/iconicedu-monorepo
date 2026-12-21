begin;
select plan(9);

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
  insert into public.org_payment_providers (org_id, provider, status, external_account_id, connection_method)
  select org, 'stripe', 'pending', 'acct_pgtap', 'created' from ids
$$, 'An organization connects a Stripe account');

select throws_ok($$
  insert into public.org_payment_providers (org_id, provider, status, external_account_id, connection_method)
  select other_org, 'stripe', 'pending', 'acct_pgtap', 'oauth' from ids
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

-- ADR-030: no platform fee.
select throws_ok($$
  update public.org_payment_providers set application_fee_basis_points = 250
   where external_account_id = 'acct_pgtap'
$$, '23514', null, 'The platform takes no fee on payments');

select * from finish();
rollback;

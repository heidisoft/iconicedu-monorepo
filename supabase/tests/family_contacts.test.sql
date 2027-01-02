begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

select ok((select relrowsecurity from pg_class where oid = 'public.family_contact_rules'::regclass),
  'row-level security is on');
select ok(not has_table_privilege('authenticated', 'public.family_contact_rules', 'select'),
  'a parent cannot read that a contact is hidden');
select ok(not has_table_privilege('service_role', 'public.family_contact_rules', 'insert, update, delete'),
  'the API changes it only through the function');
select ok(not has_function_privilege('authenticated', f, 'execute'), f || ' is not for clients')
  from unnest(array[
    'public.family_contacts(uuid,uuid)',
    'public.parents_with_contact(uuid,uuid,uuid[],uuid[])',
    'public.family_contact_rule(uuid,uuid,uuid[])',
    'public.set_family_contact_rule(uuid,uuid,uuid,text,uuid)']) f;

-- Synthetic organization only.
insert into public.orgs (id, name, slug)
values (md5('family-contact-org')::uuid, 'Contacts', 'family-contact-test');
create function pg_temp.org_rule(value jsonb) returns text language plpgsql as $$
begin
  insert into public.org_member_policies (org_id, policies)
  values (md5('family-contact-org')::uuid, jsonb_build_object('messaging', value))
  on conflict (org_id) do update set policies = excluded.policies;
  return public.family_contact_rule(md5('family-contact-org')::uuid, null, '{}');
end $$;
select is(public.family_contact_rule(md5('family-contact-org')::uuid, null, '{}'), 'support',
  'with nothing chosen, contacts are shown with questions through support');
select is(pg_temp.org_rule('{"familyContact": "direct"}'), 'direct', 'the organization can choose');
select is(pg_temp.org_rule('{"familyContact": "hidden"}'), 'hidden', 'choosing Nothing hides them');
select is(pg_temp.org_rule('{"familyContact": "anything"}'), 'support',
  'an unknown value is the default, as the API reads it');
select throws_ok($$ insert into public.family_contact_rules (org_id, rule)
  values (md5('family-contact-org')::uuid, 'direct') $$, '23514', null, 'a rule belongs to one target');
select * from finish();
rollback;

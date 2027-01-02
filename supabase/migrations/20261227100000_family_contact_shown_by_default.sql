-- Families see their contact by default (ADR-029 amendment): an organization that hasn't
-- chosen shows each family's lead, with questions going through support. Choosing
-- "Nothing" (hidden) still hides it; the stored choice always wins.
--
-- Saving the messaging rules stores every value, so an organization that saved "Nothing"
-- keeps it. Only organizations with no stored choice change.

create or replace function public.org_family_contact_rule(_org_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select o.policies #>> '{messaging,familyContact}'
      from public.org_member_policies o
     where o.org_id = _org_id
       and o.policies #>> '{messaging,familyContact}' in ('hidden', 'support', 'direct')
  ), 'support');
$$;

comment on function public.org_family_contact_rule(uuid) is
  'What families see of their contact when nothing more specific is set: the organization''s stored choice, or support.';

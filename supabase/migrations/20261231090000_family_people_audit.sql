-- ADR-042 §8: staff edit a family's people on its page.
--
-- apps/api writes these when staff change a person's details, add or remove a person, or
-- change how a guardian and a child are related. The people they are about may see them.

insert into public.audit_actions (action, category, visible_to_subjects, record_history) values
  ('family.person_updated', 'profile', true, true),
  ('family.person_added', 'profile', true, true),
  ('family.person_removed', 'profile', true, true),
  ('family.relation_changed', 'profile', true, true);

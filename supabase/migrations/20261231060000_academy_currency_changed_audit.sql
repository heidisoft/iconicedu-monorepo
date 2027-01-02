-- ADR-040 §9: staff change the academy currency under Settings → General until the
-- first booking or payment. Each change is a billing record: it needs a reason and is
-- kept with the other billing records for 7 years.
insert into public.audit_actions (action, category, reason_required, visible_to_subjects, record_history, retention)
values ('billing.academy_currency_changed', 'billing', true, false, true, 'financial');

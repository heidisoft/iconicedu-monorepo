-- ADR-040 §6: we charge nothing on top of the price.
--
-- Families pay exactly what is due: no card processing fee on card payments and no
-- processing fee on gifts. The payment provider's own fee comes out of the academy's
-- payout, as it already does on lesson payments, and reports show what it took from
-- the balance transactions payout reconciliation imports. Nothing here has shipped,
-- so no history is lost.

-- Card fees (ADR-035 phase 2).
drop table public.family_card_fee_settings;

alter table public.family_payments
  drop constraint family_payments_card_fee_tax_needs_fee,
  drop column card_fee_minor,
  drop column card_fee_tax_minor;

alter table public.booking_checkout_attempts
  drop constraint booking_checkout_attempts_card_fee_tax_needs_fee,
  drop column card_fee_minor,
  drop column card_fee_tax_minor;

alter table public.credit_refund_requests drop column include_card_fee;
alter table public.credit_refund_portions drop column card_fee_refund_minor;

-- The audit action goes only if nothing recorded it; a local database that used it
-- keeps the row its history points at.
delete from public.audit_actions action
 where action.action = 'billing.card_fee_published'
   and not exists (
     select 1 from public.audit_events event where event.action = action.action
   );

-- Gift processing fee (ADR-033). The guard stops naming fee_minor before it goes.
create or replace function public.guard_tutor_gift_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.org_id <> old.org_id or new.family_id <> old.family_id
     or new.giver_account_id <> old.giver_account_id or new.giver_profile_id <> old.giver_profile_id
     or new.tutor_profile_id <> old.tutor_profile_id
     or new.learner_profile_id is distinct from old.learner_profile_id
     or new.currency <> old.currency or new.gift_minor <> old.gift_minor
     or new.card_design <> old.card_design or new.message is distinct from old.message
     or new.stripe_account_id <> old.stripe_account_id or new.operation_key <> old.operation_key then
    raise exception 'A gift''s amount, people and card cannot change' using errcode = '42501';
  end if;
  if old.status = 'paid' and new.status <> 'paid' then
    raise exception 'A paid gift stays paid' using errcode = '42501';
  end if;
  if old.thanked_at is not null and new.thank_you_note is distinct from old.thank_you_note then
    raise exception 'A thank-you note is sent once' using errcode = '42501';
  end if;
  if old.passed_on_at is not null and new.passed_on_at is distinct from old.passed_on_at then
    raise exception 'A gift is passed on once' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.guard_tutor_gift_update() from public, anon, authenticated;

alter table public.tutor_gifts drop column fee_minor;
alter table public.org_gift_settings
  drop column fee_basis_points,
  drop column fee_fixed_minor;

comment on table public.tutor_gifts is
  'ADR-033: a family''s gift to a tutor, paid on the academy''s Stripe with nothing added (ADR-040), and passed on with the tutor''s pay.';

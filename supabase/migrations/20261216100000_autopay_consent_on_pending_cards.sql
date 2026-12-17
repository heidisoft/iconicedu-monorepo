-- Booking can turn on autopay while the card is still being saved at Stripe, so
-- consent is recorded on the pending row and takes effect when the card becomes
-- active. Autopay, reminders and card notices only read active cards, so a card
-- that is never finished is never charged. A removed card still keeps no consent.

do $$
declare
  v_constraint text;
begin
  -- The original check was created without a name; match it by what it says.
  for v_constraint in
    select conname from pg_constraint
     where conrelid = 'public.family_payment_methods'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) like '%autopay_consented_at IS NULL%'
       and pg_get_constraintdef(oid) like '%status%'
  loop
    execute format('alter table public.family_payment_methods drop constraint %I', v_constraint);
  end loop;
end;
$$;

alter table public.family_payment_methods
  add constraint family_payment_methods_consent_status_check
  check (autopay_consented_at is null or status in ('pending', 'active'));

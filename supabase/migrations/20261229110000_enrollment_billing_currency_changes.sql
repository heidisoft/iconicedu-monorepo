-- ADR-035 phase 3a-2: staff moving a family to another billing currency moves
-- its booked classes too. The move is a dated enrollment change
-- (kind 'billing_currency'), like a billing-family change: lessons before the
-- date keep their currency and charges, lessons from it are priced again in
-- the new currency and charged to that currency's account.

-- 1. The change kind and its currency.
alter table public.tutoring_enrollment_changes
  add column currency text check (currency ~ '^[A-Z]{3}$');

alter table public.tutoring_enrollment_changes
  drop constraint tutoring_enrollment_changes_kind_check;

alter table public.tutoring_enrollment_changes
  add constraint tutoring_enrollment_changes_kind_check check (kind in (
    'tutor', 'time', 'subject', 'pause', 'resume', 'withdrawal', 'billing_family',
    'billing_currency'
  ));

alter table public.tutoring_enrollment_changes
  add constraint tutoring_enrollment_changes_currency_kind_check
  check ((kind = 'billing_currency') = (currency is not null));

-- 2. The currency a class bills in now. Readers that look forward (bills,
-- statements, top-ups, auto-reload, past-due, join coverage) read it instead
-- of the hold's currency; lesson charges read each lesson's own date.
alter table public.tutoring_enrollments
  add column billing_currency text check (billing_currency ~ '^[A-Z]{3}$');

update public.tutoring_enrollments enrollment
   set billing_currency = hold.currency
  from public.booking_holds hold
 where hold.org_id = enrollment.org_id and hold.id = enrollment.hold_id;

alter table public.tutoring_enrollments
  alter column billing_currency set not null;

-- Every path that confirms a hold inserts the enrollment: it starts in the
-- hold's currency.
create function public.copy_hold_billing_currency()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.billing_currency is null then
    select hold.currency into new.billing_currency
      from public.booking_holds hold
     where hold.org_id = new.org_id and hold.id = new.hold_id;
  end if;
  return new;
end;
$$;

create trigger tutoring_enrollments_copy_billing_currency
  before insert on public.tutoring_enrollments
  for each row execute function public.copy_hold_billing_currency();

-- It changes only to the currency of the class's latest currency change.
create function public.guard_enrollment_billing_currency()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  latest text;
begin
  if new.billing_currency is not distinct from old.billing_currency then
    return new;
  end if;
  select change.currency into latest
    from public.tutoring_enrollment_changes change
   where change.org_id = new.org_id and change.enrollment_id = new.id
     and change.kind = 'billing_currency'
   order by change.created_at desc, change.id desc
   limit 1;
  if latest is distinct from new.billing_currency then
    raise exception 'A class changes billing currency only through a billing currency change'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger tutoring_enrollments_guard_billing_currency
  before update of billing_currency on public.tutoring_enrollments
  for each row execute function public.guard_enrollment_billing_currency();

revoke all on function public.copy_hold_billing_currency() from public, anon, authenticated;
revoke all on function public.guard_enrollment_billing_currency() from public, anon, authenticated;

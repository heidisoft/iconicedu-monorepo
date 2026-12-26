# New Class Offers

**Last Updated:** 2026-12-24

A tutor offers a weekly class to a family they already teach, usually for a brother or sister. The
tutor never creates the child: the family chooses which child the class is for, adding them in place
if they aren't on the app yet, and then finishes the ordinary Book a class checkout. From that point
it is a normal guardian booking
([ADR-032](../decisions/032-tutor-self-service-switched-on-by-scope.md) §7, Phase 5 of the
[plan](../../plan/feature-tutor-self-service-1.md)).

Migration: `20261227140000_tutor_class_offers.sql`. API:
`apps/api/src/modules/booking/class-offers.*`, plus `BookingHoldsService.createFromClassOffer`.
Contract: `packages/shared-types/src/payloads/class-offers.ts`.

## Turning It On

**Offer new classes** is a tutor option, off by standard, set for every tutor, a subject, one tutor,
or one tutor in one subject ([Tutor Options](tutor-options.md)).

Admin → Settings → **Tutor options** also has **New classes tutors offer**, the academy's settings:

| Setting                        | Standard | Effect                                              |
| ------------------------------ | -------- | --------------------------------------------------- |
| Staff approve each offer first | Off      | Billing staff see the offer before the family does. |

Settings are stored on the option's rules (`tutor_option_rules.settings`); the most specific rule that
sets one wins. An option turned off later refuses new offers but leaves waiting ones to be answered or
expire.

## What The Tutor Does

**Teaching → New class** (web and mobile):

1. Choose a family. Only families the tutor teaches now (an active enrollment with them) are listed,
   shown by the learners they teach ("Ana's family"). A tutor with none is pointed to their
   [invitation link](tutor-invitation-links.md). One open offer per tutor and family.
2. Choose a subject the option allows and the grade the family told them (DEC-07).
3. Choose a weekly time, week by week. Times come from the same weekly slot search families use:
   the tutor's weekly availability for that grade, the academy's booking notice and horizon, without
   clashes, and only where the full weekly commitment fits. When there are none, the screen says why
   (subject not open for booking, or no weekly hours for that grade).
4. Add an optional first name ("for Maya") and note, then **Offer this class**. The tutor sees it
   under **Your offers** and can **Withdraw** it while it waits.

The tutor never sees the family's other children, their grades or what the family pays.

## Holding The Time

The offer writes `booking_occurrence_claims` rows for each weekly occurrence of the commitment, with
`class_offer_id` set and **no learner** (DEC-06). The tutor's no-overlap constraint and every occupancy
reader respect them, so nobody else books that time; the learner constraint ignores a null learner.

An offer expires after the academy's staff hold time (`staffHoldHours`, standard 48), counted from
when it is made. The `expire-class-offers` cron job runs every minute, frees the time, and tells the
tutor. Claims are freed by triggers whenever an offer ends.

## What The Family Sees

Billing (web and mobile) shows **New classes offered** to the family's guardians: tutor, subject,
weekly day and time, how long it is held, and the tutor's note and name hint.

- **Choose a child.** Children who already have a class with this tutor in that subject, or whose
  grade isn't set, are listed but can't be chosen, with the reason.
- **Add a child** opens the existing add-child form in place (a sheet on mobile, user settings on
  web). Once the child is saved, the offer goes straight on to booking for them.
- **Book for <name>** turns the offer into a booking hold and opens Book a class on it, with the usual
  quote, payment choice, first purchase or pay-after terms, and checkout.
- **Not now** declines.

A family who leaves checkout sees **Finish booking**, which reopens the same hold.

## Turning The Offer Into A Booking

`POST …/class-offers/:offerId/choose` runs in one transaction:

1. Locks the offer. It must be waiting for this family and not expired (otherwise 409
   `class_offer_closed`). A second tap on an offer already chosen returns the same hold.
2. Checks the child: no class with this tutor in the subject, a grade set, and a grade the tutor
   teaches (409 `grade_not_taught` otherwise; the offer stays open). This is DEC-07's recheck.
3. Releases the offer's claims, then makes an ordinary guardian hold for the child from the first
   occurrence still outside the booking notice, with the usual occupancy, learner and notice checks.
   The quote-freshness check is skipped, since the offer, not a quote, chose the time. If any check
   fails, the transaction rolls back and the offer keeps its claims.
4. Marks the offer `chosen` with the child and hold. The hold records `class_offer_id`, and it lasts
   until the later of the usual hold time and the offer's own expiry.

After that the hold follows the normal checkout. A trigger on `booking_holds` moves the offer on:

| Hold becomes | Offer becomes | Tutor is told          |
| ------------ | ------------- | ---------------------- |
| `confirmed`  | `booked`      | The class is booked    |
| `released`   | `declined`    | The family didn't book |
| `expired`    | `expired`     | The offer expired      |

The enrollment copies `class_offer_id` from its hold, so reports can count classes tutors brought in.
Billing goes to the family the offer was made to, with its credit account; a new-sibling welcome
offer (ADR-024) applies by itself.

## Staff

**Admin → Billing → Tutor offers** (`billing.view`) lists new class offers above extra lesson
proposals, with family, tutor, time and outcome. With staff approval on, staff with `billing.operate`
**Approve** (the family is then asked) or **Decline** with a reason the tutor sees.

To book for a child the tutor doesn't teach, staff still hold a time for the family and send a
payment link (billing plan TASK-033).

## Notices

| Verb                                  | To                           | When                                          |
| ------------------------------------- | ---------------------------- | --------------------------------------------- |
| `billing.class_offer.received`        | Family's billing guardians   | The family is asked                           |
| `billing.class_offer.approval_needed` | Staff with `billing.operate` | Staff approval is on                          |
| `billing.class_offer.booked`          | Tutor                        | The family paid or confirmed the booking      |
| `billing.class_offer.declined`        | Tutor                        | Family or staff declined, or checkout dropped |
| `billing.class_offer.expired`         | Tutor                        | The offer or its hold expired                 |
| `billing.class_offer.withdrawn`       | Family's billing guardians   | The tutor withdrew one the family had seen    |

There is no reminder before expiry.

## Audit

Each step is in the billing audit log: `billing.class_offer_created`, `_approved`, `_declined`,
`_withdrawn` and `_chosen` (with the hold). The booking itself is audited like any booking.

## Checking It

```sql
-- Open offers and the time they hold
select offer.id, offer.status, offer.expires_at, offer.first_lesson_at,
       count(claim.*) filter (where claim.active) as held_occurrences
  from public.tutoring_class_offers offer
  left join public.booking_occurrence_claims claim on claim.class_offer_id = offer.id
 where offer.org_id = '<org>'
   and offer.status in ('awaiting_staff', 'awaiting_family', 'chosen')
 group by offer.id
 order by offer.created_at;
```

An open offer past its expiry is expired by the next cron run. A `chosen` offer keeps no claims of its
own; its hold's claims hold the time.

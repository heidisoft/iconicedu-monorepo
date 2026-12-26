# ADR-024 — Monthly-lessons savings, a new-child welcome and a top-up bonus

**Date:** 2026-12-17
**Status:** Accepted

---

## Context

ADR-023 added automatic offers that change a lesson's price when the family qualifies
(`family`, `weekly_plan`). Three further rewards were planned:

- a saving for a child who takes many lessons in a month;
- a welcome saving for a brother or sister who joins;
- extra credit when a family tops up a larger amount.

These do not fit the per-lesson price the same way:

- Whether a child reaches N lessons in a month is only known when the month ends. Earlier
  lessons in the month are already charged by then, and discounts are re-applied at charge time
  (`withCurrentAdjustments`), so a price cut would change what was quoted mid-month.
- A top-up is money paid, not a lesson. A percentage off a lesson price cannot express it.
- Families should be told when cancelling would lose a saving, and where they stand during the
  month.

## Decision

1. **Three more offer types in `tutoring_automatic_offers`**, published from the same form,
   scoped and combined as in ADR-023:
   - `monthly_lessons`: `minCount` lessons (1–60) for one child in a calendar month.
   - `new_child`: `minCount` is the number of welcome weeks (1–12).
   - `topup_bonus`: academy-wide only. The new column `min_amount_minor` holds the smallest
     top-up that earns the bonus. `minCount` is stored as 1 and unused.
2. **The monthly saving is paid as credit after the month, not taken off prices.** When the
   monthly run is due for a month (`monthlyRunDue`), before the lessons bill,
   `settleMonthlyOffers` does the following for each billing account and child:
   - counts the child's lessons in the month;
   - takes the rule in effect on the first day of the month for each charged lesson's scope;
   - pays the rule's share of what was paid for those lessons (tax included) as **paid credit**,
     a `staff_adjustment` with operation key
     `monthly-offer:<account>:<learner>:<month>:<offer>`;
   - records a row in `tutoring_offer_settlements`, unique per offer, account, child and month.

   The credit is applied to the next lessons bill when it is issued, so it works for both
   payment options, and it is refundable like any paid credit. With "largest only" the saving
   pays only the part above the offers already in each lesson's price. With "add up" it fills up
   to the cap.

3. **The monthly count comes from the weekly schedule, not from charges.** It counts every
   weekday date of the child's classes in the month (following time changes), from the billing
   start date until withdrawal. Family cancellations that were not forgiven are taken off.
   Tutor cancellations, forgiven late cancellations and closures still count, so nothing the
   family does not control costs them the saving. The same count drives the progress figure
   ("on track for N lessons").
4. **The new-child welcome is a price offer, by date.** A child whose first class started while
   a brother or sister in the same billing family was in classes gets the percentage off lessons
   dated within `minCount` weeks of that first class. It competes and combines with `family` and
   `weekly_plan` under the ADR-023 combination rule.
5. **The top-up bonus is promotional credit on manual top-ups, once a month.** When a Checkout
   family payment settles, the credit items the family chose to add are summed. Bill payments,
   autopay and automatic reloads do not count. If that sum is at least `min_amount_minor`, the
   family gets the percentage as a `promotional_grant`, rounded half up, with operation key
   `topup-bonus:<payment>`. `tutoring_topup_bonuses` allows one row per billing account and
   month, where the month is taken in the organization's billing timezone.
6. **Families see where they stand.**
   - The cancel preview carries `monthlyOffer` when the lesson is in the current month and
     cancelling would take the child from reaching the count to missing it. The dialog warns
     and offers **Move instead**.
   - The family billing page shows each child's progress toward the month's saving.
   - Add credit shows the bonus: how much to add, what the chosen amount earns, or that this
     month's bonus is used.

## Consequences

- A family's monthly saving arrives as credit at the start of the next month rather than in
  quoted prices. This is simpler to trust because quoted prices never move, but it is less
  visible at booking. The progress card and the cancel warning make up for that.
- The count is an estimate in edge cases:
  - weekdays are taken in the tutor's timezone, so a lesson near midnight can fall into the
    other month for a family in another timezone;
  - a lesson moved into or out of the month counts on its original weekday.
- A refunded top-up keeps its bonus. Refunds need staff approval, and the once-a-month limit
  caps the loss. Staff can remove promotional credit with a staff adjustment.
- The saving is paid on the lessons already charged when the monthly run settles the month. A
  lesson charged after a child's month is settled is not included.
- Settlement failures are logged and do not stop the monthly bill. The unique settlement row
  and the operation key make a retry safe.

## Not in this release

- One-off extra lessons ("book one more this month"): bookings are still weekly classes only.
  Built later under [ADR-025](025-one-off-extra-lessons.md).

**Follow-up (2026-12-17).** Two items first listed here were built:

- **Mobile shows the same offers as the web.** The booking screen shows the savings in prices, the next weekly-plan saving and the family offer. The cancel sheet has the monthly warning. Billing has the progress card and the top-up bonus line. The wording lives in `OFFER_COPY` in `@iconicedu/shared-types`, so both apps say the same thing.
- **Families hear when a saving ends.** Recording a withdrawal compares each of the family's other classes on the day the notice period runs out, with and without the leaving class. A `family` or `weekly_plan` saving that disappears sends a `billing.offer.ending` notice naming the class, the saving and the first lesson without it. Moving a child to another billing family does not send it yet, because offer counts use the current billing family.

## Related

- ADR-018 (rate-change notice), ADR-023 (automatic offers), REQ-014 (discounts come from margin).

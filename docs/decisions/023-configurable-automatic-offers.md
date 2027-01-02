# ADR-023 — Automatic offers that staff switch on per academy, subject, tutor or classroom

**Date:** 2026-12-17
**Status:** Accepted

---

## Context

Academies want to reward families who bring more children or take more lessons, and to nudge
families toward the next saving. Today the only tools are hand-set discounts (REQ-014): a fixed
or percentage `*_discount` row for the organization, a subject, a classroom or one billing
family. Staff would have to find every qualifying family by hand and remember to end the
discount when the family stops qualifying.

Facts that shape the design:

- Discount rules are re-applied every time a lesson is charged (`withCurrentAdjustments`), so a
  discount that depends on the family's situation changes the price of lessons already booked.
- A higher family price on an existing class needs notice (ADR-018).
- Discounts come out of the academy's margin; tutor pay never changes (REQ-014).
- Every booking is a weekly class. One-off extra lessons do not exist yet.

## Decision

1. **Offers are typed, configurable rules.** Staff publish rows in `tutoring_automatic_offers`
   (append-only, effective-dated, audited). Each row has an offer type, where it applies, on or
   off, a threshold, a percentage and a label families see. Types in this release:
   - `family`: a family with at least N children (default 2) in weekly classes gets the
     percentage off every child's lessons. No child is "first" or "second", so the saving never
     moves between children.
   - `weekly_plan`: a child with at least N weekly classes (default 2) gets the percentage off
     each of those classes. Classes count across all subjects and tutors; the offer's scope only
     decides which lessons get the saving.
2. **Where an offer applies is a scope:** `organization`, `subject`, `tutor`, `tutor_subject` or
   `classroom`. For each type and lesson, the most specific scope with a row in effect wins:
   classroom, then tutor in a subject, then tutor, then subject, then academy. A row that is off
   switches the offer off for that scope even when a wider scope has it on.
3. **Several types can be on at once.** How they combine is an academy setting
   (`tutoring_offer_combination_rules`, effective-dated): `best_single` (default) applies only
   the largest; `add_up` adds them up to a cap (default 20%). Hand-set discounts still stack as
   before and are not limited by the cap.
4. **Offers are discounts in the price calculator.** The price reader works out the offers for
   each lesson date and adds them as `offer` discounts after the hand-set ones. Booking quotes,
   top-ups, upcoming-lesson estimates and lesson charges read the same rules, so families are
   shown and charged the same amount, and tutor pay is unchanged.
5. **What counts.** A weekly class counts from its billing start date until it is withdrawn.
   Paused classes keep counting: a holiday pause should not cost the family its saving.
   Closures and cancellations do not affect weekly counts.
6. **Losing an offer waits for notice.** A withdrawn class keeps counting for the academy's
   `rate_change_notice_days` after its end, so a family that drops below a threshold keeps the
   saving for the notice period (ADR-018). Telling the family which saving ends, and when,
   as part of ending a class is follow-up work.
7. **Margin is warned about, never silently cut.** An offer is paid as promised even when it
   exceeds the margin on some lessons. The settings screen warns when an offer is larger than
   a subject's margin so staff can scope it out before publishing.
8. **Prompts follow the settings.** A prompt shows only where its offer is on:
   - booking review and confirmation: "Add one more weekly class and save N%", with **Book
     another class** after booking (`weekly_plan`);
   - **Add a student** in booking: "Families with 2 or more children in classes save N%"
     (the academy-wide `family` rule).

   Cancelling a lesson offers "Move instead" whenever the lesson can be moved; it is not an
   offer and has no setting.

9. **No feature flag.** Tutoring billing has not reached production, and an academy with no
   offer rows sees no change.

## Alternatives considered

| Option                                             | Why rejected                                                                                                                                                                                                                                         |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Second child gets 10%"                            | The saving moves to another child when the first stops, and the price rise is hard to explain. A flat rule for every child is simpler.                                                                                                               |
| Monthly lesson counts as the first volume offer    | Closures, tutor cancellations and 4- versus 5-week months change the count, and the saving can only be settled after month end. Deferred to the next release, where these count as taken and the saving is paid as refundable credit or a bill line. |
| Counting only lessons inside the offer's scope     | A child who switches tutors mid-plan would lose the saving.                                                                                                                                                                                          |
| Capping offers at the margin automatically         | Families promised 10% would see less on some tutors without explanation.                                                                                                                                                                             |
| Paying savings as promotional credit               | Promotional credit is not refundable, so a family that leaves would lose money it effectively paid.                                                                                                                                                  |
| Re-using `tutoring_pricing_settings` discount rows | Those rows have no threshold, type or tutor scope, and every reader treats them as always-on.                                                                                                                                                        |

## Consequences

### Positive

- Staff set an offer once; qualifying families get it automatically and lose it with notice.
- One calculator: booking, top-ups and bills agree, and tutor pay never changes.
- New offer types (monthly counts, new-child welcome, top-up bonus) add a type and a counting
  rule without a new pipeline.

### Negative / trade-offs

- Pricing a lesson reads two more small tables and counts the learner's and family's classes.
- The academy funds the notice period after a family stops qualifying.
- A lesson booked before an offer starts gets the saving from the offer's date, because offers
  follow their effective dates like other discounts.

### Risks

- An offer larger than the margin loses money on every qualifying lesson; the settings warning is
  the only guard.
- Offers that apply at tutor scope can surprise staff who only look at subject settings; the
  settings list shows every scope together.

## References

- REQ-014 discounts, REQ-019 locked booking rates
- [ADR-017](017-introductory-offers-replace-trials.md), [ADR-018](018-notice-before-class-price-increases.md)
- [Tutoring booking and billing](../operations/tutoring-booking-billing.md)

# ADR-027 — Margins for tutors paid in another currency, and a margin per tutor

**Date:** 2026-12-18
**Status:** Accepted (built 2026-12-18). Supersedes step 2, item 2 of [ADR-026](026-family-price-separate-from-tutor-pay.md). §1 (separate margin levels for a tutor) superseded by [ADR-035](035-one-family-pricing-rule-in-the-familys-currency.md).

---

## Context

ADR-026 gives the academy three ways to price a lesson: a **fixed margin** (an amount added to
each lesson), a **percentage margin** on the tutor's pay, or a **family price** per hour, where the
margin is what is left after tutor pay. Each can be set for the academy, a subject or a
classroom. A family price can also be set for a tutor, or a tutor in one subject.

Two cases didn't fit:

1. **A tutor paid in another currency could only be priced with a family price.** ADR-026 step 2,
   item 2 refused a margin for them. A margin would make what families pay follow the exchange
   rate. The academy wants to keep its usual $5 or percentage margin for these tutors too, for
   example LKR 2,000 an hour converted to USD plus $5.
2. **A margin can't be set for one tutor.** A family price can be set for one tutor, but a margin
   can't, so "Ms Shenaly: $5 on all her subjects" needs a family price per subject instead.

The pieces needed for the first case already exist. Quotes convert the tutor's pay at an
estimated rate (ADR-026 step 2, item 5). When a lesson is charged, `rebaseTutorPay` moves it to
the month's locked rate and keeps what the family pays fixed, so the margin takes up the
difference.

## Decision

### 1. One pricing model per level

At each level, the academy picks a **fixed margin**, a **percentage margin** or a **family price per
hour**. The levels, most specific first, are:

1. the classroom (one family);
2. the tutor in one subject (**new:** a margin as well as a family price);
3. the tutor in all subjects (**new:** a margin as well as a family price);
4. the subject;
5. the academy.

The most specific level with a setting wins. Within a level, the newer setting wins.

- At the classroom, subject and academy levels, a family price still wins a tie (ADR-026).
- At the two tutor levels, which are new, settings with the same start date are ordered by when
  they were created, so the later choice wins.
- At the tutor levels, a newer family price of 0 ends that level, so the tutor goes back to the
  subject or academy pricing. That is how staff choose "none" for a tutor.

The new setting kinds are `tutor_margin` and `tutor_subject_margin`, stored in the billing
currency with a unit of `fixed` or `percentage`, like the other margins. They are locked at the
quote, like the tutor's family price.

### 2. Margins work for tutors paid in another currency

A margin now prices a tutor paid in another currency:

- The tutor's pay for the lesson is converted into the billing currency at the quote's rate:
  the month's locked rate, else the latest locked rate, else today's rate.
- The margin is added: the fixed amount, or the percentage of the converted pay.
- The total is **rounded up to the nearest half unit** of the billing currency ($0.50). The
  rounding goes to the margin, so the tutor's pay doesn't change.

For example, LKR 2,000 at 300 LKR per USD is $6.67. With $5 added that is $11.67, rounded up to
$12.00, so the margin is $5.33.

**Families pay what they were quoted.** A booking locks its price. When the lesson is charged,
the tutor's pay moves to the month's locked rate. The LKR pay and the family's price stay the
same, and the margin takes up the difference, as it already does for family prices. A new booking
in a later month may be quoted a different price as the rate moves. Existing classes keep the
price they booked at, and any rise follows the usual notice rules (ADR-018).

A shortened lesson is repriced from the same margin at the rate in its snapshot, with the same
rounding, as shortened lessons are today.

Lessons for tutors paid in the billing currency are not rounded, so their prices don't change.

## Alternatives considered

| Option                                                  | Why rejected                                                                                                                                                                              |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep requiring a family price (ADR-026)                 | Staff would have to set and update a price for every subject an LKR tutor teaches, and it wouldn't follow their pay.                                                                      |
| Reprice existing classes every month with the rate      | Families would see a different price each month and get a notice each time it rises. Locking at the quote and letting the margin move is what the academy already does for family prices. |
| No rounding                                             | Prices like $11.67, which change by a few cents each month, look arbitrary to families.                                                                                                   |
| A setting for the rounding step                         | Nobody has asked for anything other than half a unit. It can become a setting later without changing stored quotes.                                                                       |
| Let a family price always win a tie at the tutor levels | Staff who switch a tutor from a family price to a margin starting on the same date would see their change ignored.                                                                        |

## Consequences

### Positive

- The same three models work for every tutor, whatever currency they are paid in.
- Staff can give one tutor their own margin without setting prices subject by subject.
- Families never see a price change on a class they've already booked because of the exchange
  rate.

### Negative / trade-offs

- Two families booking the same tutor in different months may be quoted different prices.
- The academy's margin on an LKR-paid tutor moves with the exchange rate, as it already does
  with a family price.
- At the tutor levels a tie goes to the later-created setting, while other levels give it to the
  family price. The difference is documented and only matters for settings starting on the same
  date.

### Risks

- A sharp fall in the billing currency shrinks the margin on classes already booked, until
  staff raise prices for new bookings. Reports show the margin per lesson at the stored rates.

## References

- [ADR-026 — Set the family price separately from tutor pay](026-family-price-separate-from-tutor-pay.md)
- [ADR-018 — Notice before class price increases](018-notice-before-class-price-increases.md)
- [Tutoring booking and billing operations](../operations/tutoring-booking-billing.md)

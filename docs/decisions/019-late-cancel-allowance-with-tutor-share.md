# ADR-019 — Families get a late-cancel allowance, and the tutor is still paid a share

**Date:** 2026-12-13
**Status:** Proposed

---

## Context

`lateCancellationBillable` charges every late cancellation or none. Charging every one punishes
ordinary life, such as a sick child. Charging none leaves the tutor unpaid for a time they kept
free.

## Decision

1. **A monthly allowance.** An offering can forgive a set number of late family cancellations per
   class and billing month. The month is that of the cancelled lesson. Later ones follow
   `lateCancellationBillable` as before.
2. **A forgiven lesson can be made up.** The family may rebook it until a fixed number of days after
   its original date. If they don't, it lapses. Silence never causes a charge.
3. **The tutor earns a share at once,** paid from the academy's margin. It is dated the day of the
   cancellation, whatever the pay timing.
4. **A taught make-up pays the tutor the rest.** The family pays the usual price and the share
   returns to the margin, so one lesson never pays a tutor twice.
5. **One make-up per lesson.** Cancelling the make-up late can use the allowance again, but it earns
   no second make-up.
6. **The terms are the ones the family booked under.** The settings are copied into the enrollment
   and shown in the booking terms. Later changes affect new bookings only.
7. **Off by default.** The allowance is 0 until an organization sets it.

The allowance is counted under a lock on the enrollment. A unique index on the class, month and
number backs it up, so two cancellations at the same moment can't both take the last one.

## Alternatives Considered

- **Charge if the make-up isn't taken.** Rejected: that charges a family for staying silent.
- **A separate make-up entitlement table.** Rejected: the cancellation row already identifies the
  lesson, and the date on it is the only extra state.
- **Write the share as a lesson charge.** Rejected: charges drive family bills, and this lesson has
  no family charge. The share stays on the cancellation row and earnings read it from there.

## Consequences

- The academy carries the cost of each forgiven lesson that isn't made up. The margin report shows
  it as its own figure.
- Earnings, payroll and margin reports read cancellations as well as charges.
- Classes booked before the setting is turned on have no allowance.
- A family can still move a lesson late for free. [ADR-020](020-tutor-set-cancellation-terms.md) lets
  a tutor count late moves, and gives moves and make-ups their own notice.

# ADR-018 — Families get notice before the price of their class goes up

**Date:** 2026-12-13
**Status:** Proposed

---

## Context

Rates set for a whole subject or organization are locked when a family books. Rates set for one
classroom are not: an approved tutor rate, or a staff rate or margin, reprices that classroom's
unbilled lessons from its effective date. A family could see a higher price on a bill with no
warning, and staff approved without seeing the family's price.

## Decision

1. **An increase waits for notice.** `org_billing_settings.rate_change_notice_days` sets how many
   days a family has before a classroom change can raise their price. If the requested date is
   earlier, the start moves to the notice date.
2. **The family's price decides, not the tutor's rate.** The comparison includes margin, discounts
   and tax, on the lesson length the class uses. Decreases keep their own date.
3. **Every path follows the same rule:** staff approval, staff override, and a tutor rate that
   needs no approval.
4. **One mandatory notice per change,** written in the same transaction, with the old price, the
   new price and the date.
5. **A move never replaces another rate.** If a rate for the classroom already starts between the
   two dates, the change is refused and staff choose a later date.
6. **Off by default.** At 0 days, rates apply as dated and no notice is sent.

## Alternatives Considered

- **Refuse early dates instead of moving them.** Rejected: there is no way for staff to edit a
  tutor's date, so every early request would need a new submission.
- **Keep the requested date on the row and add a second "applies from" column.** Rejected: every
  price reader would need to know both. The audit event keeps the requested date.
- **Ask the family to accept the new price.** Not chosen: they can skip, move or end the class
  after the notice. Revisit if families ask for it.

## Consequences

- `service_role` can now update `effective_from` on pricing rows, as well as `approved_at`.
- An academy pays for the gap when it has promised a tutor an earlier raise.
- Subject-wide rates still affect only new bookings, so they need no notice.

# ADR-017 — Introductory offers replace trial lessons

**Date:** 2026-12-13
**Status:** Accepted

---

## Context

Families had two ways to try a class before committing:

- a **trial**: a separate one-lesson enrollment (`kind: 'trial'`) that the family has to follow
  with a second booking to continue; and
- an **introductory offer**: lesson 1 of the real weekly class is free, on lesson credit only.

Two overlapping offers confuse families, the trial adds a second decision and a second booking,
and each is a separate billing path to maintain.

## Decision

1. **The introductory offer is the one way to start free.** It has two types:
   `first_recurring_lesson_free`, and `first_week_free` (lessons that start within 7 days of the
   first, at most 2).
2. **Both payment options can carry it.** A free pay-after lesson is charged at zero and never
   appears on a bill. The academy funds the discount; the tutor's pay is unchanged.
3. **One offer per organization, learner and subject**, of any type, enforced by the database.
4. **Offers and trials exclude each other.** New offering and tutor terms cannot turn on both.
   Trials are not shown in booking or staff settings, and a new trial hold, from a guardian or
   staff, returns `409 trials_retired`. Trials already held or enrolled run as before. There is no
   feature flag: tutoring billing had not reached production when trials were retired.
5. **"Not a fit" guarantee.** From the end of the first lesson until the first paid lesson
   starts, a guardian can end the class and ask for that class's unused paid credit back.
   - Only credit the class releases is requested, never credit for the family's other classes.
   - It is a family refund request that billing staff approve. No money leaves without them.
6. **Silence never charges anyone.** No offer converts to a charge the family did not accept at
   booking.

## Alternatives Considered

- **Keep trials next to the offer.** Rejected: two offers, two paths.
- **Free week that charges unless the family cancels.** Rejected: it contradicts "pay only if
  it's the right fit" and carries negative-option consumer-law risk.
- **Save a card and charge on "Continue".** Deferred: it avoids card fees on refunds but needs a
  new deferred-charge flow. Revisit if guarantee refunds become common.
- **Refund automatically.** Rejected for now: staff approval is the existing control on money out.

## Consequences

- Families book once and keep the same tutor and time.
- The academy pays the tutor for free lessons and loses card fees on guarantee refunds.
- Nobody can book a new trial, including staff.
- `trialEnabled` and `trialPriceMinor` are still stored but let nobody book. A later migration
  removes them.

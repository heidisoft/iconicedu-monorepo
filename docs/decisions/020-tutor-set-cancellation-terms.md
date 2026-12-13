# ADR-020 — Tutors set their cancellation terms, and the academy approves them

**Date:** 2026-12-13
**Status:** Proposed

---

## Context

[ADR-019](019-late-cancel-allowance-with-tutor-share.md) lets an organization forgive some late
cancellations. Two gaps were left:

- A family could move a lesson inside the cutoff for free. That avoids the late-cancellation rule,
  and the tutor gets nothing for the time kept free.
- Moves and make-ups needed the same notice as a new weekly class. With 7 days' notice, a 14-day
  make-up window offered about 7.

Tutors differ in how flexible they want to be, and the academy pays for that flexibility.

## Decision

1. **The tutor proposes two terms, and staff approve them:** how many late cancellations they forgive
   per class each month (0 to 10), and whether late moves count.
2. **Only approved terms apply, and only to classes booked afterwards.** They are copied into the
   booking with its other rules and shown in the booking terms. Until a tutor has approved terms,
   the class offering's allowance applies and late moves don't count.
3. **When late moves count, a late move is judged like a late cancellation.** It uses the month's
   allowance, and the tutor earns their share. Once the allowance is used, the move is refused if a
   late cancellation would be charged. The family can still keep or skip the lesson.
4. **A move never creates a charge.** The family is told before they pick a time if the move uses
   their allowance, and the API refuses a move whose terms changed since.
5. **A lesson's shares never exceed its pay,** even if it is moved late and then cancelled late.
6. **Moves have their own notice,** in hours on the class offering, 24 by default. The notice for new
   classes is unchanged.

One request waits at a time. A new one replaces it, and a replaced request can't be approved.

## Alternatives Considered

- **One organization-wide rule for late moves.** Rejected: tutors should choose, within what the
  academy agrees to fund.
- **Apply approved terms to existing classes.** Rejected: families accepted other terms.
- **Charge for a late move when the allowance is used.** Rejected: a family that wants to keep
  learning would pay twice.
- **Terms per subject.** Not chosen: one set per tutor is simpler. Add a subject later if needed.

## Consequences

- Families with different tutors can have different terms. Each class shows its own.
- The cutoff, the make-up window, the tutor's share and the move notice stay with the academy.
- Classes booked earlier get the 24-hour move notice too, because it only makes moving easier.
- A classroom that staff move into billing uses the offering's terms, because its family never
  saw the tutor's.

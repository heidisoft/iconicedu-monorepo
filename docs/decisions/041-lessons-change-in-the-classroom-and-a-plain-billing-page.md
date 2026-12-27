# ADR-041 — Lessons change in the classroom, and Billing is only about money

**Date:** 2026-12-27
**Status:** Accepted

Changes where families reschedule, cancel and add lessons, which
[ADR-020](020-tutor-set-cancellation-terms.md) and
[ADR-025](025-one-off-extra-lessons.md) also put in Billing. What a change costs, and
who may make it, stays as those records decided. Keeps
[ADR-032](032-tutor-self-service-switched-on-by-scope.md)'s proposals and class offers in Billing.

---

## Context

**One change, many places.** A family could reschedule or cancel a lesson from Billing, Home, the
calendar and the classroom on the web, and only from Billing on mobile. Extra lessons and make-ups
were only in Billing, on both. Nobody looks for "move Tuesday's lesson" under Billing, and each
place needed its own layout, tests and wording.

**Billing explained everything at once.** The web page stacked up to a dozen cards: three figures,
automatic payments, upcoming lessons, what is due, a card per tutor and classroom, lesson counts,
history, adding credit, an explainer, a refund form, a statement and a credit history. A parent
opening it for the first time could not tell whether they owed anything, or what "credit" was.

**A family's cancellation gave no reason.** Staff can add an optional reason and tutors must give
one. A family's was recorded as "Lesson skipped by the family", so the tutor never learned why.

## Decision

### 1. A family can say why they are cancelling

The cancel window asks for a **Reason (optional)**, as the admin window does, on web and mobile.

- `POST …/lessons/skip` takes an optional `reason` of up to 500 characters. Blank or missing keeps
  today's "Lesson skipped by the family".
- It is stored where every other cancellation reason is, so the classroom shows it on the cancelled
  session. The window says so before the family writes anything.
- A tutor's reason stays required: they are cancelling something the family paid for.
- Repeating a request with the same `operationKey` returns the first cancellation, even if the
  reason was edited in between.

### 2. Lessons change in one place: the classroom's Sessions tab

Reschedule, Cancel, **Book an extra lesson** and choosing a make-up time are in the classroom's
**Sessions** tab, on web and mobile. They are removed from Billing.

- On the web, Home and the calendar link there (**Change in classroom**) instead of offering the
  change themselves. This applies to families and to tutors, on their own lessons.
- `GET /booking/:orgId/my-lessons` returns `classroomChannelId`, so a screen can build that link.
- **Staff are not affected.** Changing any session from Home, the calendar or a classroom is how
  they manage schedules, and stays.
- After a change the Sessions tab reloads its list.

### 3. Billing answers three questions, in this order

1. **Do I owe anything?** One card says "You're all paid up" or the amount and when it is due, with
   one button to pay it. What makes up the amount is listed under it.
2. **What credit do I have?** The balance, one sentence on what credit is, and adding more. Money
   set aside for booked lessons and promotional credit show whenever there is any, so a family
   never thinks it is missing. On the web, how credit works and asking for a refund open when
   asked for.
3. **How do I pay?** The saved card, autopay and auto-reload.

Everything looked up occasionally (bills, payments, refunds, what paid each lesson, monthly
statements) is under one **History** card with tabs. Something that needs an answer (a tutor's
proposal, a class offer, the introductory guarantee) sits at the top, only while it is open.

Removed: Upcoming lessons, the Lessons counts, and the cards per tutor and classroom. The
counts stay on a tutor's Teaching page. A link from a classroom to Billing (`?classroom=`) still
shows what that classroom costs and lets the family pay its bills, for that classroom only.

Mobile Billing loses the same lesson actions, counts and classroom cards, and follows the same
order: anything that needs an answer, the same plain sentence about what is owed, credit, how to pay,
then **History** with tabs for bills, payments and lessons paid. Refunds and monthly statements stay
on the web, which mobile links to.

## Alternatives considered

| Option                                                            | Why rejected                                                                                                   |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Keep the actions on Home and the calendar as well                 | The request was for one place. Two copies of each action were the reason the wording and layouts drifted apart |
| Require a reason from families                                    | A reason is a courtesy, and a required box gets filled with "x". Staff's own window has it optional            |
| Remove proposals and class offers from Billing too                | Accepting one is a payment, and their notifications open Billing                                               |
| Keep a card per classroom, collapsed                              | It repeats what the classroom already shows, and it was what made the page long                                |
| Tutors change lessons on mobile now that the Sessions tab does it | Tutors have never had this on mobile. It is a new feature, not part of moving the family's                     |

## Consequences

### Positive

- There is one answer to "how do I change a lesson?", the same on web and mobile.
- Billing can be read by someone who has never seen it.
- Tutors learn why a lesson was cancelled when the family wants to say.

### Negative / trade-offs

- Changing a lesson from Home or the calendar takes one more click.
- A family with several classrooms opens each one to change its lessons; no page lists them all with
  their actions. The calendar still lists them all, with links.
- Everyone in the classroom, the student included, can read the reason. The window warns the family.

## References

- [Tutoring Booking and Billing](../operations/tutoring-booking-billing.md)

# ADR-045 — Activate a classroom from a past date and bill the lessons already completed

**Date:** 2026-12-30
**Status:** Accepted (2026-12-30)

Builds on [ADR-042](042-class-prices-group-billing-and-self-service-lesson-changes.md) (group classes),
[ADR-043](043-prices-by-tutor-subject-and-grade.md) (agreed prices) and
[ADR-044](044-one-answer-completes-a-lesson-and-pay-is-reviewed.md) (who completes a lesson).

---

## Context

Families were billed outside the app until 30 November. December's lessons were taught and
recorded in the app, but no classroom was on monthly billing yet. We want December billed by the
app, and billing to run by itself from 1 January.

Some classes pay before the month (lesson credit) and others pay after it.

**What blocks it today**

- Activation refuses a billing start date before today (`ClassroomActivationService.activate`).
  Lessons before the start date are never charged (`resolveLessonBillingOutcome`).

**What already works, once the start date is in the past**

- The lesson sweep (`LessonChargesService.dueLessons`) reads every answered session since the
  start date, including answers given before activation. It writes each lesson's charge and tutor
  pay once, however often it runs.
- A pay-after bill takes every unbilled charge dated before the end of its month. December's bill
  is prepared from 4 January with the default three-day cutoff.
- Prices are read by lesson date, and staff can publish a default price with a past effective date.

**What would go wrong if we only removed the date check**

1. **Pay-before lessons with no credit.** The sweep would mark each December lesson as owed
   straight away. Money owed counts against the unpaid-lesson allowance, so a student could be
   stopped from joining a January lesson.
2. **Half-finished bills.** The sweep posts 50 lessons at a time. A bill or top-up made before it
   finishes would miss lessons, or reserve for January the credit meant for December.
3. **Group classes.** Tutor pay, and prices set by a margin, are split between the students in
   billing on each date. Starting a second student from 1 December would change lessons already
   charged to the first.
4. **Wrong or missing prices.** A price that takes effect on 1 January does not cover December.
5. **Charging twice.** A family may have already paid for December through a payment link.

## Decision

### 1. Activation takes two dates

| Date                       | Meaning                                                | Allowed                          | Stored as                                       |
| -------------------------- | ------------------------------------------------------ | -------------------------------- | ----------------------------------------------- |
| **Bill lessons from**      | The first lesson the app charges for                   | Up to three months ago, or later | `billing_start_date` (exists)                   |
| **Regular billing starts** | When the class begins its pay-before or pay-after plan | Today or later; next 1st usually | `regular_billing_from` (new, on the enrollment) |

Lessons between the two dates are **past lessons**. With no past lessons the dates are the same and
activation behaves as it does now. Keeping `billing_start_date` as the true first day means charges,
tutor earnings, lesson counts and class shares need no second rule.

Three months matches the limit for changing older attendance (ADR-044).

### 2. Staff say how past lessons are paid

| Choice                                    | What happens to the past lessons                                               |
| ----------------------------------------- | ------------------------------------------------------------------------------ |
| **Bill them** (default)                   | They go on a lessons bill after the month ends, even in a pay-before class     |
| **Already paid, use the family's credit** | They use the unused credit entered at activation. What is left stays as credit |

The choice is stored on the enrollment (`past_lessons_payment`: `bill` or `credit`).
`paymentOptionOn` returns it for lessons before `regular_billing_from`, and the class's own option
from then on. A pay-before class therefore owes nothing at the door for lessons already taught.

**Already paid** is refused when the credit entered is less than the past lessons cost, counting
lessons still waiting for an answer. Staff choose **Bill them** instead, and the credit comes off
what the family owes.

If a past lesson is confirmed later and the credit has run out by then, that lesson goes on the next
lessons bill. It never becomes money owed at the door.

### 3. Only completed lessons are charged

Existing rules decide each past lesson. Nothing is assumed:

| Past session                       | Result                                                                   |
| ---------------------------------- | ------------------------------------------------------------------------ |
| Confirmed by anyone who may answer | Charged at the price on its date                                         |
| Recorded as a short lesson         | Follows the academy's short-lesson rule                                  |
| Cancelled                          | Not charged                                                              |
| Reported as a problem              | On hold until staff decide                                               |
| Nobody answered                    | Not charged until someone confirms it; listed under **Nobody confirmed** |

A lesson confirmed after its month's bill was prepared goes on the family's next bill.

### 4. Staff see every past lesson before saying yes

The dry run gains a preview for the chosen date. It lists each session with its status, price and
tutor pay, then the totals and the bill they will go on. It writes nothing.

Activation is refused until these are fixed:

- a completed lesson has no price or tutor rate on its date;
- a lesson was confirmed only by a tutor who is not the class's tutor now, because the pay would go
  to the wrong person;
- a recorded payment link payment already covers part of the period, unless staff choose
  **Already paid** or confirm that it is for something else.

Unanswered and on-hold sessions are warnings, not blockers. Staff still confirm that the old
payment link is closed, now worded with the date: "Nothing from 1 December has been collected
outside the app, except the credit entered here."

### 5. No bill or top-up until past lessons are posted

The monthly run skips a family while any of its past lessons has never been evaluated. It tries
again on its next run, about 15 minutes later. This comes from the existing sweep state, so it
needs no new job. A lesson that fails to post does not block the family for ever: it shows in the
staff list of failed lessons, and joins the next bill once fixed.

### 6. A person approves the first bill

Month-end review already holds a family's first bill (`first_bill`), but not when the academy sends
bills automatically, or when the family has had a bill before. A bill with past lessons gets its own
flag and always waits as a draft until someone with `billing.close` approves it. Later bills follow
the academy's normal setting.

### 7. A group class starts from one past date

Staff activate every student of a group class together when the date is in the past, with a family,
plan and credit for each. All enrollments are saved in one transaction, so every lesson is split
correctly the first time. Starting one more student from a past date is refused if a classmate
already has a charge in that period. That student starts from today or later.

### 8. Classrooms already activated can bring in earlier lessons

A classroom activated from the list, with no charges yet, can have **Bill lessons from** moved back.
It uses the same preview, checks and reason. This covers anyone who activates for 1 January before
this is built.

Every activation keeps its audit record, now with both dates, the payment choice and the preview's
lesson count and total. `billing.operate` still controls activation.

## Example: activating on 30 December

Bill lessons from 1 December; regular billing starts 1 January.

| When           | Pays before the month                                               | Pays after the month                     |
| -------------- | ------------------------------------------------------------------- | ---------------------------------------- |
| Within minutes | December's completed lessons are charged, on credit or for the bill | December's completed lessons are charged |
| Then           | January's top-up is issued, less any credit left                    | Nothing to pay yet                       |
| 4 January      | December's bill waits for review, unless it was already paid        | December's bill waits for review         |
| From then on   | A top-up before each month                                          | A bill after each month                  |

A classroom activated on 10 January can still start from 1 December. If the family's December bill
does not exist yet, the lessons go on it. If it does, they go on January's bill.

## Alternatives considered

| Option                                                      | Why rejected                                                                                             |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Only remove the "today or later" check                      | Pay-before families would owe December at once and could be stopped from joining                         |
| Keep `billing_start_date` at 1 January, add an earlier date | About twenty places read `billing_start_date`; each would need to know about the second date             |
| Record the past plan as a payment option switch             | Switching to pay after needs a paying guardian's accepted terms, which a pay-before family has not given |
| Enter December as one amount per family                     | Loses the lesson detail, tutor pay and later corrections                                                 |
| Import December from a spreadsheet                          | The app already has the sessions and answers; a copy could disagree with them                            |
| Count unanswered sessions as completed                      | ADR-044 rejects this: silence is never a yes                                                             |
| Change the date directly in the database                    | Skips the checks, the preview and the audit record                                                       |
| Bill December outside the app and start on 1 January        | Works with no code, and stays the fallback, but December's bills and tutor pay stay outside the app      |

## Consequences

### Positive

- December is billed from real attendance, with a line for each lesson.
- Pay-before and pay-after classes move over together, and January runs on its own.
- Tutor pay for December comes from the same charges and gets the usual payout review.
- Charging, billing and corrections keep one set of rules.

### Negative / trade-offs

- A pay-before family may get December's bill and January's top-up close together. Staff should
  tell families first.
- Activation asks more questions, and a group class needs an answer for every student.
- Attendance has to be tidy first. Every unanswered session is money not yet billed.

### Risks

- **Double charging.** The app cannot see money collected elsewhere. The dated confirmation, the
  payment link check and the reviewed first bill reduce this; they do not remove it.
- **Paying tutors twice.** Tutors were already paid for December outside the app, but its earnings
  will show as payable here. Once December's lessons are posted, staff approve each tutor's December
  and record the payment already made, with its real date and reference. They send no new money.
  Any difference between the two amounts is checked then.
- **Exchange rates.** A past month with no locked rate would take the rate at posting time. Staff
  should set the month's rate first where a family or tutor uses another currency.
- **Current prices on old lessons.** The agreed hourly price is read on the first billed day. If a
  family paid something else then, staff set a class price from that date. The preview shows it.
- **A late answer on an "already paid" class.** January's top-up may have used the spare credit by
  then. Any shortfall goes on the next lessons bill, not into money owed at the door.

## Build order

1. Contract and database: the two enrollment columns in a new forward migration, `paymentOptionOn`,
   and the matching Prisma schema and shared types.
2. API: past-date activation, preview and checks, group activation, the wait before bills and
   top-ups, and the review flag.
3. Web: the two dates, the payment choice and the lesson preview in **Billing → Classroom
   activation**. The last date used is offered for the next classroom.
4. **Bring in earlier lessons** for classrooms already activated.
5. Update [Tutoring booking and billing](../operations/tutoring-booking-billing.md).

Tests must cover both plans, both payment choices, credit that runs out, a missing price, an
unanswered and a disputed session, a group class, a bill run in the middle of posting, and running
everything twice without a second charge. A trial run on a copy of real December data should match
a hand-checked total for a few families before anyone is activated.

## Answers from the academy (2026-12-30)

1. **Pay-before families have already paid for December.** Their payments go in as credit, and they
   are activated with **Already paid**. Pay-after families get a bill.
2. **Tutors have already been paid for December outside the app.** Those payments are recorded as
   above.
3. **December's bill and January's top-up may arrive close together.** Nothing is spread out.
4. **Billing and pay pages say they are still experimental**, on web and mobile, for families,
   tutors and staff, until the academy is happy with the first bills and payouts.

## Notes from building it

- **The preview is the real thing, undone.** It saves the enrollments, reads every lesson with the
  code that charges it, then rolls the transaction back. It can't drift from the real charge.
- **Lessons still to come before regular billing** (30 and 31 December in the example) count as past
  lessons. With **Already paid** their credit is reserved before January's top-up is worked out, and
  no one is asked to pay for them at the door.
- **Recorded payment link payments** block **Bill them** only for the part recorded as history. The
  part kept as credit comes off the bill by itself.
- **A lesson another tutor confirmed** is refused unless the class's tutor confirmed it too, even if
  a parent confirmed it, because the pay would still go to the wrong person.
- **Cancelled sessions** are not listed in the preview. They are never charged.
- **Credit already on the family's account** counts towards **Already paid**, unless another of their
  classes still has past lessons to charge.

## References

- [Tutoring booking and billing: Existing Classrooms Into Billing](../operations/tutoring-booking-billing.md#existing-classrooms-into-billing-task-041)
- `apps/api/src/modules/booking/classroom-activation.service.ts`
- `apps/api/src/modules/billing/lesson-charges.service.ts`
- `apps/api/src/modules/billing/billing-documents.service.ts`
- `apps/api/src/modules/billing/payment-option-schedule.ts`
- `apps/api/src/modules/billing/class-pay-share.ts`

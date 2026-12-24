# Extra Lesson Proposals

**Last Updated:** 2026-12-24

A tutor offers a family one-off lessons on a weekly class. The family accepts all, some or none, and
pays first when their credit doesn't cover them. Accepted times are booked as ordinary ADR-025 extra
lessons ([Tutoring Booking and Billing](tutoring-booking-billing.md#extra-lessons-adr-025)), so moves,
cancellations, completion, charges and tutor pay treat them like any other extra lesson
([ADR-032](../decisions/032-tutor-self-service-switched-on-by-scope.md) §3, Phase 4 of the
[plan](../../plan/feature-tutor-self-service-1.md)).

Migration: `20261227130000_tutor_lesson_proposals.sql`. API:
`apps/api/src/modules/booking/lesson-proposals.*`. Contract:
`packages/shared-types/src/payloads/lesson-proposals.ts`.

## Turning It On

**Propose extra lessons** is a tutor option, off by standard. Turn it on under Admin → Settings →
**Tutor options** for every tutor or a subject, or for one tutor on their admin page
([Tutor Options](tutor-options.md)).

The same page has **Extra lessons tutors propose**, the academy's settings:

| Setting                                 | Standard | Range | Effect                                                                                                          |
| --------------------------------------- | -------- | ----- | --------------------------------------------------------------------------------------------------------------- |
| Extra lessons a week, per learner       | 5        | 1–10  | Counts the tutor's booked extra lessons and waiting proposal times, per Monday–Sunday week (class's time zone). |
| How far ahead, in days                  | 60       | 7–90  | The latest time a tutor can offer.                                                                              |
| Staff approve each proposal first       | Off      |       | Billing staff see the proposal before the family does.                                                          |
| Pay-after families pay when they accept | Off      |       | DEC-03. Off: pay-after lessons go on the month's bill.                                                          |

Settings are stored on the option's rules (`tutor_option_rules.settings`). For each setting, the most
specific rule that sets it wins, as for the switch; saving settings alone keeps the switch, and
switching keeps the settings. The screen edits the academy's rule; narrower settings can be set through
`POST /tutor-options/rules` with `settings`.

## What The Tutor Does

**Teaching → Extra lessons** (web and mobile):

1. Choose a class. Times come from the tutor's weekly availability, from the family's move notice
   up to the look-ahead, without clashes for the tutor or learner and outside a pause.
2. Tick times (the weekly limit greys out the rest of a full week) and add an optional note.
3. **Propose**. The tutor sees it under **Your proposals** and can **Withdraw** it while it waits.

A tutor who isn't allowed sees why; an option turned off later refuses new proposals but leaves
waiting ones to be answered or expire.

## Holding The Times

Each proposed time writes a `booking_occurrence_claims` row (`proposal_time_id` set instead of
`hold_id`). Every occupancy reader and the database's no-overlap constraints already respect claims,
so nobody can book the tutor or learner into a proposed time. Claims are freed by triggers when a
time is released or booked, or when the proposal ends.

A proposal expires at the earlier of the academy's staff hold time (`staffHoldHours`, standard 48)
and the class's move notice before its first lesson. A first lesson so soon that under 30 minutes
would remain is refused. The `expire-lesson-proposals` cron job runs every minute, frees the times,
and tells the tutor.

## What The Family Sees

Billing (web and mobile) shows **Extra lessons proposed** above the classrooms, for guardians who
manage billing: each time with its price, the total, and what is paid now.

| Classroom pays by                                | Accepting                                                                                     |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| Lesson credit, credit covers the chosen lessons  | Booked at once; the credit is reserved.                                                       |
| Lesson credit, not enough credit (DEC-02)        | A credit payment for the difference opens on the in-page payment form; booked when it's paid. |
| Pay after lessons                                | Booked at once; the lessons go on the month's bill.                                           |
| Pay after lessons, academy asks upfront (DEC-03) | The full price is paid first, as credit; the month's bill uses that credit first.             |

Unchosen times are freed as soon as the family accepts. **Decline** takes an optional note for the
tutor. A family who closes the payment page can accept again: an open payment page reopens, and a
closed one is replaced by a new payment for the same lessons.

## Payment And Booking

The payment is an ordinary family credit payment (`family_payments` with a credit item), linked
through `tutoring_lesson_proposals.payment_id`. When it's paid, the payment observer settles it
(idempotent) and books the chosen times in one transaction, reserving the new credit. The
classroom dispatch sweep (`internal/classroom-provisioning/dispatch`) books any paid proposal the
observer missed. A time taken in the meantime is released, and its share stays as credit. A payment
that arrives after the proposal ended, or for a payment that was replaced, stays as credit (REQ-026).

## Staff

**Admin → Billing → Tutor offers** (`billing.view`) lists proposals, below
[new class offers](new-class-offers.md#staff), with times, prices and
outcomes. With staff approval on, staff with `billing.operate` **Approve** (the family is then asked)
or **Decline** with a reason the tutor sees. A proposal can also be declined by staff while the
family is deciding.

## Notices

| Verb                                      | To                           | When                                       |
| ----------------------------------------- | ---------------------------- | ------------------------------------------ |
| `billing.lesson_proposal.received`        | Family's billing guardians   | The family is asked                        |
| `billing.lesson_proposal.approval_needed` | Staff with `billing.operate` | Staff approval is on                       |
| `billing.lesson_proposal.accepted`        | Tutor                        | Lessons booked, with how many              |
| `billing.lesson_proposal.declined`        | Tutor                        | Family or staff declined                   |
| `billing.lesson_proposal.expired`         | Tutor                        | The cron job expired it                    |
| `billing.lesson_proposal.withdrawn`       | Family's billing guardians   | The tutor withdrew one the family had seen |

There is no reminder before expiry.

## Audit

Each step is in the billing audit log: `billing.lesson_proposal_created`, `_approved`, `_declined`,
`_withdrawn` and `_accepted` (with the payment id when one was needed). Option and settings changes
are `tutor_options.updated`.

## Checking It

```sql
-- Waiting proposals and their held times
select proposal.id, proposal.status, proposal.expires_at, time.start_at, time.status
  from public.tutoring_lesson_proposals proposal
  join public.tutoring_lesson_proposal_times time on time.proposal_id = proposal.id
 where proposal.org_id = '<org>' and proposal.status like 'awaiting_%'
 order by proposal.created_at, time.start_at;
```

A proposal stuck in `awaiting_payment` with a paid payment is booked by the next dispatch run; if it
stays, check the sweep's `lessonProposals` result and the API logs for `Booking paid proposal`.

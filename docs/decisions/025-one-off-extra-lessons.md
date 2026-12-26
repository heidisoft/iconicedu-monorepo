# ADR-025 — Families can book one extra lesson on a weekly class

**Date:** 2026-12-17
**Status:** Accepted

---

## Context

Every booking so far is a weekly class (ADR-007): the family picks a weekday and time, and the
classroom gets a recurring schedule. Families also want "one more lesson this week", for example
before a test, with the same tutor and in the same classroom. ADR-024 listed this as not built.

An extra lesson has to fit everything that already reads the class calendar:

- lesson reminders, the join check and the calendar read the classroom's `class_session`
  schedules;
- charges come from lesson completions on any of those schedules;
- skips and moves address an occurrence as `<scheduleId>__<key>`;
- the monthly-lessons saving (ADR-024) counts the child's lessons in the month;
- tutor occupancy and weekly hours decide which times are free.

## Decision

1. **An extra lesson is its own one-lesson schedule in the classroom.** Booking inserts a
   `class_schedules` row copied from the classroom's weekly schedule (title, meeting link,
   duration, `source_kind = class_session`, `source_learning_space_id`), a recurrence with
   `count = 1` in the tutor's timezone, and the weekly schedule's participants. Everything
   that reads the calendar sees it as a normal lesson of the class, with no new code path:
   reminders, joining, completion and charging, skips and moves.
2. **`tutoring_extra_lessons` records each booking** (enrollment, schedule, time, who booked,
   credit reserved, operation key). It is unique per schedule and per operation key, so a
   retried request returns the same lesson. Only the API's service role can read or insert it.
3. **Times come from the tutor's weekly hours and calendar.** Options are whole hours inside
   the tutor's published availability over the next 28 days, starting no sooner than the
   classroom's move notice and ending before a recorded withdrawal takes effect. Times that
   clash with the tutor's or learner's other lessons are removed. Booking locks the enrollment
   and both people, plans again inside the transaction and accepts only a time still offered.
4. **It is paid like the weekly lessons.**
   - Lesson credit: the lesson is priced with the classroom's current price and offers
     (`readUpcomingCreditLessons`). If paid and promotional credit cover it, that amount is
     reserved at once. If not, nothing is reserved and the daily catch-up top-up asks for it,
     as it does for any unreserved lesson this month. The response says which.
   - Pay after lessons: nothing happens at booking; the lesson is billed with the month.
5. **It counts toward the monthly-lessons saving.** The monthly count adds extra lessons dated in
   the month (tutor-local) on top of the weekly dates. The options response carries the
   child's progress, so the dialog can say "This lesson reaches 6 this month…".
6. **The tutor is told.** A `billing.extra_lesson.booked` notice goes to the tutor with the
   class and the lesson time, linking to the calendar. The booking is also in the billing
   audit log.
7. **Families book it from Billing.** Web shows **Book an extra lesson** per classroom in the
   upcoming-lessons card. Mobile shows the same under each classroom. The wording
   (`OFFER_COPY.extraLessonMonthly`, `extraLessonBooked`, `extraLessonUnavailable`) is
   shared.

Routes, guardian-only like the other family lesson changes:

- `GET /booking/:orgId/families/:familyId/enrollments/:enrollmentId/extra-lessons/options`
- `POST /booking/:orgId/families/:familyId/enrollments/:enrollmentId/extra-lessons` with
  `{ startAt, operationKey }`

## Consequences

- No calendar, reminder, charge or lesson-change code had to change. In exchange each extra
  lesson adds a schedule row, a recurrence and participant rows.
- An extra lesson the family later skips or moves follows the classroom's normal terms. Moves
  use the same window as weekly lessons.
- A family short of credit can book and pay later through the catch-up top-up, so booking never
  sends them to checkout. If they do not pay, the lesson follows the usual unpaid-lesson rules.

## Approximations

- Occupancy is read through the Supabase service client, which sees committed schedules only.
  Two bookings for the same tutor at once are serialized by the booking locks, not by the read.
- A scheduled pause is not checked; a family can book a lesson inside a pause staff recorded.
  Fixed on 2026-12-18; see the follow-up below.
- The payment option is the one the enrollment was booked with; a later switch is applied when
  the lesson is priced.
- The saving counts extra lessons on their tutor-local date, like weekly lessons (ADR-024).

## Not built yet

- Staff booking an extra lesson for a family (`booked_by = 'staff'` exists in the table, but
  there is no staff route or screen).
- Group classes: only one-to-one classrooms with a weekly schedule are offered.

**Follow-up (2026-12-17): staff can book an extra lesson for a family.**

- **Where:** Admin → Billing → lesson changes, **Book an extra lesson**. Staff choose the
  enrollment, then **Find times**, a time, and a reason.
- **Routes:** `GET /booking/:orgId/admin/enrollments/:enrollmentId/extra-lessons/options` and
  `POST /booking/:orgId/admin/enrollments/:enrollmentId/extra-lessons` with
  `{ startAt, operationKey, reason }`. Both need `billing.operate`.
- **Times:** the tutor's open hours as for the family, but staff need not give the family's
  move notice. A lesson only has to be at least an hour ahead, because staff agree the time with
  the tutor.
- **Same booking path:** the lesson is added, priced and paid exactly as when the family books.
  The row records `booked_by = 'staff'` and the staff account, and the audit event carries the
  staff member's reason. An operation key used by one booker can't be replayed by another.
- **Who is told:** the tutor's notice says the academy booked it. The family's billing guardians
  get `billing.extra_lesson.added`, with the time in the family's timezone and, when credit
  doesn't cover it, the amount the next top-up will ask for.

**Follow-up (2026-12-18): scheduled pauses are checked.** Times that overlap a dated pause are
not offered, for the family or for staff. A pause runs from its `effective_from` to `resume_on`,
at local midnight in the billing timezone, and a resume recorded later ends it early. Booking
plans again inside its transaction, so a time inside a pause is refused with the usual "no longer
available" conflict. When a pause covers every open time, `unavailable` is `paused`. A past-due
pause already sets the classroom to `paused`, which gives `not_active`.

## Related

- ADR-007 (booked classrooms), ADR-021 (lesson moves), ADR-023 and ADR-024 (offers).

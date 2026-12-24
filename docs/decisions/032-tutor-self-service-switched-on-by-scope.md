# ADR-032 — Tutor self-service: invites, extra lessons and lesson counts, switched on by scope

**Date:** 2026-12-24
**Status:** Proposed

Builds on [ADR-019](019-late-cancel-allowance-with-tutor-share.md) (late cancellations),
[ADR-020](020-tutor-set-cancellation-terms.md) (tutor terms),
[ADR-021](021-lesson-moves-need-no-approval.md) (lesson moves),
[ADR-023](023-configurable-automatic-offers.md) (rules by scope) and
[ADR-025](025-one-off-extra-lessons.md) (extra lessons). Payment follows the tutoring billing
plan ([plan/feature-tutoring-enrollment-billing-1.md](../../plan/feature-tutoring-enrollment-billing-1.md)),
REQ-003 to REQ-005 and REQ-021, and [ADR-030](030-in-page-payments-on-the-academys-own-stripe.md).

The work is in [plan/feature-tutor-self-service-1.md](../../plan/feature-tutor-self-service-1.md).

---

## Context

Tutors want to run more of their own teaching without asking staff. Three needs came up:

1. **Bring in new families.** A tutor meets a parent and wants to send them something that ends in
   a booked weekly class with that tutor.
2. **Add lessons when a learner needs them.** For example, five lessons in the week before an exam.
   Weekly lessons, lesson credit (paid before) and pay after lessons (paid after) must keep working
   exactly as they do, and the family should pay before these lessons when that makes sense.
3. **See what happened.** Tutors, families and staff need clear counts of regular lessons, extra
   lessons, moves and cancellations, each with who caused it.

Most of the parts already exist:

| Need              | What exists                                                                                                                                                                                                                                                                   |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bring in a family | **Tutor codes** (`tutor_booking_codes`, staff-issued, rate-limited) narrow the booking flow to one tutor. **Parent invitation links** (`/r/[code]`) take a new parent through sign-up to `get-started`. Staff **payment requests** hold a booking and send the family a link. |
| Add lessons       | **Extra lessons** (ADR-025): a one-lesson schedule in the classroom, priced and settled like the weekly lessons, booked by the family or by staff.                                                                                                                            |
| Pay before class  | Lesson-credit classrooms reserve credit per lesson. A **catch-up top-up** asks for the rest. **Join coverage** (REQ-021) stops a learner joining an unpaid lesson once the allowance runs out.                                                                                |
| Change a lesson   | Tutors already **move** lessons without approval (ADR-021), **cancel** them, publish **availability**, record **away time** and propose **cancellation terms** (ADR-020).                                                                                                     |
| Count lessons     | `class_schedules`, `tutoring_extra_lessons.booked_by`, `tutoring_lesson_changes` (kind, cancellation, `moved_by`) and session completions hold every fact. Reports count tutor cancellations and no-shows only.                                                               |
| Settings by scope | Automatic offers (ADR-023) pick the most specific rule: classroom, tutor in a subject, tutor, subject, academy.                                                                                                                                                               |

What is missing: tutors can't issue their own invite, can't add lessons, and nothing lets an
academy give these to some tutors and not others. The Tutor role has no role permissions, and the
academy can't edit it, so role permissions can't carry this.

## Decision

### 1. Tutor options are rules by scope, like automatic offers

Each self-service feature is a **tutor option**. Staff publish rows in a new
`tutor_option_rules` table: append-only, effective-dated and in the audit log, shaped like
`tutoring_automatic_offers`. A row has an option, a scope, on or off, and that option's settings.

- **Scopes:** `organization`, `subject`, `tutor`, `tutor_subject`. The most specific row in effect
  wins, and a row that is off turns the option off even when a wider scope has it on. This is the
  same resolver as ADR-023 (`governingOfferRule`), moved to a shared helper both use.
- **The academy sets the default.** The `organization` row is what every tutor inherits. A subject
  row changes it for everyone teaching that subject, a tutor row for one person, and a
  `tutor_subject` row for one person in one subject.
- **New options are off until an academy turns them on.** Each option has a standard setting in
  code, used when no scope has a rule. Options that describe what tutors can already do (moving and
  cancelling lessons) are on by standard, so nothing changes for anyone, including academies created
  later, until staff change it.
- **A scope can be cleared.** A rule with no value hands the decision back to the next wider scope,
  so staff can undo an override without inventing a value for it.
- **The API checks the option on every route** that uses it, for the subject of the classroom
  involved. Screens only hide what the API would refuse.
- **Who edits them:** staff with a new permission, `tutors.options`, held by Owner and Admin by
  default (DEC-01).
- **Where:** Settings → **Tutor options** (a new page beside Payments and Subjects) for the academy and subjects, and a
  **Self-service** tab on each tutor's admin page for that tutor and their subjects. Each option
  shows where its value comes from ("From Maths", "Academy default").

Options in this ADR:

| Option            | What it allows                    | Settings                                                                                                                                                          | Starts as |
| ----------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `invite_families` | Issue their own invitation link   | None. Set for the academy or a tutor, not by subject: a link brings a family to the tutor, not to one subject                                                     | Off       |
| `extra_lessons`   | Propose extra lessons to a family | Most extra lessons a week per learner (default 5), how far ahead (default 60 days), outside published hours allowed (default no), staff must approve (default no) | Off       |
| `move_lessons`    | Move a lesson (ADR-021)           | None; notice and limits stay on the class offering                                                                                                                | On        |
| `cancel_lessons`  | Cancel a lesson as the tutor      | None; the tutor still isn't paid for it                                                                                                                           | On        |

### 2. An invitation is a tutor code sent as a link, and it ends in the normal booking flow

There is no new sign-up or booking workflow.

- **The tutor's own code.** With `invite_families` on, a tutor can issue and revoke **their own**
  tutor code from **Teaching → Invite** (web and mobile). It is the same `tutor_booking_codes` row
  staff issue today, marked `issued_by = 'tutor'`, so it keeps its scoping and revocation. One active
  code per tutor; issuing a new one revokes the old one. The link names no academy, so tutor codes are
  12 characters and unique across academies, which also makes guessing one impractical.
- **Turning the option off** stops the link at once without revoking it; turning it on again brings
  it back. A tutor may always turn off their own link, even with the option off. Staff with
  `tutors.options` see and turn off a tutor's link on the tutor's admin page; staff with `users.view`
  see it.
- **The link.** Each code has a link, `/t/<code>`, built like the parent invitation page:
  - a **new parent** sees the tutor's name and subjects, signs up through `get-started`, and lands in
    **Book a class** with the code already applied;
  - a **signed-in parent** of that academy goes straight to Book a class with the code applied;
  - anyone else sees why it can't be used.

  Book a class already narrows results to the tutor and applies grade, subject and availability
  checks, then holds, quotes and takes payment as usual.

- **Sending it.** The tutor copies the link or uses the browser's share (web), or the phone's share
  sheet (mobile). The app sends no email and draws no QR code:
  - the notification email can only reach people who already have a profile, and doesn't send yet
    (issue #184); creating an account for any typed address would be wrong;
  - a QR code needs a new library, and a phone's share sheet already offers one on most devices.

  So there is no `tutor_invitations` table and no weekly sending limit.

- **Attribution.** The booking hold and enrollment record the code they came through, only when the
  code belongs to the tutor being booked, so reports can count families each tutor brought in. Tutor
  invitations don't earn the parent referral reward. The tutor's Invite tab and the admin page show
  how many families booked through the tutor's links; a report across tutors is later work.

### 3. A tutor proposes extra lessons; the family accepts and pays

Extra lessons a tutor adds are the **ADR-025 extra lessons**, with one step in front: the family
agrees, because each one costs money.

- **Proposing.** With `extra_lessons` on, the tutor opens a one-to-one classroom, picks
  **Add lessons**, and chooses up to the weekly limit of times. Times are offered the way ADR-025
  offers them: from published hours (or any free time when the option allows it), outside the
  classroom's notice, without clashes for the tutor or the learner. The tutor can add a note
  ("Exam prep before 14 March").
- **A proposal holds the times.** It is stored in a new `tutoring_lesson_proposals` table, with one
  row per time. While it waits, those times count as taken, the way booking holds do, so the tutor
  can't be booked into them. A proposal expires after the academy's staff hold time (`staffHoldHours`, used for staff payment requests),
  or sooner if its first lesson would fall inside the notice.
- **The family sees a price before agreeing.** Guardians with billing permission get a notice and
  see the proposal in Billing and in the classroom: dates, price per lesson, total, and what is
  charged today. The family can accept all, accept some, or decline. Accepting books each chosen
  time through the ADR-025 path in one transaction, with `booked_by = 'tutor'`.
- **Payment follows the classroom's payment option**, so neither option changes:
  - **Lesson credit:** if credit covers the lessons, it is reserved at once. If not, the family
    pays the uncovered amount when accepting, on the in-page payment form (ADR-030), and the lessons
    are booked once payment is confirmed (DEC-02). Credit is used only after each lesson takes place,
    as it is today.
  - **Pay after lessons:** nothing is charged when accepting. The lessons are on that month's bill.
    An academy can choose to ask for payment when accepting instead (DEC-03); that payment becomes
    credit, which the month's bill uses first, as REQ-005 already does.
- **Joining is blocked when it makes sense, by the rule that exists.** An accepted lesson is an
  ordinary lesson of the class, so join coverage (REQ-021) applies to it. A lesson-credit lesson
  that is still not covered after its allowance ends can't be joined until it is paid. Tutors and
  staff always join.
- **Staff approval is optional.** When the option says staff must approve, the family is asked only
  after staff approve. Either way, staff with billing permission see every proposal and its outcome.
- **After booking, nothing is special.** Moves, cancellations, late-cancel allowance, completion,
  tutor pay and the monthly-lessons saving treat these lessons as ADR-025 extra lessons.

**As built (Phase 4).** A proposed time holds the tutor and learner with a booking occurrence claim,
the row holds already use, so every occupancy check and the database's no-overlap constraints apply
without new code. The option's settings (weekly limit, look-ahead, staff approval, DEC-03) are stored
on its rules; each setting comes from the most specific rule that sets it. The shortfall is an ordinary
family credit payment; the payment observer settles it and books in one transaction, with the dispatch
sweep as backstop. Three parts are narrower than above: times come from published hours only, the
tutor proposes from **Teaching → Extra lessons** rather than the classroom, and the family answers in
Billing only. There is no reminder before expiry. See
[Extra Lesson Proposals](../operations/extra-lesson-proposals.md).

### 4. One lesson count, read the same way everywhere

A single API reader, **lesson tally**, counts a classroom, learner, family or tutor over a period
from the tables that already hold the facts. Nothing new is stored.

| Group     | Counts                                                                                              |
| --------- | --------------------------------------------------------------------------------------------------- |
| Planned   | Regular (weekly) lessons; extra lessons, split into booked by the family, by the tutor and by staff |
| Moved     | By the tutor; by the family or staff; how many were late moves                                      |
| Cancelled | By the family on time; by the family late (charged, or forgiven by the allowance); by the tutor     |
| Made up   | Make-up lessons and cover-up sessions                                                               |
| Outcome   | Took place; learner absent; tutor absent; didn't happen; being reviewed; waiting for confirmation   |

Planned lessons and outcomes count in the period a lesson now falls in; moves and cancellations
in the period it was first planned for; make-ups and cover-ups when they take place. Closures only
block new bookings and leave no per-lesson record, so they are not counted.

Each number opens the lessons behind it. The same reader feeds:

- **Tutors:** a **Lessons** tab on Teaching (web and mobile), a month per classroom;
- **Families:** a **Lessons** summary per classroom in Billing (web and mobile);
- **Staff:** each tutor's admin page. The sessions report keeps its own counting: it covers every
  finished session, booked or not, and dates changes by when they were made, so reading the tally
  would change its totals.

People only see counts for lessons they can already see: tutors their own classrooms, families
their own children, staff by their report permissions (ADR-022).

### 5. Nothing about money moves outside the ledger

- Every lesson a tutor adds is priced by the existing price calculator, including offers and tax,
  and settled by the existing ledger. Tutor pay is unchanged.
- No proposal, invitation or count writes a charge. Charges are still created only when a lesson
  becomes billable.
- Every proposal, acceptance, decline, expiry and option change is in the audit log (ADR-031), and
  payment steps are in the billing audit as today.

### 6. No feature flag

Tutor options are off for every academy until staff turn them on, which does the job a flag would.
This work falls under the tutoring booking and billing exemption in
[FEATURE_FLAGS.md](../codebase/FEATURE_FLAGS.md).

## Decisions taken

Decided 2026-12-24, as recommended.

| ID     | Question                                                                                 | Decision                                                                                                                                                     |
| ------ | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| DEC-01 | Who edits tutor options?                                                                 | **Decided:** a new `tutors.options` permission, Owner and Admin by default, so it can be given without billing access.                                       |
| DEC-02 | Lesson credit, not enough credit: must the family pay before the lessons are booked?     | **Decided:** yes. The family pays the uncovered amount when accepting. Booking first and relying on the catch-up top-up risks five unpaid lessons in a week. |
| DEC-03 | Pay after lessons: can an academy ask for payment when the family accepts extra lessons? | **Decided:** yes, as a setting on the `extra_lessons` option, off by default. When off, the lessons go on the month's bill.                                  |
| DEC-04 | Should tutors be able to propose a new weekly time too?                                  | **Decided:** later, as its own option, using the existing enrollment-change preview. Not in this ADR.                                                        |

## Phases

| Phase | Builds                                                                                                                                                             | Depends on |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| 1     | `tutor_option_rules`, the shared scope resolver, the `tutors.options` permission, the settings screens, and checks on tutor move and cancel routes (on by default) | —          |
| 2     | Lesson tally: the reader, then Teaching, Billing and the sessions report on web and mobile                                                                         | —          |
| 3     | Invitations: tutor-issued codes, `/t/<code>`, sign-up into Book a class, sharing, attribution (built 2026-12-24)                                                   | 1          |
| 4     | Extra-lesson proposals: propose, hold, accept or decline, payment on acceptance, staff approval, notices (built 2026-12-24)                                        | 1          |

Phase 2 changes no behaviour and can ship first.

## Alternatives considered

| Option                                                     | Why rejected                                                                                                                              |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Give tutors role permissions                               | The Tutor role has none and can't be edited. A role can't differ by subject, and the academy couldn't set different defaults per subject. |
| A new "lesson pack" product with its own price and booking | A second way to price and settle lessons. Extra lessons already reach calendars, reminders, joining, completion, charges and the saving.  |
| Book tutor-added lessons straight away, without the family | Charges a family for lessons they didn't choose, and on lesson credit could leave several unpaid lessons in one week.                     |
| A separate tutor sign-up link and flow                     | Duplicates sign-up and booking. A tutor code already narrows Book a class to one tutor with every check.                                  |
| Store counts in a table                                    | Counts would drift from the lessons they describe. Every fact is already recorded once.                                                   |
| One academy-wide switch per feature                        | Academies want some subjects or some tutors only, which is what scopes give.                                                              |

## Consequences

### Positive

- An academy can let one trusted tutor, one subject, or everyone do more, and change it any time.
- Families booked through a tutor and lessons added by a tutor go through the same quotes, payment,
  credit and join checks as everything else.
- Tutors, families and staff see the same numbers, from one reader.

### Negative / trade-offs

- Proposals add a waiting state: a family that doesn't answer leaves the tutor's times held until the
  academy's staff hold time runs out.
- A tutor's moves and cancellations become switchable. An academy that turns them off has to handle
  those changes through staff.
- Extra lessons stay one-to-one only, as in ADR-025.

### Risks

- **Tutors overloading families.** The weekly limit per learner and the family's acceptance cap this,
  and staff approval is available.
- **Invitations sent at scale.** The app sends nothing itself; a link only leads to the normal
  booking checks. Revocation and the option stop a link at once.
- **Lessons the family accepted but didn't pay for.** DEC-02 removes this for lesson credit; join
  coverage still applies to anything left uncovered.

## References

- `apps/api/src/modules/booking/extra-lessons.service.ts`, `tutor-codes.ts`, `lesson-changes.controller.ts`
- `apps/api/src/modules/billing/automatic-offers.ts` (`governingOfferRule`), `join-coverage.ts`
- `apps/api/src/modules/reports/activity-reports.ts`
- `apps/web/app/(marketing)/r/[code]/` (parent invitation pages), `apps/web/app/(app)/[orgSlug]/book/booking-flow.tsx`
- `supabase/migrations/20261219100000_tutoring_extra_lessons.sql`, `20261207200000_tutoring_lesson_and_enrollment_changes.sql`

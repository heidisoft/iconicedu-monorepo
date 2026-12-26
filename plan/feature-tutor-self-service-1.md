---
goal: Let academies give tutors self-service invites and extra lessons, by subject or tutor, and show everyone clear lesson counts
version: '1.0'
date_created: 2026-12-24
last_updated: 2026-12-24
owner: ICONIC Academy Engineering
status: 'Planned'
tags: [feature, tutors, booking, billing, web, mobile, api]
---

# Introduction

![Status: Planned](https://img.shields.io/badge/status-Planned-blue)

The design and its reasons are in [ADR-032](../docs/decisions/032-tutor-self-service-switched-on-by-scope.md).
This plan tests the design against real situations and lists the work.

**Depends on** tutoring booking and billing, extra lessons (ADR-025) and in-page payments (ADR-030),
all on `feat/tutoring-enrollment-billing` and not yet in `main`. Start each phase's branch from there.

**Progress**

| Phase                     | State            |
| ------------------------- | ---------------- |
| 1. Tutor options          | Built 2026-12-24 |
| 2. Lesson counts          | Built 2026-12-24 |
| 3. Invitations            | Built 2026-12-24 |
| 4. Extra-lesson proposals | Built 2026-12-24 |
| 5. New classes (siblings) | Built 2026-12-24 |

## 1. What works today

| Area                     | Today                                                                                           | Gap                                                    |
| ------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Tutor codes              | Staff issue and revoke them (`POST booking/:orgId/admin/tutors/:id/codes`)                      | A tutor can't issue their own, and there's no link     |
| Parent invitation link   | `/r/[code]` → `get-started`, for new parents only, parent to parent                             | Not tied to a tutor; signed-in parents are turned away |
| Book a class with a code | `booking-flow.tsx` applies a code and narrows to that tutor                                     | Only by typing the code                                |
| Extra lessons            | Family (Billing) and staff (Admin → Billing) book one at a time; `booked_by` is family or staff | Tutors can't add any                                   |
| Moving and cancelling    | Tutors can always do both                                                                       | An academy can't turn them off                         |
| Pay before joining       | Join coverage (REQ-021) on every join route                                                     | None                                                   |
| Lesson counts            | Reports count tutor cancellations and no-shows; earnings count lessons by pay status            | No single count of regular, extra, moved, cancelled    |
| Settings by scope        | Automatic offers: academy, subject, tutor, tutor in subject, classroom                          | Only for offers                                        |

## 2. Real situations

| Situation                                                                 | What should happen                                                                                                                                                 |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The academy turns `extra_lessons` on for Maths only                       | Tutors see **Add lessons** in Maths classrooms only. A tutor teaching Maths and Physics sees it in the Maths ones.                                                 |
| Academy on, but one tutor's row is off                                    | That tutor doesn't see it anywhere, and the API refuses it.                                                                                                        |
| A tutor proposes 5 lessons in exam week; the family has credit for 2      | The family sees 5 lessons, the total, and "Pay $X today". Paying books all 5 and reserves credit for each.                                                         |
| The family accepts 3 of the 5                                             | Only those 3 are priced, paid and booked. The other 2 times are freed at once.                                                                                     |
| The family doesn't answer                                                 | The proposal expires after the staff hold time. The tutor is told and the times are freed.                                                                         |
| The family starts paying, and the proposal expires before payment settles | Payment settled after expiry becomes credit and is shown to the family, the same rule as a late booking checkout (REQ-026).                                        |
| One of the times was taken by another booking while the family was paying | Can't happen: the proposal holds its times. If a hold was lost anyway, booking re-plans in the transaction and refuses that time; the paid amount stays as credit. |
| Pay-after classroom, academy setting off                                  | The family accepts with nothing to pay. The lessons are on that month's bill.                                                                                      |
| Pay-after classroom, academy asks for payment                             | The family pays when accepting; it becomes credit, which the month's bill uses first.                                                                              |
| A lesson-credit extra lesson is still unpaid on the day                   | Join coverage applies as to any lesson: allowed within the allowance, blocked after it, with **Add credit to join**.                                               |
| The academy requires staff approval                                       | Staff with billing permission approve or decline first. The family is asked only after approval.                                                                   |
| The tutor is turned off after proposing                                   | A waiting proposal is withdrawn and the family is told. Lessons already booked stay.                                                                               |
| A tutor shares their invite with a parent who already has an account      | The link opens Book a class with the tutor applied. No new account, no referral reward.                                                                            |
| A parent from another academy opens the link                              | They are told the link is for that academy and can sign up there.                                                                                                  |
| A tutor's code is leaked                                                  | The tutor or staff revoke it; the link stops at once. Codes are 12 characters, so they can't be guessed.                                                           |
| A child account opens the link                                            | Learners never book (SEC-003). They're told to ask a parent.                                                                                                       |
| A group class                                                             | No **Add lessons**, as extra lessons are one-to-one only (ADR-025).                                                                                                |

## 3. Design

### Data

- `tutor_option_rules` (migration, append-only, effective-dated, API-only, like `tutoring_automatic_offers`):
  `org_id`, `option` (`invite_families`, `extra_lessons`, `move_lessons`, `cancel_lessons`), `scope`
  (`organization`, `subject`, `tutor`, `tutor_subject`), `subject_id`, `tutor_profile_id`, `enabled`,
  `settings jsonb` (checked per option), `effective_from`, `created_by_account_id`. Composite org
  foreign keys; a check that each scope has exactly its ids. `enabled` null clears a scope. With no
  rule, each option's standard setting in shared-types applies: on for `move_lessons` and
  `cancel_lessons`, off for the rest.
- `tutor_booking_codes`: add `issued_by` (`staff` or `tutor`) and a partial unique index for one
  active tutor-issued code per tutor.
- `booking_holds` and `tutoring_enrollments`: add `tutor_code_id`, nullable, for attribution.
- `tutoring_lesson_proposals` and `tutoring_lesson_proposal_times`: enrollment, tutor, note, status
  (`awaiting_staff`, `awaiting_family`, `accepted`, `declined`, `expired`, `withdrawn`), expiry,
  payment link; one row per time with its status and, once booked, its `tutoring_extra_lessons` id.
- `tutoring_extra_lessons.booked_by`: allow `tutor`.

### API

- `apps/api/src/lib/scope-rules/` : the most-specific-scope resolver moved out of
  `billing/automatic-offers.ts` (`governingOfferRule`), used by offers and tutor options.
- `apps/api/src/modules/tutor-options/`: `GET`/`POST` rules for staff, and
  `GET booking/:orgId/tutor/options` for a tutor's own resolved options per subject.
  `TutorOptionsService.require(tutor, subject, option)` throws 403 and is called by every route below.
- Tutor routes: `GET/POST/DELETE booking/:orgId/tutor/invite`; staff `GET/DELETE booking/:orgId/admin/tutors/:tutorProfileId/invite`,
  `GET booking/:orgId/tutor/enrollments/:id/extra-lessons/options`,
  `POST booking/:orgId/tutor/enrollments/:id/lesson-proposals`, `DELETE …/lesson-proposals/:id`.
- Family routes: `GET booking/:orgId/families/:familyId/lesson-proposals`,
  `POST …/lesson-proposals/:id/accept` (`{ timeIds, operationKey }`) and `…/decline`.
- Staff routes: `GET booking/:orgId/admin/lesson-proposals`, `POST …/:id/approve` and `…/decline`.
- Public: `GET booking/public/tutor-links/:code` (tutor name, subjects, academy name and slug).
- `GET booking/:orgId/lesson-tally?scope=…&from=…&to=…` returning `LessonTallyVM`.

### Payment on acceptance

Acceptance reuses the booking-checkout pattern (`holds/:holdId/checkout` and
`booking-checkout-settlement.ts`): the proposal is the thing being paid for.

1. Price each chosen time with the classroom's price and offers (`readUpcomingCreditLessons`).
2. **Lesson credit:** uncovered = total − available credit. Zero → book now and reserve. Otherwise
   open an in-page payment (ADR-030) for the uncovered amount as a credit purchase linked to the
   proposal; on settlement, credit it, book the times and reserve credit, in one transaction.
3. **Pay after lessons:** book now, unless the option's `pay_after_upfront` setting is on, in which
   case take the payment first as above and book on settlement.
4. Booking each time calls the ADR-025 booking path (`ExtraLessonsService`, a new `tutorBook` beside
   `staffBook`) inside the same transaction, which re-plans and refuses a time no longer offered.

### Permission

`tutors.options` in shared-types, a **Tutors** area on the roles screen, Owner and Admin by default,
with the update for organizations' own Admin sets that `staff.assign` used.

### Not in this plan

- Tutors proposing a new weekly time (DEC-04).
- Extra lessons in group classes.
- SMS or WhatsApp invitations.

## 4. Implementation

### Phase 1: tutor options (built 2026-12-24)

GOAL: an academy can decide, by subject and tutor, what tutors may do themselves, and nothing changes
until it does.

| Task     | Work                                                                                                                                                                                             |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| TASK-001 | Migration: `tutor_option_rules` and pgTAP tests for scope checks, org isolation and no client access. Tutors keep moving and cancelling through each option's standard setting, not seeded rows. |
| TASK-002 | Move `governingOfferRule` to `lib/scope-rules`, keep offers' tests passing unchanged, and add tests for tutor options (off row overrides, tutor in subject beats tutor).                         |
| TASK-003 | Contracts in `packages/shared-types/src/payloads/tutor-options.ts` (option keys, per-option settings, defaults), the `tutors.options` permission and role defaults.                              |
| TASK-004 | `tutor-options` module: staff read and publish, tutor's own resolved options, `require()`. Audit each change (ADR-031).                                                                          |
| TASK-005 | Call `require()` on tutor move and cancel routes in `lesson-changes.controller.ts`. Hide the buttons on web and mobile when off.                                                                 |
| TASK-006 | Web: Settings → **Tutor options** (academy and subjects) and a **Self-service** tab on the tutor's admin page (tutor and tutor in subject), each showing where a value comes from.               |

**Done when** an existing academy behaves exactly as before, turning `move_lessons` off for one tutor
in one subject makes the API refuse that move, and someone without `tutors.options` can't change a rule.

**How it was built.** `20261227110000_tutor_option_rules.sql` adds the table, gives `tutors.options`
to organizations' own Admin sets where they hold `users.update`, and declares the audit action
`tutor_options.updated`. The "narrowest scope wins" rule moved to
`apps/api/src/lib/scope-rules/most-specific-rule.ts`, which automatic offers now use too.
`apps/api/src/lib/tutor-options/` reads and resolves rules; `requireTutorForEnrollment` in
`lesson-changes.service.ts` checks the option on all four tutor move and cancel routes, and my-lessons
sends `academyHandles`, so the web lesson menu leaves those items out and says who to ask. Mobile has
no tutor move or cancel screen, so nothing changed there. The module is `apps/api/src/modules/tutor-options`
(`GET /tutor-options`, `GET /tutor-options/tutors/:id`, `POST /tutor-options/rules`). Staff with
`users.view` can look; changing needs `tutors.options`. Web: Settings → **Tutor options** and the
**Self-service** tab on a tutor's page share `components/admin/tutor-options-grid.tsx`. Operations:
[tutor-options.md](../docs/operations/tutor-options.md).

### Phase 2: lesson counts (built 2026-12-24)

GOAL: tutors, families and staff see the same numbers. No behaviour changes.

| Task     | Work                                                                                                                                                                                                 |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TASK-007 | `LessonTallyVM` in shared-types and a `lesson-tally` reader over `class_schedules`, `tutoring_extra_lessons`, `tutoring_lesson_changes` and session completions, with database tests for each count. |
| TASK-008 | Access: tutors their own classrooms, guardians their own children, staff by report permissions (ADR-022). Live tests for each.                                                                       |
| TASK-009 | Web: **This month** on Teaching per classroom; a summary per classroom in Billing; each number opens its lessons.                                                                                    |
| TASK-010 | Mobile: the same on the tutor's teaching screen and in Billing.                                                                                                                                      |
| TASK-011 | Staff: the sessions report reads the tally instead of counting on its own; the tutor's admin page shows it. Report totals must match before and after.                                               |

**Done when** a fixture month with every kind of change gives the same numbers on all three screens
and in the report.

**How it was built.** `packages/shared-types/src/vm/lesson-tally.ts` holds the counts, their words
and the counting rules. `apps/api/src/lib/lesson-tally/lesson-tally.ts` counts one booking from facts
and is unit-tested rule by rule; `LessonTallyService` reads the facts and serves
`GET booking/:orgId/lesson-tally?from&to[&tutorProfileId|&familyId]`. Without a filter it counts the
caller's own bookings, the same ones my-lessons shows, each marked `tutor` or `family`; the tutor
filter needs `reports.view` and `reports.tutors`, the family filter `reports.view` and `reports.people`.
`lesson-tally.db.spec.ts` checks the guardian, tutor, staff and outsider views against a real booking.
Web: a **Lessons** tab on Teaching, a **Lessons** card in Billing, and a **Lessons** tab on a tutor's
admin page, all through `components/lessons/lesson-tally-card.tsx`. Mobile: a **Lessons** tab on
Teaching and a **Lessons** section in Billing (`src/components/lessons/lesson-tally-section.tsx`).
Operations: [lesson-counts.md](../docs/operations/lesson-counts.md).

Two changes from the tasks above:

- **The sessions report keeps its own counting.** It counts every finished session in the academy,
  booked or not, and dates changes by when they were made. Reading the tally would change its totals,
  which TASK-011 forbids. The tally is shown on the tutor's admin page instead; aligning the report is a
  separate decision.
- **Closures aren't counted.** An academy closure only blocks new bookings; no lesson records it, so
  there is nothing to count without inventing data.

### Phase 3: invitations (built 2026-12-24, except TASK-017)

GOAL: a tutor sends a link that ends in a booked class with them.

| Task     | Work                                                                                                                                                                                                                                  |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TASK-012 | Migration: `issued_by` and the one-active index on `tutor_booking_codes`, `tutor_code_id` on holds and enrollments, `tutor_invitations`.                                                                                              |
| TASK-013 | Tutor routes to issue, revoke and email, behind `invite_families`, with the weekly limit. The email uses the existing notification email.                                                                                             |
| TASK-014 | Public link lookup and `/t/[code]` on web, built from the `/r/[code]` page and continue route: new parent → `get-started` → Book a class with the code; signed-in parent → Book a class; others → explanation.                        |
| TASK-015 | Book a class reads the code from the link (web and mobile), and the hold and enrollment record it.                                                                                                                                    |
| TASK-016 | Tutor screens: **Invite a family** on Teaching (copy, QR, email) and on mobile (share sheet, email). Staff see a tutor's code and can revoke it.                                                                                      |
| TASK-017 | Mobile app links: `/t/<code>` opens the app when installed. App links aren't set up yet: open pull request #310 (`feature/native-referral-app-links`) adds them for referral links, so build on it or leave this task until it lands. |
| TASK-018 | Reports: families booked through each tutor's invitations.                                                                                                                                                                            |

**Done when** a new parent can go from a tutor's link to a confirmed, paid weekly class, and a revoked
code stops the link at once.

**How it was built.** Migration `20261227120000_tutor_invitation_links.sql` adds `issued_by`, the
indexes for one active tutor code and unique tutor codes, `tutor_code_id` on holds and enrollments,
and the `tutor_link.issued` and `tutor_link.revoked` audit actions. `TutorInvitesService`
(`apps/api/src/modules/booking/tutor-invites.service.ts`) serves the tutor, staff and public routes
in §3; `tutor-codes.ts` refuses a tutor-issued code once `invite_families` is off for that tutor.
The contract is `packages/shared-types/src/payloads/tutor-invites.ts`. Web: `/t/[code]` and its
continue route, which keeps the code in a cookie through sign-up so the first Book a class opens with
it; Book a class reads `?tutor=`; **Teaching → Invite**; the link on the tutor's admin page
(Self-service tab). Mobile: **Teaching → Invite** with the share sheet, and Book a class reads a
`tutor` parameter. `t` is now a reserved workspace address. Operations:
[tutor-invitation-links.md](../docs/operations/tutor-invitation-links.md).

Changes from the tasks above:

- **No email and no QR code** (TASK-013, TASK-016). The notification email only reaches existing
  profiles and doesn't send yet (issue #184); a QR code needs a new library. Tutors share the link
  themselves, so there is no `tutor_invitations` table and no weekly limit.
- **The option is set for the academy or a tutor only.** A link brings a family to a tutor, not to
  one subject.
- **TASK-017 waits** for app links from pull request #310. Until then a link opens the website,
  which works on phones too.
- **TASK-018 is the count on the tutor's Invite tab and admin page.** A report across all tutors is
  later work.

### Phase 4: extra-lesson proposals (built 2026-12-24)

GOAL: a tutor can propose extra lessons; the family accepts and pays before they're booked.

| Task     | Work                                                                                                                                                                                   |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TASK-019 | Migration: proposal tables, `booked_by = 'tutor'`, and proposals counted as taken time in the occupancy reader, with pgTAP tests.                                                      |
| TASK-020 | Tutor options for times: ADR-025's planner with the option's per-week limit, look-ahead, and "outside published hours".                                                                |
| TASK-021 | Propose and withdraw (tutor), approve and decline (staff, when required), with expiry by the staff hold time and a job that expires and frees times.                                   |
| TASK-022 | Accept and decline (family): pricing, payment on acceptance as in §3, settlement that books and reserves in one transaction, and late-payment handling as REQ-026.                     |
| TASK-023 | Notices: family (new proposal, reminder before expiry), tutor (accepted, declined, expired), staff (approval needed). Activity definitions and push copy.                              |
| TASK-024 | Web: **Add lessons** in the tutor's classroom; the proposal card in Billing and the classroom with accept, choose, decline and pay; staff list under Admin → Billing → lesson changes. |
| TASK-025 | Mobile: the same for tutors and families, using the in-page payment page.                                                                                                              |
| TASK-026 | Docs: an operations page for tutor options and proposals, and the billing plan's REQ list updated.                                                                                     |

**Done when** a tutor's 5-lesson proposal can be accepted in part, paid in-page, booked with credit
reserved, joined, completed and charged like any lesson, and an expired or declined proposal leaves no
held time.

**How it was built.** Migration `20261227130000_tutor_lesson_proposals.sql` adds
`tutoring_lesson_proposals` and `tutoring_lesson_proposal_times`, allows `booked_by = 'tutor'`, and
holds each proposed time with a `booking_occurrence_claims` row (`hold_id` is now optional, with
`proposal_time_id` and a check that exactly one is set), so every occupancy reader and the no-overlap
constraints respect it. Triggers free a time's claim when it is released or booked and release the
open times of a proposal that ends; statuses only move forward. The `expire_lesson_proposals` cron
job runs every minute and queues the tutor's notice. `LessonProposalsService`
(`apps/api/src/modules/booking/lesson-proposals.service.ts`) serves the tutor, family and staff
routes; accepted times are booked through `ExtraLessonsService.bookAccepted`, and a shortfall is a
family credit payment (`FamilyBillingService.createLinkedCreditPayment`) settled and booked by the
payment observer, with the dispatch sweep as backstop. The option's settings live on
`tutor_option_rules.settings`. Web: **Teaching → Extra lessons**, the proposal card in Billing, the
settings under **Tutor options**, and **Admin → Billing → Extra lesson proposals**. Mobile: **Teaching
→ Extra lessons** and the proposal card in Billing. Operations:
[extra-lesson-proposals.md](../docs/operations/extra-lesson-proposals.md).

Changes from the tasks above:

- **No "outside published hours" setting** (TASK-020). Times come from the tutor's weekly availability,
  as for families; offering any free time is later work.
- **No reminder before expiry** (TASK-023). The family is told once; the tutor is told when it expires.
- **The tutor proposes from Teaching → Extra lessons**, not the classroom page, and the family answers
  in Billing only (TASK-024, TASK-025). The staff list is its own billing section, not part of lesson
  changes.
- **Narrower settings are API-only.** The screen edits the academy's settings; a subject or tutor rule
  can carry settings through `POST /tutor-options/rules`.
- **An option turned off leaves waiting proposals** to be answered or expire; new ones are refused.
- **Proving in Stripe test mode** (§5) is still to do, as for ADR-030.

### Phase 5: new classes for a family the tutor teaches (built 2026-12-24)

GOAL: a tutor offers a weekly class for a sibling, and the family adds the child and books it in one
flow ([ADR-032](../docs/decisions/032-tutor-self-service-switched-on-by-scope.md) §7).

| Task     | Work                                                                                                                                                                                                                  |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TASK-027 | Migration: `tutoring_class_offers` (family, tutor, subject, grade, weekly time, note, name hint, status, expiry, `hold_id`); claims that name the tutor only; `class_offer_id` on holds and enrollments; pgTAP tests. |
| TASK-028 | The `offer_classes` option, and tutor routes: families they teach, weekly times for a subject and grade (the family slot search), offer, withdraw. Expiry in the proposals cron job.                                  |
| TASK-029 | Family routes: list offers; choose a child (existing or just added) to turn the offer into a guardian booking hold in one transaction; decline. Staff approve and decline when required.                              |
| TASK-030 | Notices: family (offer received), tutor (class booked, declined, expired), staff (approval needed).                                                                                                                   |
| TASK-031 | Web: **Teaching → New class**; the offer card on Home and Billing; Book a class opened from an offer with the tutor, subject and time filled in; staff list beside extra lesson proposals.                            |
| TASK-032 | Mobile: the same, plus **Add a child** inside Book a class (today mobile asks the parent to add the child in settings first).                                                                                         |
| TASK-033 | Docs: operations page, tutor options page, and this plan.                                                                                                                                                             |

**Done when** a tutor can offer Tuesdays 17:00 Maths to a family they teach, the parent adds a new
child from the offer and pays, the class is provisioned like any booking, and an expired or declined
offer frees the tutor's time.

**How it was built.** Migration `20261227140000_tutor_class_offers.sql` adds `tutoring_class_offers`
(one open offer per tutor and family), makes `booking_occurrence_claims.learner_profile_id` optional
for claims with the new `class_offer_id` (each claim has exactly one source: a hold, a proposal time or
an offer), and adds `class_offer_id` to `booking_holds` and `tutoring_enrollments`. Triggers copy the
offer from hold to enrollment, keep statuses moving forward, free an ended offer's claims, and move the
offer to booked, declined or expired when its hold is confirmed, released or expires, queuing the
tutor's notice. `ClassOffersService` (`apps/api/src/modules/booking/class-offers.service.ts`) serves the
tutor, family and staff routes and reuses the family slot search for the tutor's weekly times. Choosing
a child calls `BookingHoldsService.createFromClassOffer`, which releases the offer's claims and makes
the guardian hold in the same transaction, after DEC-07's grade recheck. Web: **Teaching → New class**,
the offer card in Billing, the setting under **Tutor options**, and **Admin → Billing → Tutor offers**
(renamed from Extra lesson proposals; it lists both). Mobile: **Teaching → New class**, the offer card
in Billing with **Add a child** in a sheet, and Book a class opened on a hold, with **Add a child** among
its learners. Operations: [new-class-offers.md](../docs/operations/new-class-offers.md).

Changes from the tasks above:

- **Expiry has its own cron job**, `expire-class-offers`, every minute, rather than the proposals job
  (TASK-028).
- **The family answers in Billing only**, not Home, and choosing a child opens Book a class on the
  hold's checkout instead of a pre-filled search (TASK-031). The time is already held, so there is
  nothing to search.
- **Web's Add a child** opens the existing form in user settings and the offer continues when the child
  is saved; mobile shows the form in a sheet.
- **No reminder before expiry**, as for proposals.

## 5. Dependencies

- Phases 1 and 2 have no dependencies and can be built in either order. Phase 2 changes nothing users
  rely on, so it can ship first.
- Phases 3 and 4 need Phase 1.
- Phase 4 needs in-page payments (ADR-030) proven in Stripe test mode.
- TASK-017 needs app links, from open pull request #310.
- Phase 5 needs Phase 1 (the option) and reuses Phase 3's recording of where a booking came from.

## 6. Decisions

| ID     | Decision (2026-12-24)                                                                               |
| ------ | --------------------------------------------------------------------------------------------------- |
| DEC-01 | A new `tutors.options` permission, Owner and Admin by default.                                      |
| DEC-02 | Lesson credit: the family pays the uncovered amount when accepting, before the lessons are booked.  |
| DEC-03 | Pay after lessons: the academy may ask for payment on acceptance, a setting that is off by default. |
| DEC-04 | Tutors proposing a new weekly time: later, as its own option.                                       |
| DEC-05 | The guardian adds the sibling inside the offer; tutors never create children.                       |
| DEC-06 | An offer holds the tutor's weekly time for the staff hold time, before the child exists.            |
| DEC-07 | The tutor picks the grade; the child's real grade is checked when the hold is made.                 |
| DEC-08 | Offers go only to families the tutor teaches; others use the invitation link.                       |

## 7. Testing

- **pgTAP:** scope checks, one active tutor code, proposal status rules, no client access, org isolation.
- **Unit:** the scope resolver (offers unchanged), option settings validation, acceptance pricing for
  each payment option, the tally's counting rules.
- **Database and live specs:** a tutor refused when an option is off; acceptance with and without
  enough credit; settlement after expiry; a time taken during payment; join coverage on an unpaid extra
  lesson; tally access for tutor, guardian and staff.
- **Web and mobile:** option screens, invitation sharing, the `/t/` page in each signed-in state,
  proposal cards, counts.
- **Regression:** the full billing, booking and lesson-change suites unchanged after Phase 1's migration.

## 8. Risks

- **Phase 1 could refuse a move or cancellation a tutor made yesterday.** With no rules, both options
  follow their standard setting, which is on; tests prove a tutor with no rules is unchanged.
- **Payment and booking out of step.** Booking happens only in the settlement transaction, and a
  failure leaves the money as visible credit (REQ-026), never a silent loss.
- **Counts that disagree with reports.** TASK-011 compares totals before and after the switch.
- **Invitation abuse.** The app sends nothing itself; links are long, revocable, and switched off
  with the option.

## 9. Files most affected

- `supabase/migrations/` (new), `supabase/tests/`
- `packages/shared-types/src/payloads/tutor-options.ts`, `org-access.ts`, `vm/lesson-tally.ts`, `vm/tutoring-booking.ts`
- `apps/api/src/lib/scope-rules/`, `apps/api/src/modules/tutor-options/`
- `apps/api/src/modules/booking/`: `extra-lessons.service.ts`, `lesson-changes.controller.ts`, `tutor-codes.ts`,
  `booking-admin.service.ts`, `booking-occupancy-reader.ts`, `booking-checkout-settlement.ts`
- `apps/api/src/modules/billing/automatic-offers.ts`, `family-billing.controller.ts`
- `apps/api/src/modules/reports/activity-reports.ts`
- Web: `app/(marketing)/t/[code]/`, `app/(app)/[orgSlug]/teaching/`, `billing/`, `book/`,
  `admin/settings/`, `admin/users/[accountId]/`
- Mobile: `app/(app)/teaching/`, `app/(app)/billing/`, app links

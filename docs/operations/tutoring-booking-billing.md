# Tutoring Booking and Billing

Last Updated: 2026-12-06

How self-booked one-to-one tutoring is priced, held, confirmed and billed monthly, and how the family credit ledger keeps money correct. The rules run in `apps/api`. Guardians book and pay on the web and in the mobile app (**Book a class** and **Billing**); mobile opens Stripe pages in the browser. Booking and billing are on for every organization; families can book once the organization publishes billing settings, an offering and prices (below). Taking card payments also needs `enable-payment-providers` and a connected Stripe account.

## What Exists

| Area                                       | Code                                                                                                          | Tables                                                                                                     |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Pricing (tutor rate + academy margin)      | `apps/api/src/modules/billing` (`lesson-price.ts`, `effective-lesson-quote.ts`, `tutoring-pricing-reader.ts`) | `tutoring_pricing_settings`, `tutoring_rate_bounds`                                                        |
| Tenant billing rules and class offerings   | `billing-settings.service.ts`                                                                                 | `org_billing_settings`, `tutoring_class_offerings`                                                         |
| Slot search and tutor codes                | `apps/api/src/modules/booking` (`booking-slots.service.ts`, `tutor-codes.ts`)                                 | `org_closures`, `tutor_booking_codes`, `tutor_booking_code_attempts`                                       |
| Holds and pay-after confirmation           | `booking-holds.service.ts`                                                                                    | `booking_holds`, `booking_occurrence_claims`, `tutoring_enrollments`                                       |
| Shared booking conflict rule               | `booking-conflict-guard.ts`, used by `schedules.service.ts` writers                                           | `booking_occurrence_claims`, `class_schedules`                                                             |
| Classroom from a confirmed booking         | `classroom-provisioning.service.ts`, `classroom-ready-event.ts`                                               | `learning_spaces`, `channels`, members, `class_schedules`; state on `tutoring_enrollments`; `event_outbox` |
| Classroom guardians follow the family      | `classroom-member-sync.service.ts`                                                                            | `family_links` trigger, `tutoring_enrollments.members_sync_*`                                              |
| Existing classrooms into billing           | `classroom-activation.service.ts`                                                                             | `booking_holds`, `tutoring_enrollments` (`staff_activation`), ledger opening credit                        |
| Lesson outcomes posted to the ledger       | `lesson-charges.service.ts`, `lesson-charge-plan.ts`                                                          | `lesson_charges`, ledger use and release postings                                                          |
| Monthly top-ups, bills and credit notes    | `billing-documents.service.ts`, `billing-documents-plan.ts`                                                   | `billing_documents`, `billing_document_lines`                                                              |
| Family payments, saved cards and autopay   | `family-billing.service.ts`                                                                                   | `family_payments`, `family_payment_methods`                                                                |
| Add credit and auto-reload                 | `family-billing.service.ts`, `family-credit-plan.ts`, `family-credit.repository.ts`                           | `family_auto_reload_settings`, `org_billing_settings` credit bounds                                        |
| Refunds of unused credit                   | `credit-refunds.service.ts`, `credit-refund-plan.ts`                                                          | `credit_refund_requests`, `credit_refund_portions`                                                         |
| Pilot metrics                              | `booking-funnel.ts`                                                                                           | PostHog events                                                                                             |
| Family credit ledger                       | `credit-ledger.ts`, `credit-ledger.repository.ts`                                                             | `family_billing_accounts`, `billing_ledger_postings`, `billing_ledger_lines`, `billing_credit_allocations` |
| Billing audit log                          | written in the same transaction as each staff change                                                          | `audit_events` (`billing.*` actions, [audit log](audit-log.md))                                            |
| Payment providers (own Stripe key, manual) | `apps/api/src/modules/payments` (ADR-008); web **Admin → Settings → Payments**                                | `org_payment_providers`, `payment_provider_events`                                                         |
| Lesson-credit checkout and settlement      | `booking-checkout.service.ts`, `booking-checkout-settlement.ts`                                               | `booking_checkout_attempts`, ledger purchase and reservations                                              |

Still not built: tutor away times and the tutor calendar overlay, and phone (MOTO) card payments, which wait for DEP-010. Staff booking tools take learner, subject, family and guardian IDs rather than pickers. Progress is tracked in `plan/feature-tutoring-enrollment-billing-1.md`.

**Experimental notice.** Family Billing and tutor Earnings (web and mobile) and every **Admin →
Billing** page, payouts included, say that billing is still experimental. The words are in
`packages/shared-types/src/shared/billing-notice.ts`; remove that file and the two
`ExperimentalBillingNotice` components when it no longer applies.

## Payment Providers

Each organization chooses how it accepts money (ADR-008). Billing staff manage this under `billing/:orgId/payment-providers`:

| Route                                   | What it does                                                                                                                                                                                        |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /billing/:orgId/payment-providers` | Each provider with status (`not_connected`, `pending`, `active`, `restricted`, `disconnected`, `disabled`), whether the server can use it, its capabilities, and Stripe's outstanding requirements. |
| `POST …/stripe/refresh`                 | Re-reads the account from Stripe with the organization's key.                                                                                                                                       |
| `PUT …/stripe/enabled`                  | Turns Stripe off or back on here, with a reason. The organization keeps its Stripe account.                                                                                                         |
| `PUT …/manual`                          | Turns manual payments (bank transfer, cash, phone) on or off, with the instructions families see.                                                                                                   |

Academies connect Stripe only with their own API key (below; ADR-011, ADR-030). The platform holds no Stripe credentials: Stripe Connect, its onboarding and OAuth routes, the Connect webhook and the `/stripe-connect/callback` page were retired by ADR-030. Any earlier Connect connection is `disconnected`, and the database refuses a new one; staff reconnect with the academy's own key.

Stripe status and payments follow the organization's own webhook at `POST /:orgRef/webhooks/stripe/accounts` (`account.updated`; for payments `checkout.session.completed`, including setup mode for saved cards, and `checkout.session.async_payment_succeeded`; for autopay `payment_intent.succeeded` and `payment_intent.payment_failed`; for refunds `refund.created`, `refund.updated`, `refund.failed` and `charge.refund.updated`). Each event is recorded in `payment_provider_events` and skipped once processed, and the account is re-read from Stripe rather than trusted from the payload. If Stripe stops accepting the key, **Refresh status** marks the provider `disconnected`; staff must connect again.

### Own Stripe API key (ADR-011)

Billing staff choose **Your own Stripe API key** in **Admin → Settings → Payments**. They paste a secret (`sk_`) or restricted (`rk_`) key; restricted keys need write access to Checkout Sessions, Payment Intents, Setup Intents, Payment Methods, Customers, Refunds and Webhook Endpoints, and read access to the account, balance and payouts.

| Route                                                          | What it does                                                                                                                                                                                             |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PUT /billing/:orgId/payment-providers/stripe/api-key`         | `apiKey`, `reason`, and either `webhookUrl` (registered on the account) or `webhookSecret`. Checks the key with Stripe; replaces any earlier key. Optional `publishableKey` (`pk_`) for in-page payments |
| `PUT /billing/:orgId/payment-providers/stripe/publishable-key` | `publishableKey` (`pk_live_` or `pk_test_`, matching the secret key's mode, or `null` to remove) and `reason`. Own-key accounts only; audited                                                            |
| `POST /billing/:orgId/payment-providers/stripe/api-key/remove` | `reason`. Stops card payments, deletes the key and signing secret from Vault, and removes a webhook the API registered                                                                                   |
| `POST /:orgRef/webhooks/stripe/accounts`                       | Webhooks from the organization's own account (`:orgRef` is its URL slug or id), verified with its own signing secret                                                                                     |

The key and signing secret are stored in Supabase Vault; `org_payment_providers` keeps their Vault ids, a masked hint and live/test mode. The web app sends `NEXT_PUBLIC_API_URL` + `/<org slug>/webhooks/stripe/accounts` as the webhook URL. The API registers it only when it is https, not localhost, and the path is this organization's slug or id. Locally, run `stripe listen --forward-to http://127.0.0.1:3001/<org slug>/webhooks/stripe/accounts` and paste the `whsec_` it prints. If an organization changes its slug, staff save the key again so the registered webhook follows.

## Enabling An Organization

1. Sign in as the organization owner. Owners hold every billing permission. To give billing to someone else, open **Admin → Settings → Roles & Permissions → Roles** and add billing permissions to the Admin or Staff set, or to a custom role, and give that role to the person (ADR-014). A role can carry part of billing, such as booking without refunds. Every role change is recorded in the organization audit log.
2. Publish billing settings: `POST /billing/:orgId/settings` with `currency`, `billingTimezone` and an `effectiveFrom` date. Rules you omit use the platform defaults in the migration (20-minute self-service holds, 7 days of new-class notice for tutors, 3-day completion cutoff, 10-day due window, and so on).
3. Publish a class offering: `POST /billing/:orgId/settings/offerings`, either organization-wide or for one `subjectId`, with the lesson duration, the rate's base minutes, default/fallback payment and introductory offer, and the allowed first credit purchases. An offering may set `newClassNoticeDays` to override the organization's notice. The meeting provider is not part of the offering (see step 4).
4. Choose where lessons meet under **Admin → Settings → Classrooms** (`PUT /classroom-defaults/:orgId`, `settings.general`): the providers admins may pick for a classroom, the **default provider** (`daily` or `zoom`, the only ones that create a room on demand) with its mode, and the colour and icon new classrooms start with. Booked classrooms take all of these. The migration copied each organization's provider from its current offering; an organization without one must choose before families can book. Changes are recorded in the organization audit log as `classroom_defaults.updated`.
5. On each tutor's admin profile, publish effective-dated booking terms for every subject they teach. `POST /billing/:orgId/pricing/tutors/:tutorProfileId/booking-terms` sets prepaid lesson credit or postpaid monthly billing plus the introductory offer. Until a tutor-specific version exists, that subject inherits the effective class offering so existing tutors remain bookable.
6. Publish prices: the organization margin (or a family price per hour, ADR-026) under **Admin → Settings → Payments → Family pricing** (ADR-035), and each subject's default rate on its page under **Admin → Settings → Subjects** (both use `POST /billing/:orgId/pricing/defaults`).
7. Optionally add closures (`POST /booking/:orgId/admin/closures`) and tutor codes (`POST /booking/:orgId/admin/tutors/:tutorProfileId/codes`).

Until billing settings, an offering and a default meeting provider exist, slot search returns `not_offered` and nothing is quoted. Every setting is effective-dated: publish a new row to change it, and existing holds and enrollments keep the policy copied onto them.

## Family Flow

When tutoring booking is enabled, web signup opens **Book a class** as soon as the guardian finishes profile and learner setup. Mobile checks the organization through the booking API on completion and opens the same step when an eligible learner and an offering are available. Guardians can choose a subject and time or select **Skip for now** to go to Home. Booking starts on a student: web and mobile select an only child, and none of several until the guardian chooses. After confirmation, **Open classroom** appears as soon as provisioning is ready.

| Step                      | Route                                                                                                         | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Find weekly times         | `GET /booking/:orgId/slots?learnerProfileId&subjectId&weekStart&displayTimezone[&tutorCode][&tutorProfileId]` | Returns `grade_required` when the learner has no grade. `weekStart` is any date: the search covers the 7 days from it in `displayTimezone`. Web and mobile start on today, so a family looking on a Sunday sees Sunday to Saturday rather than the end of a week, and step 7 days at a time; staff booking for a family can pick the start date. When the first 7 days have no times, web and mobile open the first of the next 16 that have some and say which days they skipped; moving to other days by hand stays there. Each slot lists every quoted lesson with its price and a `quoteVersion`. Only first lessons with the tutor's notice, and only tutors within their weekly hours, are offered. |
| Browse by teacher         | `GET /booking/:orgId/tutors?learnerProfileId&subjectId`                                                       | Tutors who teach the subject at the learner's grade and publish one-to-one weekly hours, by name (up to 200). Pass one as `tutorProfileId` to the slot search to see only that tutor's times; a tutor who does not qualify gives no times. A tutor code takes precedence. The web and mobile flows show the choice only when there is more than one tutor.                                                                                                                                                                                                                                                                                                                                                |
| Check a tutor code        | `POST /booking/:orgId/tutor-code`                                                                             | 10 attempts per guardian per 15 minutes; responds 429 beyond that.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Hold a time               | `POST /booking/:orgId/holds`                                                                                  | Send the slot's `quoteVersion` and a client-generated `operationKey`. `409 stale_quote` returns the new quote; `409 slot_taken` means another family won the race.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Confirm pay after lessons | `POST /booking/:orgId/holds/:holdId/accept-pay-after`                                                         | Send `termsVersion` from the hold's `payAfterTerms.version`. Any other value returns `409 terms_changed` with the current terms. `409 notice_too_short` means the first lesson no longer gives the tutor notice; the hold is expired and the family picks again. Charges nothing; accepting again returns the same enrollment.                                                                                                                                                                                                                                                                                                                                                                            |
| Book from credit on hand  | `POST /booking/:orgId/holds/:holdId/confirm-with-credit`                                                      | For a lesson-credit hold whose selected first purchase costs nothing today because the family's credit covers it. Rechecks balances (`409 credit_changed`), notice, then confirms the enrollment (`confirmation_method = 'credit_on_hand'`) and reserves credit for each covered lesson, with no checkout. Checkout refuses a zero amount. Confirming again returns the same enrollment.                                                                                                                                                                                                                                                                                                                  |
| Release                   | `POST /booking/:orgId/holds/:holdId/release`                                                                  | Frees the time immediately. Unreleased holds expire on a one-minute cron job.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

If a selected first purchase needs more eligible lessons than the quote covers, hold creation returns `409 first_purchase_unavailable` with the options that can be priced. The family can retry with one of those options.

If reserving, confirming, or starting checkout for a selected time conflicts, web booking refreshes availability. When the same tutor and weekly time are still offered for a recurring booking, the flow compares the previous and updated lesson dates and per-lesson prices. If the time is gone, the family can choose another slot, check another week, or clear the tutor filter. Choosing a time requests a fresh hold for review.

New first-purchase quotes include the starts of the covered lessons and the first quoted lesson outside each option, when one exists. That lesson is a review hint. Actual top-up amounts and due dates depend on credit and billing rules when the top-up is generated.

Only guardians whose `family_links.permissions_scope` includes `billing`, or is null, can search, hold or confirm. The caller's account must have a guardian profile and can never be the learner's own account, so a learner signed in to the mobile app cannot book or pay, even for themselves. A guardian in several such families must pass `billingFamilyId`.

**Waiting for a currency.** When a parent asked at sign-up to pay in a currency the family can't use
yet, `GET /booking/:orgId/options` returns no `subjects`, the whole catalog as `requestableSubjects`,
and `unavailableCurrency`. Web and mobile then offer class requests only. Slot search, holds and
starting billing for an existing class refuse with `409 family_currency_unavailable`, for staff too.
See Family Currencies below.

### Book or request: one place, in booking

`GET /booking/:orgId/options` lists a subject under `subjects` only when it has an offering and at least one active tutor teaches it with one-to-one weekly hours. The learner's grade is not checked there, so a listed subject can still find no tutor for that grade; the slot search then says so. Every other active catalog subject is listed under `requestableSubjects`. Subject options expose the academy fallback terms only; each returned weekly slot carries the selected tutor's effective payment option, and hold creation resolves and verifies those tutor terms again.

A class is booked **or requested** from Book a class:

- **Subject step:** below the bookable subjects, **Need another subject?** lists `requestableSubjects` plus **Something else**. Choosing one turns the next step into a short request with the student and subject already filled in.
- **No availability:** when the slot search finds nothing open for the next 16 weeks, or the subject is `not_offered`, **Request this class** opens the same request for that subject.
- **Sending** calls `POST /onboarding/class-request` (web through `bookingApi().requestClass`, mobile through `submitClassRequest`). It opens the private Class Requests conversation with staff and books or charges nothing. The web sends the workspace, so the request opens in the org being booked in. `classRequestSubjectFields` (shared types) sends a standard subject by name and any other catalog subject as **Other** with its name; the endpoint accepts the org's catalog, the standard list and **Other** (ADR-038 phase 3d).
- **Elsewhere:** every Explore Classes entry point (web sidebar, a child's learning space, the home dashboard; mobile Home suggestions, the family actions tile and **Explore More Classes**) opens Book a class for parents. Students and other roles have no request entry. The mobile Explore Classes sheet is gone. The web request dialog in `ClassRequestAction` is unreachable for families, because the booking provider in the org layout always wraps it, and is due for removal.

### Times by day (ADR-042 §7)

Booking, extra lessons and rescheduling, on web and mobile, show seven days from today. Picking a day
shows its times in morning, afternoon and evening groups, then late night (22:00 to 05:00). When
booking finds nothing in the seven days it offers **Request this class**, with **Next opening** beside
it. The grouping is `daysOfTimes` in `packages/utils/src/day-times.ts`, shared by both apps.

### Extra lessons (ADR-025)

A guardian who manages billing can book one more lesson on a weekly class from the classroom's **Sessions** tab, on web and mobile ([ADR-041](../decisions/041-lessons-change-in-the-classroom-and-a-plain-billing-page.md)).

| Step        | Route                                                                                    | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| List times  | `GET /booking/:orgId/families/:familyId/enrollments/:enrollmentId/extra-lessons/options` | Whole hours in the tutor's weekly availability over the next 28 days, from the classroom's move notice and before a recorded withdrawal, without clashes for the tutor or learner and outside a scheduled pause (a later resume ends one early). `unavailable` is `not_active`, `no_tutor_hours` or `paused` (a pause covers every open time) when nothing can be booked. Carries `monthlyOffer` when a monthly-lessons saving applies. |
| Book a time | `POST /booking/:orgId/families/:familyId/enrollments/:enrollmentId/extra-lessons`        | `{ startAt, operationKey }`. Re-plans inside the transaction; a time no longer offered is a 409. A reused key returns the first result.                                                                                                                                                                                                                                                                                                 |

Billing staff can book one for the family from **Admin → Billing → lesson changes → Book an extra lesson** (`billing.operate`):

| Step        | Route                                                                       | Notes                                                                                                                                                                                      |
| ----------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| List times  | `GET /booking/:orgId/admin/enrollments/:enrollmentId/extra-lessons/options` | The same times, but from an hour ahead rather than the family's move notice.                                                                                                               |
| Book a time | `POST /booking/:orgId/admin/enrollments/:enrollmentId/extra-lessons`        | `{ startAt, operationKey, reason }`. The reason goes in the audit log. The family's billing guardians get `billing.extra_lesson.added`, and the tutor's notice says the academy booked it. |

Booking adds a one-lesson `class_session` schedule to the classroom (copied from the weekly schedule, with its participants) and a `tutoring_extra_lessons` row. With lesson credit, the lesson's price is reserved when credit covers it (`reservedMinor`); otherwise `toPayMinor` is the price and the daily catch-up top-up asks for it. Pay-after lessons are billed with the month. The lesson counts toward the monthly-lessons saving, and the tutor gets a `billing.extra_lesson.booked` notice. Skips and moves work as for weekly lessons.

A tutor can also propose extra lessons for the family to accept (`booked_by = 'tutor'`): see [Extra Lesson Proposals](extra-lesson-proposals.md). A tutor can offer a new weekly class to a family they teach, which the family turns into an ordinary booking hold for a child they choose or add: see [New Class Offers](new-class-offers.md).

### Tutor notice and weekly hours

- **Notice (TASK-040):** a new class's first lesson must be at least `new_class_notice_days` away (organization default 7, offering override), counted in calendar days in the tutor's timezone. With 7 days, a booking made on a Monday starts the following Monday at the earliest, tutor-local. Slot search and hold creation check it. Confirmation checks it again against the policy stored with the hold, so a slow confirmation cannot shorten the notice. The offering's old `min_notice_hours` is no longer read.
- **Weekly hours:** a tutor's `educator_availabilities.weekly_commitment` is the most they teach in a tutor-local week (Monday to Sunday). It counts their class lessons and lessons held for other families, but not away blocks. A slot is offered and held only if every week it touches stays within the commitment. A commitment of 0 means the tutor hasn't set one, and nothing is capped.

### Pay-after terms

Each pay-after hold carries `payAfterTerms`: the terms document version (`PAY_AFTER_TERMS_DOCUMENT_VERSION` in `booking-quote.ts`), the cancellation and billing rules from the policy snapshot, and the first-bill estimate. Its `version` is a hash of all of them, stored with the hold's quote. The enrollment records the version the family accepted, so it always names terms the family was actually shown. Bump the document version whenever the terms wording changes.

### Confirmed bookings become classrooms

Once the classroom is ready, the web and mobile booking screens open it straight away. Its channel starts with a welcome message from the tutor naming the learner, the subject and what happens next (`classroom-welcome.ts`); the message has a stable id, so a retried provisioning never posts it twice.

Confirmation creates the enrollment, then provisions a one-to-one classroom: a learning space and its channel, with the meeting provider and mode copied onto the enrollment at booking (or, for older enrollments without one, the organization's default under Settings → Classrooms) as its live session, and the default colour and icon; the tutor, the learner and every guardian linked to the learner in the billing family as members (the paying guardian first, acting as the schedule's author); and a weekly schedule at the booked family-local time. The selected weekday, wall-clock time, and IANA timezone are captured in the hold and included in the quoted slot identity. They become the classroom recurrence source of truth, so the family keeps the selected local time through daylight-saving changes. Each generated occurrence is converted to the tutor's timezone and must still fit the tutor's availability; the tutor's local lesson time may therefore shift when the two regions change clocks on different dates. Legacy holds without family recurrence fields continue to use their tutor-local recurrence. Lessons skipped for a closure become recurrence exceptions. Every row's id is derived from the enrollment, so a retry finishes a partly created classroom instead of duplicating it.

The hold's claims stay active until the classroom's schedule exists, then they are released, so the time is never free in between. The transaction that marks the enrollment provisioned also writes a versioned `classroom_ready` event to `event_outbox` (see [ADR-007](../decisions/007-booked-classroom-provisioning.md)). The event pipeline turns it into the `class.schedule.created` notification, so the tutor and every guardian hear about the classroom and its first lesson once, in their own timezone, and only when it is ready. The hold response's `classroom` is `{ status: 'ready', classroomId }` once provisioning succeeds and `setting_up` until then. Reading the hold (`GET /booking/:orgId/holds/:holdId`) never writes; it only reports the classroom's state.

Provisioning is a leased work queue, like the other dispatch workers:

- Confirmation makes one attempt straight away. It claims that enrollment with `claim_classroom_provisioning` in single mode, so it never overlaps a worker already on it.
- A failed attempt records `provisioning_attempts` and `last_provisioning_error` and sets `provisioning_next_attempt_at` with backoff: 1, 2, 4 … minutes, capped at an hour. A classroom that keeps failing stays queued at the cap.
- The `edge-function-classroom-provisioning-dispatch` cron job calls the `classroom-provisioning-dispatch` Edge Function every minute. It posts to `POST /internal/classroom-provisioning/dispatch` with `INTERNAL_EVENTS_TOKEN`, and apps/api claims due enrollments (`FOR UPDATE SKIP LOCKED`, a lease of `CLASSROOM_PROVISIONING_DISPATCH_LEASE_SECONDS`, default 300) up to `CLASSROOM_PROVISIONING_DISPATCH_LIMIT` (default 20). A worker that dies leaves a lease that expires and is claimed again.
- Staff list classrooms still setting up with `GET /booking/:orgId/admin/enrollments/provisioning` and retry one at once, ignoring its backoff, with `POST /booking/:orgId/admin/enrollments/:enrollmentId/provision`. It returns `{ classroom, attempts, lastError }`.

### Classroom guardians follow the family

When a guardian is linked to or unlinked from the learner in the billing family, a trigger on `family_links` sets `members_sync_requested_at` on the enrollment. Each dispatch run then claims those enrollments (`claim_enrollment_member_sync`, its own lease). It adds newly linked guardians to the classroom, its channel and its schedules, and removes guardians who are no longer linked. New schedule participants get lesson reminders through the existing reconciliation triggers. Only guardian members are managed: the tutor, the learner and members staff added in other roles are left alone. A sync that fails keeps its request and is retried when its lease expires. The dispatch response reports it under `memberSync`.

## Existing Classrooms Into Billing (TASK-041)

Classrooms created before booking existed are moved onto monthly billing one at a time by billing staff:

1. **Dry run:** `GET /booking/:orgId/admin/classroom-activation/dry-run` lists active classrooms that no booking created and that aren't yet enrolled in billing. For each it shows:
   - the learner, tutor and catalog subject;
   - the families that could pay;
   - the currency and default payment option;
   - the proposed billing start (the next 1st of the month in the billing timezone);
   - one lesson's family price and tutor pay.

   It also lists every issue staff must resolve first: `several_tutors`, `no_learner`, `no_tutor`, `no_billing_family`, `multiple_billing_families`, `no_schedule`, `subject_not_in_catalog`, `not_offered` or `no_rate`. It writes nothing.

2. **Shadow check:** `GET …/classroom-activation/:learningSpaceId/projection?month=YYYY-MM[&paymentOption]` prices every lesson the classroom's real schedule has in that month at the rates in effect. It returns the total, any unpriced lessons, and when the first top-up or bill would be issued and fall due. It writes nothing. Compare it with what the family pays today.
3. **Activate:** `POST …/classroom-activation/:learningSpaceId/activate` with:
   - `billingFamilyId`;
   - optionally `paymentOption` and `billingStartDate` (lessons before it are never charged; a date before today is covered below);
   - for pay-after, `payingGuardianAccountId` (a guardian with billing permission in that family) and `termsVersion`;
   - optionally `openingCreditMinor` with its `openingCreditReference`, for unused legacy credit;
   - `legacyCollectionClosed: true`;
   - a `reason`.

   It records a staff-confirmed booking and an enrollment (`confirmation_method = 'staff_activation'`) for the classroom as it is, with no new schedule. Guardian sync only adds guardians to an activated classroom; guardians staff added before billing are never removed automatically. It posts any opening credit as paid credit and writes a `classroom_billing_activated` audit event, all in one transaction. The classroom then drops out of the dry run, so activating twice returns 404; two staff racing get `409 already_activated`. A classroom with an issue other than several billing families gets a 409 whose message names each issue, and **Activate…** is disabled for it in the list.

Legacy balances and payment links live outside the app. Staff must close them first and confirm it with `legacyCollectionClosed`, or the family could be charged twice.

### Starting from a past date (ADR-045)

`billingStartDate` can be up to three months ago, to bill lessons already taught in the app. Then:

- `regularBillingFrom` (today or later, the next 1st by default) is when the class begins its own
  payment option. Lessons before it are **past lessons**, stored as `regular_billing_from` and
  `past_lessons_payment` on the enrollment. Both are null for a class without past lessons.
- `pastLessonsPayment` says how they are paid. `bill` puts them on a lessons bill, even in a
  pay-before class. `credit` uses the family's unused credit, and is refused when that is less than
  the lessons cost, counting those not confirmed yet. A lesson confirmed after the credit ran out
  goes on the next bill, never into money owed at the door.
- A group class starts every student together: the others go in `classmates`, each with their own
  payer, plan and credit.

**Check first.** `POST …/classroom-activation/:learningSpaceId/past-lessons` lists each lesson with
its status, price and tutor pay, the totals, and the bill they go on. It does the real work in a
transaction and rolls it back, so it saves nothing. Activation is refused while it reports a blocker:

| Blocker        | Fix                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------ |
| `no_price`     | Publish a price and tutor rate that start on or before the lesson                                |
| `other_tutor`  | Start from a later date: another tutor confirmed the lesson, and the class's tutor would be paid |
| `credit_short` | Enter what the family paid, or choose `bill`                                                     |
| `payment_link` | Choose `credit`, or send `pastPaymentsReviewed` once the recorded payment was for something else |

Lessons nobody confirmed, and ones on hold, are not blockers and are not charged until settled.
Settle them under **Admin → Attendance** first if you can.

**What happens next.** The lesson sweep charges past lessons within minutes, 50 at a time. The monthly
run skips the family until none is left, so no bill misses a lesson and no top-up takes their credit.
A bill with past lessons carries the `past_lessons` flag and always waits for someone with
`billing.close`, even when the academy sends bills automatically.

**Already activated?** While nothing has been charged, `POST …/earlier-lessons` moves the first day
back with the same check (**Bring in earlier lessons** in the list).

**Before starting:** set the month's exchange rate if a family or tutor uses another currency. If
tutors were already paid outside the app, approve their month and record that payment with its real
date and reference; send no new money.

### Group classes (ADR-042 §4)

From today on, a group class is activated one student at a time, each with their own family, payment option, start
date and credit, and is then billed per enrollment like any other. Pay set for the class is split
evenly between the students in billing on the lesson's date. Families and tutors can't reschedule,
cancel or add lessons in a class with more than one student in billing; staff changes apply to the
session for every student. Withdrawing a student ends their billing and leaves them on the class
roster until staff take them off.

## Legacy Payment Link Payments And Lesson Credit History (TASK-042, TASK-008)

Before monthly billing, families paid through Stripe Payment Links that staff sent. Billing staff record those payments under **Admin → Billing → Legacy payment links**, next to **Classroom activation**. Recording money that was already received never creates a Stripe charge.

- **One payment, one record.** A payment is identified by the Stripe account it was paid to and its transaction id (`pi_`, `ch_` or `cs_`). A reusable Payment Link URL can take several payments, so it is kept only as a reference. Manual entry, a CSV import and retries record a payment once (`legacy_stripe_payments` is unique on organization, account and transaction id, and append-only). A payment the app already received through its own checkout is refused.
- **Verification.** When the payment was made to the organization's connected Stripe account, `POST /billing/:orgId/legacy-payments/lookup` prefills the amount, refunds, currency and date from Stripe, and recording uses Stripe's figures (`stripe_verified`). For an older account the app can't read, staff enter the details. With source evidence the record is `staff_reviewed`; without it the record is `unverified` and can only be history.
- **Allocation.** `POST /billing/:orgId/legacy-payments` takes `allocation`:
  - `bill`: pays what an issued bill or top-up still owes, and the rest stays as credit. A paid top-up reserves its lessons, as in settlement.
  - `credit`: `creditMinor` is the unused part (all of it by default), and the rest is history.
  - `history`: nothing becomes spendable.

  Refunds are netted first. Only the verified, unrefunded, unused part becomes spendable credit. It is posted as a `family_payments` row with `origin = 'legacy_link'`, settled at once with its purchase posting (and a bill posting paid from that purchase), so balances, bills and the family's payment list read it like any other payment. If `coveredUntil` is before the classroom's billing start date, the payment can only be history: lessons before billing started never get new charges or credit. Each record writes a `legacy_payment_recorded` audit event with the actor, split, verification and import source.

- **CSV dry run and import.** `POST /billing/:orgId/legacy-payments/import` with `{ csv, fileName, apply }`. Columns: `family_id` or `guardian_email`, `classroom_id`, `stripe_account`, `transaction_id`, `payment_link`, `amount`, `currency`, `refunded`, `paid_on`, `allocation`, `bill_document_id`, `credit_amount`, `covered_until` and `evidence`; amounts are in major units. Each row goes through the single-entry rules and is previewed as one of:
  - `ready`;
  - `partial` (part is history or refunded);
  - `refunded`;
  - `duplicate` (already recorded, or earlier in the file);
  - `currency_mismatch` (against the classroom's or bill's currency, or Stripe's);
  - `unresolved` (no such family in this organization, a guardian email that matches several families, an unknown classroom or bill, or not found at Stripe);
  - `invalid`.

  The dry run writes nothing. Applying records only `ready`, `partial` and `refunded` rows under one import batch id, so rerunning a file records nothing new. A file can have at most 500 rows.

- **Corrections.** Records can't be edited. Correct a mistake with a staff ledger adjustment or a refund, which carry their own audit trail. Voiding a record is not built yet (see Known Limits).
- **Webhook replay.** A Payment Link's `checkout.session.completed` names no app payment, so it is ignored by the family and booking checkout handlers and never records the payment twice.
- **Credit history per lesson.** `GET /billing/:orgId/families/:familyId/credit-history[?currency=]` for guardians with billing permission (and `GET /billing/:orgId/legacy-payments/families/:familyId/credit-history` for staff) returns the family's legacy payments and, for up to 100 recent lessons, what paid each one:
  - a lesson-credit lesson is traced through the ledger allocations of its use, net of any reversal, to a payment, a legacy payment, carried-over opening credit, promotional credit or a staff adjustment;
  - a pay-after lesson is traced to the bill that charged it.

  Web and mobile **Billing** show it under **History → Lessons paid**, with **Earlier payment link payments** below the lessons.

## Lesson Outcomes On The Ledger (TASK-005)

Each dispatch run (`lessonOutcomes` in its response) evaluates enrolled lessons whose completion records or staff resolutions changed, or whose undo window just closed. For lesson credit, a billable lesson uses its reserved credit, and a lesson that isn't billable releases it. For pay-after, the lesson's charge is recorded for the next bill. Every write is keyed by lesson and outcome version, so evaluating a lesson twice posts once, and a changed outcome adds a new charge version rather than editing the old one. Lessons that need a decision appear at `GET /billing/:orgId/lesson-outcomes/attention`, and staff record one with `POST /billing/:orgId/lesson-outcomes/resolutions`.

## Monthly Top-Ups And Bills (TASK-009, TASK-010)

The dispatch worker runs the monthly job at most every 15 minutes (`billingDocuments` in its response). Each document has a generation key, so extra runs create nothing new. For each organization, on its billing-timezone date:

- **Credit top-up:** issued `noticeWindowDays` before the 1st, for next month's lesson-credit lessons less the credit already on hand. It is never issued when credit covers the whole month. Once fully paid, its share of the payment reserves those lessons.
- **Catch-up top-up:** issued during the month when reserved credit runs out for lessons still to come.

The top-up keeps about a month of scheduled lessons paid ahead. Because it is worked out from the lessons actually scheduled, it follows the family's weekly classes: more classes make the next top-up larger, fewer make it smaller or skip it. Each line says what it pays for, for example "Ana: 4 lessons scheduled in January 2027, paid a month ahead" or "Ana: 1 lesson in December 2026 not yet covered by your credit" (`topUpLineDescription`). The top-up notice says the same, and the web and mobile **Billing** screens show the shared `LESSON_CREDIT_EXPLAINER` to any family with a lesson-credit classroom.

Booking and family Billing show the family's credit protections. A lesson-credit booking hold includes independently versioned terms with the effective cancellation cutoff, the non-expiry rule, and the paid-versus-promotional refund rules. Billing labels paid available credit as the refundable ceiling, labels promotional credit as non-refundable, and may estimate how many lessons the combined available balance covers from current lesson prices. The estimate is informational because subject rates can differ. Mobile links refund requests to the existing web Billing flow.

- **Lessons bill:** issued `completionCutoffDays` into the month for last month's billable pay-after lessons. Lessons whose outcome changed after billing appear as adjustment lines. Available credit is applied first. When the adjustments are larger than the new charges, the document becomes a credit note and its amount becomes paid credit.

Voiding a document releases its generation key, so the next run rebuilds it from current data (for example after staff fix a lesson outcome). Documents get gapless numbers per organization when issued. When the organization's `monthEndReview` is `staff_review`, bills wait as drafts for staff to issue; with `auto_send` they are issued at once. Staff routes are under `billing/:orgId/documents`:

| Route                                                       | What it does                                                                                                                                           |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /`, `GET /:documentId`                                 | Lists documents (filter by `status` or `familyId`) or shows one with its lines                                                                         |
| `POST /run`                                                 | Runs the monthly job for this organization now                                                                                                         |
| `POST /issue`                                               | Issues the listed drafts; ids already issued or voided are returned as `skipped`                                                                       |
| `POST /:documentId/void`                                    | Voids a draft or an issued document no payment was applied to, with a reason; any credit it applied is given back. Issued credit notes can't be voided |
| `GET /families/:familyId`, `POST /families/:familyId/quote` | A family's billing summary and a priced payment, as the family sees them                                                                               |
| `POST /families/:familyId/payments`                         | Records a payment received outside Stripe (bank transfer, cash) and applies it like any other                                                          |

## Family Payments, Saved Cards And Autopay (TASK-011, TASK-013)

In **Admin → Billing → Bills and top-ups**, billing staff can select **Mark payment received** on an issued item and enter the external transaction reference. This records the full outstanding amount already received through a bank transfer, cash, or another provider. The API checks the current allocation and rejects references already recorded on the same billing account. No new provider charge is created.

Guardians with billing permission use `billing/:orgId/families/:familyId/billing` (the web **Billing** page; `GET /billing/:orgId/my-families` lists the families they can pay for):

| Route                        | What it does                                                                                                                                                                   |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /`                      | Balance, open items (issued documents and amounts owed for lessons), document and payment history, classrooms, saved card and autopay state                                    |
| `GET /documents/:documentId` | One issued document with its lines; drafts are never shown to families                                                                                                         |
| `POST /quote`                | Prices `payAll` or chosen `itemIds` on the server and returns a `quoteVersion`                                                                                                 |
| `POST /payments`             | Opens Stripe Checkout for that quote. A changed total returns `409 stale_quote`. A repeated click with the same quote reuses the open page; unpaid pages expire after 24 hours |
| `POST /card`                 | Opens Stripe Checkout in setup mode to save a card; nothing is charged. Optional `autopayConsentText` and `autoReload` turn those on once the card is saved                    |
| `PUT /autopay`               | Turns autopay on or off. Turning it on needs the exact `AUTOPAY_CONSENT_TEXT`, which is stored; other text returns `400 autopay_consent_changed`                               |
| `DELETE /card/:methodId`     | Removes the saved card and turns autopay off                                                                                                                                   |
| `POST /credit`               | Adds credit now: `amountMinor` within the organization's top-up bounds, paid through Stripe Checkout as one `credit` item. A repeat for the same amount reuses the open page   |
| `PUT /auto-reload`           | Turns auto-reload on (`thresholdMinor`, `reloadMinor`, `weeklyCapMinor` and the consent text for those amounts) or off                                                         |

When the family has an active saved card on the organization's Stripe account, booking checkout opens with that card's customer and offers the card again (`saved_payment_method_options` includes cards saved with limited redisplay), so they don't type it again. Checkout still handles any card authentication; nothing is charged off-session at booking time. Issued top-ups and bills use autopay as above.

A paid payment is first posted as a credit purchase. Settlement then applies it to the chosen items in quote order: owed lessons and bills take credit as `applied_to_bill`, and a top-up's share stays as credit. Anything left over, because an item was paid or voided meanwhile, stays with the family as credit. A bill is always paid from the payment that paid it, so a later refund of unused credit never returns money that paid a bill (CON-004). Settlement is idempotent and retried by the dispatch worker (`familyPayments` in its response).

**Payment exceptions.** `GET /billing/:orgId/family-payments/exceptions` (billing staff) lists paid payments with `settlement_failed`, `unapplied_remainder` (money left as credit, for example a bill paid twice) or `lessons_not_reserved` (a paid top-up whose netted credit was spent before payment). `POST …/:paymentId/settle` retries settlement now. `POST …/:paymentId/reconcile` with a `note` records what staff did, writes an audit event and removes the payment from the list; a payment not yet on the ledger can't be reconciled.

**Autopay** charges the saved card, off-session, for every open item due by today's date in the billing timezone. It charges an account at most once every 20 hours. After 3 failed attempts since consent or the last successful payment it pauses until the guardian consents again.

**Asking for a card while booking.** When a guardian creates or opens a held time, the hold's `cardOffer` (`booking-card-offer.ts`) says whether the family has a card that this organization's Stripe account can charge and whether autopay is on. It is `null` when card payments are off, and booking then asks for nothing. Web and mobile booking use it the same way:

- **Nothing to pay today** (pay-after, with or without free trial lessons, or credit that covers the booking) and no card: booking asks for a card and says the family won't be charged today and that free trial lessons aren't charged. **Add card and book** confirms the booking first, then opens the Stripe card page, so leaving that page never loses the class. **Book without a card** is always available.
- **Autopay**, **auto-reload** (only where lessons are paid from credit) and, when paying, **Save this card** are checkboxes that start ticked (`CHECKOUT_CARD_DEFAULTS`). Each shows its full terms beside it, and unticking it is enough to say no. Both automatic payments need the card, so unticking **Save this card** unticks them. Only what isn't already on is offered. Auto-reload amounts come from `cardOffer.autoReload`, which counts the class being booked.
- **Paying now** (`POST /booking/:orgId/holds/:holdId/checkout` with `saveCard`, `autopayConsentText` or `autoReload`): the same payment saves the card (`setup_future_usage: off_session`). That page takes cards only (no Link) and has Adaptive Pricing off.
- **A card already saved, nothing to pay:** what is left ticked is turned on for that card after the booking is confirmed.

**The same choices on Billing.** Paying a bill and adding credit on web and mobile **Billing** offer them too, above the pay button (auto-reload only with credit). `POST .../payments` and `POST .../credit` take the same fields. A pay button that isn't beside the terms (a linked classroom's) sends none of them. Changing a choice after the payment page opened replaces that page. Paying for a tutor's proposed lessons doesn't offer them.

Consent is stored on the `pending` card row (`pending_auto_reload` for auto-reload) and takes effect only when Stripe's webhook activates the card (`autopay_enabled` and `auto_reload_enabled` audit events). Autopay reads `active` cards only. A card saved on its own removes the previous one and its autopay consent. A card saved while paying keeps autopay on if it already was, because checkout didn't ask about it. If the card can't be saved after a payment, the payment still settles and the event is retried.

**Auto-reload accepted while paying or booking waits 7 days** (`CHECKOUT_AUTO_RELOAD_WAIT_DAYS`, `family_auto_reload_settings.first_charge_after`) before its first charge. A new booking sets its credit aside for its lessons at once, so available credit is usually below the threshold straight away and the family would otherwise be charged again minutes after paying. Turning it on in Billing itself still charges as soon as credit is low.

The web **Billing** page shows autopay, auto-reload and the saved card together in **Automatic payments**, with what autopay charges next (`nextAutopayCharge` in shared types, for wording only). Mobile **Billing** does the same in **How you pay**, including saving, changing and removing the card. Its switches show what is on now: turning one on opens its terms first, and without a saved card it saves one first. Saving a card turns nothing on by itself.

**Billing screen (mobile).** It uses the web page's cards and wording: what is due (or that nothing is), **Lesson credit** with the amounts to add, the family's classes, **How you pay**, and **History** last. How credit works opens on request. Refunds and statements open on the web.

**Add credit and auto-reload.** Families can add credit any time, like a prepaid balance, on the web and mobile **Billing** pages. Lessons draw on credit as before, so a month-end top-up is only issued for what credit doesn't cover. `GET /` returns `creditLimits`: the organization's bounds, what the family's active weekly classrooms cost per week, quick amounts (about 2, 4 and 8 weeks of lessons), and suggested auto-reload amounts (reload about 4 weeks of lessons when credit drops below about one week, with a weekly maximum of two reloads). It also returns `autoReload` with the family's settings, `spentThisWeekMinor`, and a `holdReason` (`paused`, `weekly_cap`, `outside_limits`, `no_card`) when auto-reload is on but won't charge.

Auto-reload (`family_auto_reload_settings`, payment origin `auto_reload`) runs in the dispatch worker sweep after autopay. When available credit (paid plus promotional) is below the family's threshold, it charges the saved card off-session for the reload amount and settles it as credit. Guard rails in `family-credit-plan.ts`:

- The reload amount must be within the organization's top-up bounds. The weekly maximum must cover one reload and be no higher than the organization's ceiling. A ceiling lowered later applies at once.
- A reload is skipped if it would take auto-reload charges in the last 7 days (open or paid) past the lower of the family's weekly maximum and the organization's ceiling. A partial reload is never charged.
- One charge is in flight at a time, and at most the organization's reloads-a-day (1 to 5) run in any 24 hours, failed attempts included.
- After 3 failed charges since consent, the card being saved, or the last successful reload, it pauses until the guardian turns it on again or saves a new card.
- Turning it on needs an active saved card and the exact `autoReloadConsentText` for the submitted amounts. The API rebuilds the text and refuses a mismatch, so the stored consent always names the charged amounts. Changes are audited as `auto_reload_enabled` or `auto_reload_disabled`, and removing the card turns auto-reload off.
- Every successful reload sends the normal payment receipt (`billing.payment.received`) and every failure sends the payment-failed notice.

Staff set the bounds under **Admin → Settings → Payments → Billing rules**: smallest and largest top-up, highest weekly auto-reload maximum, and auto-reloads a day. The defaults are 10.00, 1,000.00, 2,000.00 and 1 in the billing currency.

**No platform fee (ADR-030).** The platform takes no fee on family payments, saved-card charges or refunds. `org_payment_providers.application_fee_basis_points` is kept for history and a check constraint allows only 0. `application_fee_minor` on past checkouts and payments keeps the fees already taken.

**In-page payments (ADR-030).** The booking checkout (`POST /booking/:orgId/holds/:holdId/checkout`), family payment (`POST .../payments`), top-up (`POST .../credit`) and card setup (`POST .../card`) routes accept an optional `ui`: `in_page` or `hosted` (default). They return a `CheckoutStartVM`. That is `{ kind: 'redirect', url }` for Stripe's hosted page, or `{ kind: 'in_page', sessionId, clientSecret, publishableKey, stripeAccount }` for a `ui_mode: 'elements'` Checkout Session the web form mounts. `stripeAccount` is always null: the form loads with the academy's own publishable key. The API answers `redirect` when the form can't load, because no publishable key is saved yet. A repeated request returns the open session if it was made for the same page, and otherwise closes it and makes a new one. Both pages settle through the same webhooks. A page waiting on an in-page payment reads `GET /billing/:orgId/checkouts/:sessionId`. It returns `{ kind: 'booking' | 'payment' | 'card', state: 'pending' | 'settled' | 'failed' | 'expired', bookingOutcome }`. Only a billing guardian of the family the session belongs to can read it; anyone else gets 404. When an account connects, saves a key or is refreshed, the API registers the web app's https host on it as a payment method domain (`payment_method_domain`), so Apple Pay and other wallets can show. A failed registration is logged and payments still work.

On the web, booking payment, the card offered after booking, bill payment, top-ups and saving a card in **Billing** all ask for `in_page`. When the API returns a session, Stripe's Payment Element (`@stripe/react-stripe-js/checkout`, styled from the theme tokens) opens in the page, under what it pays for (`InlineCheckout`), on the academy's account. Only gifts to tutors still open it in a dialog (`CheckoutDialog`); both show the same `CheckoutSteps`. After the form confirms, it shows "Confirming…" and polls the state route until the payment settles, and only then refreshes the booking or billing. After 60 seconds it says the payment is still being confirmed and keeps checking. A declined card stays on the form with Stripe's message. **Pay on Stripe's page instead** (also shown when Stripe.js can't load) asks for the same payment with `ui: 'hosted'` and opens Stripe's page. Own-key academies add their publishable key under **Admin → Settings → Payments → Your own Stripe API key**, either when connecting or afterwards (`PUT .../stripe/publishable-key`). The form checks it is in the secret key's mode. **Test the payment form**, next to **Refresh status** (`POST .../stripe/test-form`), mounts a card setup session on the academy's account. Stripe loads it only when the publishable key belongs to that account, so the form showing proves the keys match. The session belongs to no family and has no submit button. It closes after 30 minutes, and the card webhook ignores it. Without a saved publishable key the route answers 409.

`/pay#session=…&secret=…&key=…[&account=…][&return=…][&purpose=card]` (built with `payPagePath` from shared-types) shows the same form on its own page, for the mobile app's in-app browser. It needs no sign-in: the client secret in the fragment, which never reaches a server, opens that one session only. After Stripe takes the payment it opens the `return` link, which must be an app link (a custom scheme, never http or https). The app then checks settlement through the state route.

The mobile app asks for `in_page` for booking payment, the card offered after booking, paying bills and top-ups. When the API returns a session, the app opens this page in the in-app browser (`EXPO_PUBLIC_WEB_URL` + `payPagePath`, with no return link). When the family closes it, the app polls the state route for up to 6 seconds, then refreshes the screen. A failed payment shows "The payment didn't go through". A `redirect` answer opens Stripe's page as before.

## Refunds (TASK-012)

Guardians ask for a refund of unused paid credit at `billing/:orgId/families/:familyId/refund-requests`, and billing staff approve or reject at `billing/:orgId/refunds`. Approval posts the ledger refund at once, so the credit can't be spent twice. Each original purchase drawn on (newest first) gets a Stripe refund against its payment, or a manual payout that staff record (`POST /billing/:orgId/refunds/portions/:portionId/manual-payout`) when Stripe can't refund it. Refund status follows the webhook and a polling sweep. A checkout payment kept as credit because its booking lapsed, and still unused after 7 days, is refunded automatically (`refunds` in the dispatch response).

## No Extra Fees (ADR-040 §6)

Families pay exactly the amount due. Booking checkout, bill payments, Add credit, tutor-proposal
payments, autopay, auto-reload and gifts charge that amount and nothing more, and a refund
returns what the payment bought. Stripe's fee comes out of the academy's payout. **Admin →
Billing → Payouts** shows it as **Stripe's fees**, read from the balance transactions payout
reconciliation imports. It is never a line on what a family pays.

The card fee that ADR-035 phase 2 added, and the gift processing fee from ADR-033, were removed
before they shipped. Migration `20261231020000_no_extra_fees.sql` drops
`family_card_fee_settings`, the `card_fee_*` columns on payments, checkout attempts and refunds,
and the gift fee columns.

## Family Currencies (ADR-035 Phase 3)

The **academy currency** is the one every price, ledger and payout is kept in. Settings →
**General** shows it ([ADR-040](../decisions/040-admin-polish-no-extra-fees-and-org-add-ons.md)
§9). Staff with `billing.settings` can change it there until the organization's first booking
hold, family credit account, lesson charge or payment
(`PUT /billing/:orgId/settings/academy-currency`, audited as
`billing.academy_currency_changed`). A change moves every `org_billing_settings` row and each
family that had chosen the old currency; amounts already set keep their numbers. After that it
is read-only, and publishing billing settings with another currency is refused. The billing
settings form shows it read-only once billing is set up.

An organization can bill families in currencies other than its own. Until staff enable another
currency, every family is quoted and billed in the academy currency, and the family's and the
staff currency card stay hidden.

- **Enabling a currency.** Settings → Payments → **Currencies** publishes a dated
  `family_currency_settings` row: on or off, and an optional rounding step
  (`POST /billing/:orgId/pricing/family-currencies`, audited as
  `billing.family_currencies_published`). Check the academy's Stripe account can charge the
  currency first. The academy currency is always on; staff can change only its step. Each
  currency shows how many families pay in it and how many active tutors are paid in it this
  month; currencies only tutors are paid in are listed under the table.
- **Rounding.** Every lesson price a family sees, in every currency including the academy's,
  rounds **up** to the currency's step, so families see $12 rather than $11.54. The step is a
  whole unit by default, or the built-in step for currencies such as LKR 50, INR 10 and JPY 50
  (`FAMILY_PRICE_ROUNDING_MAJOR`); staff can set another per currency. The margin takes the
  rounding, tutor pay never does, and booked lessons keep their price. Discounts and tax apply
  after rounding and may add cents.
- **A new family's currency** ([ADR-043](../decisions/043-prices-by-tutor-subject-and-grade.md) §3). At sign-up, web and mobile ask a parent
  **Which currency would you like to pay in?** after their country, starting on the country's
  currency (`GET /billing/:orgId/currency-choices`, saved with
  `PUT /profiles/:id/preferred-currency`). The question is left out until billing is set up.
  - A currency the academy offers becomes the family's, recorded once when the family is created.
  - Any other currency, or a regional one without a matching card, doesn't stop sign-up. The family
    is **waiting for a currency**: staff with `billing.settings` get a
    `billing.family_currency.unavailable` notice and a `billing` support case opens, once per
    parent, currency and day.
  - To end the wait, offer the currency under **Currencies**, or choose another for the family in the
    staff billing area. The parent can also choose one on Billing, or save a matching card for a
    regional one. "Waiting" isn't stored: it lasts while the first guardian's preferred currency
    can't be used and the family has no stored currency, no hold, and no billing account other than
    one opened to save a card.
- **Regional prices.** Mark a currency as having **Regional prices** under Currencies when its
  prices are lower than the academy price at the exchange rate. Guardians can then choose it
  only with a saved card issued in a country using it (the issuing country Stripe reports is
  kept on the card); otherwise Billing tells them to save such a card or ask the academy, and
  the API refuses with `currency_needs_matching_card`. Staff can still move a family. A
  regional currency is never set from the guardian's country at sign-up. **Families to review**,
  under Currencies, lists families billed in a currency that neither their country nor any
  saved card uses, for review only. Cards saved before card countries were kept don't count
  until the family saves a card again.
- **A family's currency.** Guardians choose it on Billing, on web and mobile
  (`PUT /billing/:orgId/families/:familyId/currency`; the card shows only when more than one
  currency is enabled, and both apps share its wording, `FAMILY_CURRENCY_COPY`). They are refused
  (`currency_change_blocked`) while the family has an active class, a booking hold or an unpaid
  bill. Staff with `billing.operate` can change it at any time from the staff billing area, with
  a reason (`PUT /billing/:orgId/staff/families/:familyId/currency`, audited as
  `billing.family_currency_changed`). Each change is a dated `family_billing_currencies` row.
- **What a staff change does (phase 3a-2).** New bookings are quoted in the new currency. Every
  class the family pays for (active or paused) moves too, from today in its billing timezone, as a
  dated `billing_currency` enrollment change:
  - lessons before today keep their currency and charges;
  - lessons from today are priced again in the new currency and charged to its account;
  - credit set aside for them goes back to the old currency's balance, where the family can use
    it or staff can refund it. It is never converted.

  The family's change and every class's change are one transaction. If a class can't be priced
  in the new currency (no exchange rate), nothing changes. `tutoring_enrollments.billing_currency`
  is the class's currency now; a trigger refuses any other way of changing it. Monthly bills
  still run for the old account while it has charges from the last 62 days.

- **Tutors.** A tutor with no pay currency of their own is paid in the academy currency,
  converted at the month's locked rate.
- **Prices.** Rules set in the family's currency win. Otherwise the academy's fixed amounts,
  family prices and fixed discounts are converted at the lesson month's locked rate in
  `tutor_pay_fx_rates` (family currency → academy currency). Percentages and tax carry over. If
  no rate is known, the slot can't be quoted.
- **Setting a rule in a family currency (phase 3b).** Settings → Payments → Rates has a
  **Pricing currency** picker: the academy currency and each enabled family currency. Within a
  level the newer rule wins, so publishing a newer academy rule later replaces a family-currency
  rule for those families (converted). The price tables on a subject's page and a tutor's Rates
  tab have the same picker. The API refuses a family price or margin, at any
  level, in a currency that isn't enabled.
- **Charges and reports.** Each charge in a family currency also stores the margin in the
  academy currency and the rate used (`margin_academy_minor`, `academy_fx_rate_id`). A rate a
  charge used can't be replaced.
- **Reports (phase 3b).** The revenue and margin CSV adds the academy currency, the family price
  and margin in it, and the **exchange gain or loss**: the price at the month's locked rate
  minus the price at the quote's rate. A **Total** row sums them; charges whose month has no
  locked rate yet are left out and counted in its label. The billing overview shows the same
  figures for the month while any lesson is in a family currency.
- **Stripe.** Checkout, bills, autopay and refunds use the family account's currency. Adaptive
  Pricing is never used for a checkout in a currency other than the academy's
  (`adaptivePricingEnabled`).

## Lesson-Credit Checkout

### Introductory offers

An effective class offering, or a tutor-and-subject override, can set `introductoryOffer` ([ADR-017](../decisions/017-introductory-offers-replace-trials.md)), on lesson credit or pay-after:

- `first_recurring_lesson_free`: the first actual occurrence is free.
- `first_week_free`: lessons starting within 7 days of the first are free, at most 2. A once-a-week class gets one.

Free lessons are quoted at zero while the pricing snapshot keeps the normal tutor rate, so the academy funds the discount and the tutor's earning basis is unchanged. On lesson credit, the first checkout pays only for the remaining prepaid lessons, so the offering needs a purchase option beyond `first_lesson`. On pay-after, a free lesson is charged at zero and never billed.

Redemption is recorded atomically with the recurring enrollment and is unique per organization, learner and subject across both types, so changing tutors or booking concurrently cannot grant it twice (`409 introductory_offer_used`). The offer is included in the slot and hold quote versions.

**"Not a fit" guarantee.** `GET|POST booking/:orgId/families/:familyId/enrollments/:enrollmentId/guarantee` lets a guardian with billing permission leave from the end of the first lesson until the first paid lesson starts (web and mobile **Billing**). It ends the weekly series, marks the enrollment `withdrawn`, releases its credit and files a family refund request for the paid credit that class released. Staff approve it under **Refunds**. On the day of a lesson the class ends from the next day, so the taught lesson keeps its tutor pay. If an upcoming lesson would be left behind (one moved later, or a second lesson the same day), the guarantee is closed and staff handle it.

A lesson-credit hold is paid through Stripe Checkout on the organization's own connected account (TASK-006, ADR-008). It needs an `active` Stripe provider with charges enabled; otherwise checkout returns `503`.

| Step                  | Route                                                                       | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open the payment page | `POST /booking/:orgId/holds/:holdId/checkout`                               | Send the hold's `quoteVersion` and a `returnPath` on the web app. Returns `{ url }` for Stripe. The amount is the selected first purchase's `chargeTodayMinor`, priced on the server. One attempt is recorded per hold; a repeated click returns the same page while it is open (changing the card choices closes it and opens a new one), and `409 checkout_closed` once it has closed. Cards (with Apple Pay and Google Pay) and Link are offered; bank debits stay off until DEP-011. |
| Back from Stripe      | the `returnPath` with `checkout=success` or `checkout=cancelled` and `hold` | Poll `GET /booking/:orgId/holds/:holdId` until it is `confirmed`; settlement follows the webhook within seconds.                                                                                                                                                                                                                                                                                                                                                                         |

**Booking page (web).** Booking is a page, `/<org>/book`, never a dialog. One step shows at a time: student, subject, weekly time, then **Review and book**; finished steps stay above it as short answers with **Change**. With several children no student is selected to begin with, on web and mobile, which replaces that part of [ADR-040](../decisions/040-admin-polish-no-extra-fees-and-org-add-ons.md) §9; an only child is still chosen for the family. The review reads the same for both ways of paying. Paying ahead chooses how many lessons to pay for, shows the total due today, and opens the payment form in the review. Paying after shows the first bill's estimate and dates with nothing due today, and asks the family to agree to the terms. While a payment is being confirmed the page keeps checking; after a minute it says this is taking longer than usual, asks the family not to pay again, links to Billing and checks less often. Sign-up continues to the page with `from=signup`; `from=billing` sets the link back to Billing. The held time is in the address (`hold`), so a refresh, Back and the return from Stripe reopen it. Leaving the page releases an unpaid time held in that visit. It does not release one opened from a link, such as a tutor's class offer, or one whose payment Stripe has already taken. Booking used to open over any page as `?booking=1`; the middleware sends those addresses to the page.

**Booking screen (mobile).** The mobile **Book a class** screen follows the same steps and wording as the web page: one step at a time, finished steps above it with **Change**, times looked up as soon as the subject is chosen, and the same review for both ways of paying (`booking-review.tsx`). Changing how many lessons to pay for holds the time again with that choice. Payment opens in the in-app browser. When it closes, a payment the API has settled shows as being confirmed, with no way to pay again; after a minute it says this is taking longer than usual and links to Billing. When it is not known whether the family paid, the screen says it is checking, asks them not to pay twice and keeps the button. A failed or closed payment page says so. Leaving the screen does not release a held time; it lapses by itself.

**First-time payers.** Stripe gets the signed-in guardian's email, so a new family doesn't type it again at checkout or when saving a card. Web booking puts the held time in the address (`hold`) as soon as it is made, so a refresh or the browser's Back button returns to it.

**Settlement.** The organization's signed webhook matches a paid session to its attempt and records the verified PaymentIntent once. Then, in one transaction (`booking-checkout-settlement.ts`):

- the payment is posted to the family's ledger as a purchase, referencing the PaymentIntent;
- if the hold is still held, its quote unchanged and the tutor's notice still met, the enrollment is confirmed (`confirmed_by_kind = 'stripe'`, `confirmation_method = 'credit_payment'`) and credit is reserved for each lesson the purchase covers. The classroom is then provisioned as for pay-after;
- otherwise the money stays as credit (`credit_only`), and a hold that no longer qualifies is expired.

The attempt records `settled_at`, the outcome, the enrollment, the purchase posting and any covered lessons credit could not reserve. Settlement is idempotent: the webhook settles straight away, and each classroom dispatch run (`checkoutSettlement` in its response) retries payments still unsettled, recording `settlement_attempts` and the last error.

**Hold expiry.** A hold's expiry cannot change, and Stripe keeps a payment page open for at least 30 minutes, so the page stays open until the later of the hold's expiry and 31 minutes from opening. A payment that lands after the hold lapsed is kept as credit. Set `selfHoldMinutes` to 30 or more for lesson-credit offerings so families rarely hit this.

**Staff exceptions.** `GET /booking/:orgId/admin/checkouts/exceptions` (billing staff) lists paid checkouts to act on: `paid_after_hold_ended` (book another time or refund), `lessons_not_reserved` (credit was used elsewhere meanwhile; a top-up is needed) and `settlement_failed` (with attempts and last error).

## Staff Booking On A Family's Behalf (TASK-033)

Billing staff can do everything a guardian does in **Book a class**, from **Admin → Billing → Book for a family** (routes under `booking/:orgId/admin`, `requireBillingStaff`):

| Step                          | Route                                                   | Notes                                                                                                                      |
| ----------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Tutors and times              | `GET /tutors`, `GET /slots` (optional `tutorProfileId`) | Same results the family would see for the learner.                                                                         |
| Hold                          | `POST /holds` with `billingFamilyId`                    | Staff hold time applies. The hold records `created_by_kind = 'staff'`.                                                     |
| Send a payment link           | `POST /holds/:holdId/payment-request`                   | Notifies the family's billing guardians with a link to pay the hold's checkout; sending again does not duplicate it.       |
| Book from the family's credit | `POST /holds/:holdId/confirm-with-credit`               | When credit on hand covers the first purchase. Needs the paying guardian's account; records `confirmed_by_kind = 'staff'`. |
| Confirm pay after lessons     | `POST /holds/:holdId/confirm-pay-after`                 | Needs the paying guardian and a note of how and when they agreed to the terms read to them.                                |
| Release                       | `POST /holds/:holdId/release`                           |                                                                                                                            |

Times appear as soon as the family, learner and subject are chosen, and update with every change; there is no search button. A family's only learner is chosen for them. The 7 days shown start today, and staff step through weeks or pick a date. Times are shown in the guardian's saved timezone (`timezone` on each family in `GET /billing/:orgId/lookups`), or the staff member's own when the family has none. **Show more tutors** continues a search with `afterTutorProfileId`. While a time is held, **Finish booking…** reopens it. If names can't be loaded, the form takes pasted ids with a **Find times** button.

Staff never take card details over the phone (DEP-010). Every staff action writes a billing audit event.

## Pay Before Join (TASK-032)

A learner joining a lesson-credit lesson whose credit is not reserved is let in during the organization's allowance, counted in weeks from the family's oldest unpaid lesson; the lesson becomes an amount owed (`join-coverage.ts`). After the allowance, the join is refused with `402 { code: 'payment_needed', coverage }`. Web shows the amount and a link to **Billing** (`join-payment-needed.ts`). Pay-after lessons are never checked, and an allowance of 0 weeks means every uncovered lesson must be paid first. Set it for the whole academy in **Admin → Settings → Payments → Billing settings** as **Unpaid lessons allowed** (`payment_allowance_weeks`, 0–8, default 1). `POST /billing/:orgId/allowance-overrides` (one class or family) and `POST …/enrollments/:enrollmentId/join-override` (one lesson) still work, but no screen offers them.

## Staff Lesson And Classroom Changes (TASK-014, TASK-015, TASK-016)

**Admin → Classrooms → [classroom] → Billing → Class changes** holds the change no other screen makes, already set to the class's students: **Change the classroom from a date**. **Admin → Billing → Classroom tools → Lesson and classroom changes** offers it for any enrollment, and lists the academy's pending adjustments. Staff cancel or move one lesson from its session's ⋯ menu, and add one in the classroom's **Schedule**; a lesson added there is priced and charged like the others, but isn't counted as an extra lesson for the monthly-lessons saving. The staff make-up and extra-lesson routes have no screen.

**Who attended** is recorded in **Admin → Classrooms → Completed sessions**; the class's Billing tab links there with the class chosen. For a session whose families are billed, staff with `classrooms.attendance` on the class (role or team) get **Record attendance** (then **Change**) instead of Confirm: the lesson took place, the student or the tutor did not attend, or it did not happen. In a group class they untick the students who missed it. `POST /booking/:orgId/admin/attendance` (`session-attendance.service.ts`) settles the session's confirmations and then records the billing decision for each billed student:

- A full lesson everybody attended is only confirmed. Billing charges it from the confirmation, and staff can undo it for a minute. If staff had decided otherwise before, or everybody had already confirmed, a decision is recorded too.
- Anything else needs a reason and records a decision per student. Whoever made it can **Undo** it for a minute (`POST …/admin/attendance/undo`), before billing applies it: `undone_at` is set on its `lesson_billing_resolutions` rows, which every reader must skip, and people's answers go back to what `session_attendance_decisions` kept. It is refused if the session changed since. After a minute, use **Change**. Unanswered confirmations are closed with the matching category, answers already given stay, and staff aren't alerted about a new problem.
- **Report a problem** still puts the lesson on hold. It isn't charged, and stays in the staff home's count, until staff record what happened. A report made after a decision opens it again.

**Without `classrooms.approve_attendance`** ([ADR-044](../decisions/044-one-answer-completes-a-lesson-and-pay-is-reviewed.md)) a full lesson is confirmed at once. An absence or a short lesson is saved in `session_attendance_proposals` and the lesson is on hold: nobody is charged, and a charge already made is reversed until it is decided. When only classmates missed a full lesson, the other students' lessons go ahead. Staff with **Approve attendance** see it as **Waiting for approval** (also counted on the staff home page), open **Review** with the answer filled in, and save it as it is or changed. Everyone who records attendance sees the decision; only approvers can change it, or delete the session's answers or entry. An owner gives **Approve attendance** under **Settings → Roles & permissions → Classrooms**; it brings **Attendance** with it and opens no billing page.

**Who completes a lesson.** One answer is enough: the tutor, the student, a parent linked to the student (`family_links`), or staff. In a group class a parent releases only their own child's lesson. A report from any of them holds it until staff settle it. A lesson nobody answers is never charged or paid; after three days it counts on the staff home page as **lessons nobody confirmed**. The rule is in `lesson-answers.ts`.

**Older lessons.** The page covers three months for every class. With one classroom chosen, the Month filter goes back to its first lesson. Only staff with `classrooms.approve_attendance` change a session older than three months; the form warns that it may already be billed. A lesson on an issued bill is corrected on the family's next bill, and tutor pay already locked is corrected with an adjustment. Sessions nobody is billed for keep Confirm and Report a problem.

**On mobile** staff do the same in **Sessions completed** (Home → Sessions completed), for the current month and the two before it. **Needs action** lists sessions nobody answered, reported problems and attendance waiting for approval; **Completed** lists the rest with the decision and its reason. **Record attendance**, **Change**, **Review**, **Confirm** and **Report a problem** follow the same permissions, and **Undo** stays at the bottom of the screen for a minute. Deleting an entry, older months and correcting the minutes of a session nobody is billed for are only on web. The rules and wording both apps show are in `packages/shared-types/src/shared/session-attendance.ts`.

The dated change stays because the classroom editor can't do it: it refuses to change or remove a booked class's schedule, and a tutor swapped under **Participants** isn't the tutor billing pays.

After a change the editor takes the class's new people and schedule, so its **Save changes** doesn't put the old ones back. They need the organization's billing permission (`requireBillingStaff`). The routes are in `apps/api/src/modules/booking/lesson-changes.controller.ts`. Calendar writes go through `SchedulesService` with the staff member's own session, so the booking conflict guard, reminders and schedule activity apply as they do for any schedule edit.

**One lesson** (`tutoring_lesson_changes`, append-only, idempotent by `operationKey`):

| Action             | Route                                                                 | What billing does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------ | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cancel a lesson    | `POST /booking/:orgId/admin/enrollments/:enrollmentId/lessons/cancel` | `cancelledBy: 'tutor'` is never charged. A family cancellation strictly before the cutoff (lesson start minus the booking's snapshotted `cancellationCutoffHours`) is on time and not charged. At or after the cutoff it is late and charged only when the booking's `lateCancellationBillable` is true. The row snapshots the cutoff and rules. The lesson is removed from the calendar.                                                                                                                                    |
| Correct attendance | `POST …/lessons/attendance`                                           | `completed`, `no_show`, `tutor_absent` or `did_not_happen` is recorded as a staff resolution (`lesson_billing_resolutions`), which outranks participant answers. It posts after the 60-second undo window. A no-show is charged only when `noShowBillable` is true.                                                                                                                                                                                                                                                          |
| Schedule a make-up | `POST …/lessons/make-up`                                              | The make-up moves the original lesson, which keeps its occurrence key, completion rows and credit reservation, so it is charged at most once. Billing finds it by that key however far it was moved (`findOccurrenceByKey`). If a cancellation had already released the reservation and the family still has that much credit, the credit is reserved again. The make-up is rechecked against the tutor's and learner's other schedules, holds and closures. A second make-up for the same lesson is refused (unique index). |

Billing reads the latest change for each lesson (`lesson-change-terms.ts`). A cancelled lesson is billed from the times it recorded, and a later make-up replaces the cancellation. Each change is evaluated at once and also picked up by the lesson sweep, so the usual versioned lesson charge is written (`lesson-charge.repository.ts`).

- **Lesson credit:** the reservation is released or moved in the ledger. No Stripe refund is made. Unused credit is refunded only through **Refunds** (TASK-012).
- **Pay-after, bill still a draft:** the draft's line is replaced by the new charge version, or removed. Totals are recalculated (`draft-bill-refresh.ts`). A draft left empty is voided, and one whose adjustments outweigh its lessons becomes a credit note.
- **Pay-after, bill issued:** the issued bill is never changed. The family's next lessons bill carries an adjustment line linked to the billed line.

Guardians who manage billing can cancel (skip) a lesson or move it to a replacement time. They do it only in the classroom's **Sessions** tab ([ADR-041](../decisions/041-lessons-change-in-the-classroom-and-a-plain-billing-page.md)): on web from a session's ⋯ menu, on mobile from **Reschedule** and **Cancel** under the session. Make-ups and **Book an extra lesson** sit above the upcoming sessions there. On web, **Home** and the **Calendar** link to that tab with **Change in classroom**; Billing has no lesson lists, counts or changes. The dialog shows the consequence before anything is saved: whether the lesson is still charged, an estimate of the credit returned, or the month's free cancellation and its make-up date. A move lists only the tutor's free times after the notice window, grouped by day. Lesson times are shown in the viewer's profile timezone, as the calendar shows them. The API checks the enrollment against the guardian's billing family. A skip uses the enrollment's cancellation policy and asks for a fresh review if the charge consequence changes before confirmation. A move keeps the original occurrence key and reservation, checks the replacement against availability, notice, closures, and occupancy, and permits one make-up per lesson, plus one more when the tutor moved it (below). A skip that would use the month's allowance without the family having been told (`expectedUsesAllowance`) also needs a fresh review. Family changes are audited with `actor_kind = 'guardian'`. A family may give a `reason` for cancelling (optional, at most 500 characters); everyone in the classroom sees it on the cancelled session, and without one it reads "Lesson skipped by the family". A retry with the same `operationKey` returns the first cancellation, whatever its reason.

**Which lessons can be changed.** `GET /booking/:orgId/my-lessons` returns the signed-in person's upcoming lessons in active or paused booked classrooms for the next 60 days, each with its `role`: `family` when they are a guardian with billing permission in the paying family (the same check as `requireGuardianForFamily`), `tutor` when they are the classroom's tutor. Each lesson carries its `classroomChannelId` (the conversation whose Sessions tab changes it), its `scheduleId` and `occurrenceKey`, whether it was `moved`, and `canReschedule` (false once it has a make-up, since a lesson moves once; a family can still answer a tutor's move) and `canCancel`. Web and mobile put **Reschedule** and **Cancel** only on these lessons, in their classroom; mobile offers them to families only. Elsewhere web shows **Change in classroom** instead, in the ⋯ menu on session tiles (with **Open in calendar**) and as a button in lesson details. ui-web marks the place in the calendar's lesson details and on each upcoming classroom session (`LessonActionsSlot`), and web marks it on Home's session rows and next-session card, and names a lesson `${scheduleId}|${epoch ms of its original start}` (`lessonRefOf`, `lessonRefFor`) so a moved lesson still matches. `MyLessonActionsProvider` in the web app fills the slot, and offers the changes themselves only when it is given the open classroom's `classroomChannelId`. On mobile, `ClassroomSessionsTab` matches them the same way.

**Staff changes from a session tile.** Anyone with `classrooms.schedule` gets the ⋯ menu on every upcoming session on **Home** and in a classroom's **Sessions**: **Reschedule** (the Calendar's edit window, with its "this and following" and "all" choices), **Cancel session**, **Open in calendar** and **Edit full schedule**. The menu and the Calendar's cancel window read `GET /booking/:orgId/admin/sessions/:scheduleId?occurrenceKey=`, which returns the session's current time, the edits its schedule allows and its `booking`, if it has one.

A booked lesson is never cancelled on the calendar alone, because that would skip the family's billing. The cancel window asks whether the family or the tutor cancelled, shows whether the family is charged, needs a reason, and posts to `…/admin/enrollments/:enrollmentId/lessons/cancel` (`billing.operate`) with `expectedBillable`, which returns `409` when the charge no longer matches what staff were shown. Staff without `billing.operate` still see **Cancel session**; its window says who can cancel instead. `POST /schedules/session/cancel` and `POST /schedules/exceptions` refuse a session of an active or paused booking with `409 booked_session`. Rescheduling on the calendar asks no billing question.

**What a calendar change covers.** For a weekly class on one day, staff choose as in Google Calendar, for **Edit** and for **Cancel**. Other patterns, and sessions that have started, offer the one session only.

| Choice                        | Edit                                                                                                                                               | Cancel                                                                                                                                                |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **This event**                | Moves one session. Moving it back to its own time makes it an ordinary session again.                                                              | Marks one session cancelled.                                                                                                                          |
| **This and following events** | Ends the series the day before and starts a new one at the new day and time. The new day can be earlier in the week, up to the session before.     | Ends the series the day before the session.                                                                                                           |
| **All events**                | Moves every session still to come by as much as the edited one. Past sessions keep their time, because attendance and charges are stored under it. | Ends the series before the next session. A series that hasn't started is removed from the classroom, as when its time is removed in the class editor. |

When only the time changes, later cancelled and moved sessions stay as they are and aren't announced again. When the day changes they no longer match a session, so the API returns `requiresConfirmation` with the counts and staff confirm first. The planning is in `apps/api/src/modules/schedules/series-edit.ts`; `schedules.series-edit.db.spec.ts` runs each case against a real database.

On a booked class, staff change one lesson at a time on the calendar. `POST /schedules/session/split`, and `POST /schedules/session/reschedule` with `scope: 'all'`, return `409 booked_series`: credit is set aside for each lesson by its original start, so the weekly time, a pause or an end goes through **Class changes** below, which moves the credit too.

**What saving the classroom editor covers.** The editor shows a schedule from its first session, but saving it never changes sessions already held, for the same reason:

- **The past stays the same** (an end date, a cancelled or restored session, a new title or member, a class that hasn't started): the schedule is updated in place.
- **The past would change** (a new time, day, length, timezone or repeat): the saved schedule ends before its next session, and the edited one starts from its first coming session under a new id. Both show in the editor afterwards. A total number of sessions includes those already held.
- **A schedule is taken off:** it ends before its next session if it has started. One that hasn't started, or has finished, is removed.
- **A single session** with attendance stays, and the edited one is added. Without attendance it simply moves. Making it repeat keeps it as the first session.

Cancelled and moved sessions that still have a session on their date are kept and aren't announced again. Later ones that don't are dropped. Two edits are refused with `400`: one that only affects past sessions, and a new time for a class on several days every few weeks, which can't change partway through a cycle (end it and add a new schedule). On a booked class, any change to its lessons is refused with `409 booked_series` before anything in the form is saved; other details can still be edited. The planning is in `apps/api/src/modules/schedules/schedule-editor-plan.ts`, tested by `schedules.editor.db.spec.ts`.

**Tutor changes.** The classroom's tutor can cancel or move one of its lessons from **Home**, the **Calendar** and the classroom's **Sessions**, giving a reason the family sees (3–500 characters). The routes resolve the caller as the enrollment's tutor (active account, educator profile) before reading the booking, so anyone else gets `403`:

| Action          | Route                                                                                           | Behaviour                                                                                                                                                                                                                                         |
| --------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Free times      | `GET /booking/:orgId/tutor/enrollments/:enrollmentId/lessons/reschedule-options?occurrenceKey=` | The tutor's free times that are also free for the learner, after `family_move_notice_hours`. Empty once the lesson has been moved.                                                                                                                |
| Check a time    | `GET …/tutor/enrollments/:enrollmentId/lessons/reschedule-check?occurrenceKey=&startAt=`        | For a time the tutor picked: `{ startAt, endAt, refusal, outsideAvailability }`. `refusal` says why it can't be used, or is `null`.                                                                                                               |
| Cancel a lesson | `POST …/tutor/enrollments/:enrollmentId/lessons/cancel`                                         | `{ occurrenceKey, reason, operationKey }`. Recorded with `cancelledBy: 'tutor'`, so it is never charged and any credit set aside for it is released. Never uses the family's allowance. The lesson leaves the calendar and the classroom is told. |
| Move a lesson   | `POST …/tutor/enrollments/:enrollmentId/lessons/reschedule`                                     | `{ occurrenceKey, startAt, reason, operationKey, expectedOutsideAvailability? }`. `startAt` passes the same check, or `409` with the reason. Writes the make-up like a family move (one per lesson by a tutor) and tells the classroom.           |

**Moving outside weekly hours.** A tutor can move a lesson to any time, not only their published weekly hours (**Pick another time**). Their saved hours don't change, and families still see only times inside them. These still refuse the time: another class, a booking in progress or time away for the tutor; another class or a booking in progress for the student; an organization closure; a time in the past or sooner than `family_move_notice_hours`; more than 14 days from the lesson; and a lesson already moved once. The lesson's own old time doesn't count, so it can move by half an hour.

- When the time is outside their weekly hours (any clock hour the lesson touches, in the tutor's timezone), the tutor is told first. `expectedOutsideAvailability: true` confirms that; without it the move returns `409`.
- The make-up row keeps `outsideAvailability` in its `policy_snapshot` for the record. It doesn't change what the family can do.

**After a tutor moves a lesson.** No one approves a move, by a tutor or a family. The new time stands unless the family acts. While the lesson is still where the tutor put it, whether inside or outside their weekly hours, the family can:

- **Cancel free** until it starts. The cancellation is judged with a cutoff of 0 hours, so it is never late and never uses the month's allowance. Staff cancellations recorded for the family follow the same rule. Once the lesson has started, the booking's usual terms apply.
- **Pick another time** once, from the tutor's free times as for any family move. The time the tutor moved away from is left out, because the calendar shows it free but the tutor can't teach then. A late move doesn't use the allowance. The family chose the new time, so the usual cancellation terms apply to it.

`tutoring_lesson_changes.moved_by` (`family`, `tutor` or `staff`) says who made each move. A unique index allows one move by the tutor and one by anyone else per lesson, and the newest decides what is allowed next. Moves recorded before the column have none and count as the lesson's one ordinary move. `freeAfterTutorMove` on `my-lessons` and the skip preview is true while the family has these choices. Web then shows "Your tutor moved this lesson" wherever the lesson has actions or the link to them, and mobile shows it in the classroom.

Tutor changes write the calendar directly in the same transaction as the change record, like family changes, rather than through the schedules service, because tutors don't hold `classrooms.schedule`. They are audited with `actor_kind = 'tutor'`, counted in the funnel with `by: 'tutor'`, and replay safely with the same `operationKey`.

**Who is told.** The calendar triggers announce a cancelled or moved lesson to the classroom's members, but only while its original time is ahead, and they name that time. `lesson-changes.service.ts` queues the notice itself for a cancelled lesson that had been moved, with the time it was due, and for a family make-up taken after the original time. It reuses the triggers' outbox key, so one notice is sent. Delivery sends one notice per calendar override, so moving a lesson again replaces its override and the second move is announced too.

**Late-cancel allowance (#370, [ADR-019](../decisions/019-late-cancel-allowance-with-tutor-share.md)).** A class offering can forgive some late family cancellations. Set it in **Admin → Settings → Payments → Class offering**, or for one subject on its page under **Admin → Settings → Subjects**, in **Cancellations**:

| Setting (`tutoring_class_offerings`) | Default | Meaning                                                                                 |
| ------------------------------------ | ------- | --------------------------------------------------------------------------------------- |
| `late_cancel_allowance_per_month`    | 0 (off) | Late cancellations not charged, per class and billing month of the lesson               |
| `late_cancel_make_up_days`           | 14      | Days after the lesson's original date the family can rebook it                          |
| `late_cancel_tutor_share_bps`        | 5000    | Share of the lesson's tutor pay the tutor earns when a cancellation is forgiven         |
| `family_move_notice_hours`           | 24      | Hours from now before the earliest time a family can move a lesson or take a make-up to |

- The settings are copied into the enrollment's policy snapshot at booking, so a change affects new bookings only. Booking terms mention the allowance only when it is above 0.
- Staff cancellations recorded for the family use the same allowance. A lesson that has already started is never covered.
- The cancellation row records the month, its number in that month, the make-up deadline and the tutor's share. The count is taken under a lock on the enrollment.
- `GET /booking/:orgId/families/:familyId/enrollments/:enrollmentId/lessons/make-ups` lists lessons the family can still rebook. Web and mobile **Billing** show them with **Choose a make-up time**. Make-up times follow the usual availability rules and `family_move_notice_hours`. Bookings made before that setting existed use 24 hours.
- Rebooking returns the lesson to the calendar and reserves its credit again when the family has enough. An unused make-up lapses with no charge.

**Tutor cancellation terms ([ADR-020](../decisions/020-tutor-set-cancellation-terms.md)).** A tutor proposes their own monthly allowance and whether late moves count. The tutor uses **Teaching → Cancellations** on web or mobile. Staff approve or decline, with a reason, in **Admin → Billing → Rate approvals**.

| Route                                                        | Who             | Purpose                                                            |
| ------------------------------------------------------------ | --------------- | ------------------------------------------------------------------ |
| `GET\|POST /billing/:orgId/tutor-cancellation-terms/self`    | The tutor       | Read their terms, or send new ones. A waiting request is replaced. |
| `GET /billing/:orgId/tutor-cancellation-terms/pending`       | `billing.view`  | Requests waiting, with the terms in force now                      |
| `POST /billing/:orgId/tutor-cancellation-terms/:id/decision` | `billing.close` | `decision` (`approved` or `declined`) and `reason`. Audited.       |

- The latest approved terms are copied into each new booking's policy snapshot and shown in its terms. Classes already booked keep theirs.
- With `lateMovesCount`, a family move after the cutoff uses the month's allowance and pays the tutor their share. When the allowance is used and late cancellations are billable, the move is refused. Taking a make-up is never counted, and neither is a make-up staff schedule.
- `GET …/lessons/reschedule-preview?occurrenceKey=` tells the family what a move means before they pick a time. `POST …/lessons/reschedule` takes `expectedUsesAllowance` and returns `409` when it no longer matches.
- The tutor's shares for one lesson never add up to more than its pay.

`GET /billing/:orgId/lesson-outcomes/adjustments` lists issued-bill corrections still waiting for the next bill, and lessons that failed to post (retried every 15 minutes). The **Show pending and failed adjustments** button shows the same list.

**Classroom changes from a date** (`tutoring_enrollment_changes`, append-only, idempotent by `operationKey`). Preview first with `GET …/changes/preview?kind&effectiveFrom&…`, then apply with `POST …/changes`. The preview lists the affected lesson dates, the price before and after, the credit reserved on each lesson, the credit released or moved, the refundable unused credit (withdrawal), the slot release date, and any clashes. A change cannot start in the past, and applying rechecks everything under a lock on the enrollment. Billing reads every lesson under the tutor, family and rate in force on its own date, so lessons before the date keep their tutor, family and price. Each apply writes one `enrollment_changed` audit event and sends the family a mandatory `billing.classroom.changed` notice. A billing-family change notifies both families.

| Kind             | Detail                                    | Effect                                                                                                                                                                                                                                                                                                                                     |
| ---------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tutor`          | `tutorProfileId`, optional `applyNewRate` | Rechecks the new tutor's schedules, holds and closures for every listed lesson. Splits the series at the first lesson on or after the date and puts the new tutor on the new series. The classroom keeps its rate unless `applyNewRate` is set (REQ-019). Lesson charges record the tutor who taught.                                      |
| `time`           | `newStartAt`, `newEndAt`                  | Rechecks the new weekly times for the tutor and learner. Splits the series onto the new weekday and time. Reservations on the old lessons are released and reserved again, in order, on the new lessons.                                                                                                                                   |
| `subject`        | `subjectId`, optional `applyNewRate`      | Billing only. The classroom keeps its rate unless `applyNewRate` is set.                                                                                                                                                                                                                                                                   |
| `pause`          | `resumeOn`                                | Cancels each lesson from the date until the day before `resumeOn`, and releases their credit. The weekly slot is kept, but the paused dates can be booked by others.                                                                                                                                                                       |
| `resume`         | —                                         | Puts back the paused lessons from the date, after rechecking them. A clash with a booking made while paused refuses the resume and lists the clashing times.                                                                                                                                                                               |
| `withdrawal`     | `creditChoice: refund \| keep`            | Ends the series the day before the date and releases reserved credit. The slot is free from the date. If the date is today or earlier, the enrollment becomes `withdrawn`. With `refund`, unused paid credit is refunded through the staff refund flow (`enrollment_withdrawal_refunded` audit). A retried apply finishes a missed refund. |
| `billing_family` | `billingFamilyId`                         | The new family must be one of the learner's families with a billing guardian (DEP-006). Lessons from the date are charged and topped up to the new family. Credit reserved from the date is released to the original family, which keeps its unused credit.                                                                                |

Limits: a tutor or time change uses the schedules service's split, which drops later one-off moves and cancellations on the old series. Re-make any that still apply. The new tutor is put on the schedule but not added to the classroom or its channel automatically. Add them with the classroom editor. A withdrawal dated in the future keeps the enrollment `active` until a later change. Its lessons stop on the date. Lesson cancellations use the calendar's own cancellation notice. They send no separate billing notice.

## Provider Reconciliation

Each dispatch run reconciles at most three organizations with an `active` or `restricted` Stripe provider, once per billing day (`provider-reconciliation.service.ts`). It compares succeeded Stripe PaymentIntents and refunds on the connected account with the payments and refunds recorded here, allowing one day either side, and stores the run and each difference (`billing_reconciliation_runs`, `billing_reconciliation_differences`). A failed run is retried after an hour. Staff list differences with `GET /billing/:orgId/reconciliation` (the **Stripe reconciliation** list under **Payment exceptions**) and resolve each with a note through `POST /billing/:orgId/reconciliation/differences/:id/resolve`, which is audited.

## Staff Billing Area (TASK-035, TASK-019, TASK-024, TASK-009 PDF And Resend)

**Admin → Billing** opens on **Overview**. A left-hand menu links to each section, grouped by category: **Daily** (Overview, Exception queue, Past due), **Families** (Families, Book for a family, Bills and top-ups, Payments received, Refunds, Legacy payment links), **Month end** (Month-end review, Payouts to bank, Reports), **Classrooms** (Classroom activation, Classroom tools) and **Tutors** (Rate approvals, Tutor earnings, Cover-ups owed, Tutor payouts, Margin, Tutor offers). On narrow screens the menu wraps above the section. You can bookmark a section or refresh it in place. The page stays behind `enablePaymentProviders`. Every route below needs a billing permission (`requireBillingStaff(…, permission)`, ADR-014) and reads only that organization. Reads need `billing.view`. Day-to-day actions need `billing.operate`, refunds need `billing.refund`, month-end work and tutor payouts need `billing.close`, and Settings → Payments needs `billing.settings`. The menu shows only the sections the caller can use. A team that gives billing on its families (ADR-037) opens only **Families** and **Refunds**, for those families: the family search, a family's page and what's done from it (documents, recording or reconciling a payment, the family's currency, refunds) check the permission on that family, and a tutor's rates on that tutor. Everything else here is organization-wide and needs the permission from the role. The routes live in `billing-staff-area.controller.ts` and `billing-staff-area.service.ts`.

| Tab / action      | Route                                                                           | Notes                                                                                                                                                                                                                                                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overview          | `GET /billing/:orgId/overview`                                                  | Per currency, for the current billing-timezone month: money collected (family payments and booking checkouts), amount due, past due, unused credit and pending refunds. Also shows the open exception count and the next lessons-bill and top-up run dates from the billing settings.                                                               |
| Payments received | `GET /billing/:orgId/payments-received?from&to&familyId`                        | Each payment shows its method, its split across items (applied or quoted), its reference and a Stripe Dashboard link. **Refund…** refunds unused credit through `POST /billing/:orgId/refunds`.                                                                                                                                                     |
| Payouts to bank   | `GET /billing/:orgId/payouts?month=YYYY-MM`                                     | Reads Stripe payouts arriving in the month and their balance transactions for the organization's account (`listPayouts` in `stripe-connect.gateway.ts`). Each payment and refund is matched to billing by payment intent or refund id. A Stripe error appears on the page.                                                                          |
| Families          | `GET /billing/:orgId/staff-families?q&filter`, `GET …/staff-families/:familyId` | Search by family or learner name, with filters `top_up_due`, `past_due`, `refund_requested`, `disputed` (lessons on hold) and `reconciliation_needed`. The detail shows classrooms with lesson-state counts, option history, the credit ledger, documents with lines, payments with splits, refunds and balances.                                   |
| Exception queue   | `GET /billing/:orgId/exception-queue`                                           | One list covering booking-checkout and family-payment exceptions, open reconciliation differences, refunds (awaiting approval, past target, failed or needing a manual payout), top-ups due, past-due bills and owed lessons, and future-dated option switches. Each item shows what the family sees, what it affects and the allowed next actions. |
| Reports           | `GET /billing/:orgId/reports/:report`, `…/:report/csv`                          | Reports are `collected`, `refunds`, `unpaid_by_age`, `unused_credit` and `revenue_margin`, defaulting to the current month (at most a year). CSV amounts are in major units, and cells that look like spreadsheet formulas are escaped.                                                                                                             |
| Document PDF      | `GET /billing/:orgId/documents/:documentId/pdf`                                 | `billing-pdf.ts` is a small built-in PDF writer using standard Helvetica, so no dependency is added. It includes the receipt identity and tax lines when present.                                                                                                                                                                                   |
| Resend            | `POST /billing/:orgId/documents/:documentId/resend { operationKey }`            | Sends the issue notice for an issued or paid top-up or bill again, with the dedupe key `billing_notice:<doc>:resend:<operationKey>`. A repeated key sends nothing (`already_sent`). Each send writes one `billing_document_resent` audit event.                                                                                                     |

Limits: payment methods are as billing recorded them (online checkout, saved card, booking checkout, or recorded cash/transfer). Apple Pay and bank debit are not told apart without a Stripe call. Stripe card disputes are not tracked, so "disputed" means lessons on hold. A booking checkout kept as credit stays in the queue until its automatic refund is requested. Staff cannot cancel a pending switch from the queue. Families cannot download PDFs yet.

## Lesson Outcome Preview

Billing staff can compare a booking's completion records with the calculated billing outcome using `GET /billing/:orgId/lesson-outcomes/preview`. Supply `scheduleId`, `learnerProfileId`, and `occurrenceKey` as an ISO timestamp with an explicit timezone. The preview covers occurrences whose start and end still match the original booking quote. Rescheduled or cancelled lessons are excluded. The preview does not apply staff resolutions or post to the ledger.

For a batch comparison, use `GET /billing/:orgId/lesson-outcomes/shadow-sweep` with the schedule and learner IDs. Each call previews up to 20 past completion candidates. Pass the returned `nextAfter` as `after` for the next page. A null preview means the candidate did not match an eligible quoted occurrence. This manual sweep makes no billing writes.

## Staff Form Lookups

`GET /billing/:orgId/lookups` (billing permission) returns the names behind the IDs staff forms need: families with their guardians (by account id) and learners (by child profile id), active subjects, tutors (educator profile id), classrooms (learning spaces) and enrollments that are not withdrawn ("Classroom · Learner · Subject · since date", with their family). Booking for a family, classroom activation, enrollment tools, lesson and classroom changes, legacy payments, discounts and the audit filter use it, so staff pick by name. A guardian picker narrows to the family already chosen.

## Staff Billing Audit

Open **Admin → Settings → Payments → Audit log** and select **Search audit log** to browse events. Expand an event to see its actor, reason, and before-and-after values.

Billing staff can read their organization's audit log with `GET /billing/:orgId/audit`. Filter by `actorId`, `targetId`, exact `action`, inclusive `from`, or exclusive `before`. Date filters take ISO timestamps with an explicit timezone. Responses include before-and-after values and return newest first. Use `limit` (default 50, maximum 100) and the returned `nextOffset` to page through results. Narrow the date range to browse past the 10,000-offset limit.

Use **Family ID (ledger events)** to find postings across that family's billing accounts in the current organization. The API filter is `familyId`.

Select **Download page as CSV** to export the current page. The viewer uses `GET /billing/:orgId/audit/export` with the same permissions, applied filters, limit, and offset.

## Billing Settings Screen, Discounts, Tax And Receipt Identity (TASK-027)

With `enablePaymentProviders` on, **Admin → Settings → Payments** has separate pages for **Billing rules**, **Class offering** (for all subjects), **Family pricing**, **Discounts**, **Tax**, and **Receipts and branding**. What belongs to one subject is edited only on its page under **Admin → Settings → Subjects**: default tutor rate, tutor rate range, its own margin and its own class offering. Each saves separately, so renaming a subject never publishes a price. The pricing parts need `billing.settings`. A subject without its own margin or offering uses the academy's; once it has one, academy changes no longer reach it. The page also lists what still stops families booking the subject, from `subjects[].missing` on the settings overview: billing rules, something that sets the margin (an academy or subject margin, or a family price), the default rate, a class offering, a default meeting provider under Settings → Classrooms, and an active tutor with one-to-one availability. Payment methods opens at `/admin/settings/payments`. The other payment sections use subpaths such as `/admin/settings/payments/tax` and `/admin/settings/payments/audit`. Each editor shows current and scheduled settings and publishes new effective-dated versions with a reason recorded in the billing audit log. Enter money in major units and percentages as percent. The API stores minor units and basis points.

Routes (billing staff only):

| Route                                            | Purpose                                                                                                                                                       |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /billing/:orgId/settings/overview`          | Current and scheduled billing settings, plus the organization name, address, and contact email for receipt defaults                                           |
| `POST /billing/:orgId/pricing/discounts`         | `scope` (`organization`, `subject`, `classroom`, `family`), `scopeId`, `unit` (`fixed` or `percentage`), `amount`, `label`                                    |
| `POST /billing/:orgId/pricing/offers`            | Automatic offer rule (ADR-023, ADR-024): `offerType`, `scope`, scope ids, `enabled`, `minCount`, `basisPoints`, `label`, `minAmountMinor` (top-up bonus only) |
| `POST /billing/:orgId/pricing/offer-combination` | How offers combine: `mode` (`best_single` or `add_up`), `capBasisPoints`                                                                                      |
| `POST /billing/:orgId/pricing/tax`               | `basisPoints` (0 = no tax), `inclusive`, `label`                                                                                                              |
| `POST /billing/:orgId/settings/receipt-identity` | Legal name, address, tax ID, support email, `https://` logo URL                                                                                               |

**Prices by tutor, subject and grade ([ADR-043](../decisions/043-prices-by-tutor-subject-and-grade.md)).** Each level has one **family pricing rule** with a method: a **fixed rate** per hour whoever teaches, the **tutor's rate plus a fixed amount** a lesson, or the **tutor's rate plus a percentage**. The first level with a rule wins:

1. the student in a class, then the class (an amount only);
2. the price agreed at booking (`agreed_hourly_minor` on the enrollment, or on a later change);
3. the tutor in the subject, for the student's grade, then for every grade;
4. the subject, for the student's grade, then for every grade;
5. the academy, which needs a rule before families can book.

Tutor pay uses the same levels except the agreed price. Families only ever see the final price per hour and lesson (less discounts, then tax); the method, the tutor's pay and the margin are staff-only, and tutors never get family pricing fields (a service test asserts it).

- **Price tables.** Staff set a tutor's pay and what families pay side by side, by subject and grades, on **Admin → Users → [tutor] → Rates**, and the defaults on a subject's page. Amounts are per hour.
  - `GET|POST .../pricing/tutors/:tutorProfileId/price-table` and `GET|POST .../pricing/subjects/:subjectId/price-table` read and save the whole table, with `payCurrency`, `familyCurrency`, `rows`, `effectiveFrom` and `reason`. Each row has a `subjectId`, `gradeIds` (`null` for every grade), and `tutorPayMinor`, `familyPricing`, or both. A `tutorPayMinor` of 0, or the method `none`, clears that amount so the next level applies.
  - **New classes only** is the default. `GET .../price-table/classes` lists the tutor's classes, and `classroomIds` on the save sets the new amounts in the chosen ones too, as class prices. The form warns when a class would lose money.
  - `POST .../pricing/family-pricing` still sets the academy's rule.
  - Reading or changing family prices for a tutor needs `billing.settings` from a role and a staff profile; anyone else gets the table without them ([ADR-040](../decisions/040-admin-polish-no-extra-fees-and-org-add-ons.md) §3).
- **Grades.** A range is stored as one row per grade (`tutoring_pricing_settings.grade_id`; empty means every grade), and the table joins equal neighbours back into a range.
- **A student who changes grade** keeps their price until staff accept the new one. **Billing → Grade changes** (`GET|POST /booking/:orgId/admin/grade-changes`) lists the students whose new grade costs something different, and updates the ticked ones together.
- **Storage.** A rule is stored as the kinds that already price lessons, so quoting, locking, offers, discounts, notice and reports are unchanged: a fixed rate is a `*_family_price` row (minor units per hour, margin `family price × minutes ÷ 60 − tutor pay`); the other two are `*_margin` rows with `margin_unit` `fixed` (minor units per lesson) or `percentage` (basis points of tutor pay). Within a level the newer row is the rule (a family price wins a tie at subject and academy level; at the tutor's level the one saved later wins), and a family price of 0 removes a tutor override. Rows for all of a tutor's subjects (`tutor_family_price`, `tutor_margin`) were copied to each subject by `20261231130000_tutor_prices_by_subject.sql`; they are kept as history and price nothing. `POST .../pricing/defaults` still accepts the underlying kinds.
- **Negative margins.** A fixed rate below tutor pay is allowed and the margin goes negative: the tutor's Rates tab shows each subject's hourly split and loss, saving warns without blocking, and the margin report lists those lessons as loss lessons.
- **Classroom prices (ADR-042 §2).** A class can have its own family price, per hour in the family's billing currency, and its own tutor pay. Staff set both under **Prices for this class** with `POST .../classrooms/:classroomId/prices`, in one transaction with one reason. An amount can be for the whole class or for one student, and the student's wins. A family price is per currency, so a group whose families pay in different currencies has one for each. A family price of 0 ends it, and the class goes back to the price agreed at booking; **Use the usual price now** agrees today's usual price instead. Staff with `billing.view` see both amounts, where each comes from, and what the academy keeps; the family's price also needs a staff profile. Class margins stay retired: `classroom_margin` is refused.
- Every change is in the billing audit log (`price_table_saved` for a table, `pricing_default_published` for a default).

**Tutors paid in another currency (ADR-026 step 2).** Families are always billed in the organization's billing currency, but staff can pay a tutor in another currency from the first of a month (**Admin → Users → [tutor] → Rates → Pay currency**, `POST .../pricing/tutors/:tutorProfileId/pay-currency` with `currency`, `effectiveMonth` YYYY-MM from this month on, and `reason`; stored in `tutor_pay_currencies` and audited). The change is refused (409) while the tutor teaches an active or paused class (as booked or through a tutor change), teaches a class withdrawn after the new currency would start, or has a booking hold waiting: a booking reads the tutor's rate as of its quote, so a rate in the new currency would be too new for it and its lessons couldn't be charged. End or move those classes first, or start the new currency in a month after the last withdrawal. That tutor's subject, tutor and classroom rates are then read in the pay currency, rate ranges are per currency (with no range in it, tutors can't propose their own), and the tutor is priced like anyone else (ADR-027, which replaced ADR-026's "family price required"). With a family price the price is fixed whatever the rate. With a margin, the tutor's pay is converted at the quote's rate, the fixed margin or the percentage of the converted pay is added, and the total is rounded up to the billing currency's step (a whole unit by default, ADR-035), the rounding going to the margin; for example LKR 2,000 at 320 is $6.25, plus $5 is $11.25, so families are quoted $12. Lessons for tutors paid in the billing currency round the same way. Each month has one rate in `tutor_pay_fx_rates` (pay units per billing unit). It is locked from the rates feed, or else the organization's manual rate, the first time a lesson that month is charged; staff can set their own until then under **Settings → Payments → Billing rules → Tutor pay exchange rates** (`GET|POST .../pricing/pay-fx-rates`). Once a charge uses a month's rate, database triggers refuse a new rate for that month and any charge using a replaced one. A lesson charge keeps the pay in the tutor's currency (`tutor_pay_currency`, `tutor_pay_local_minor`), the rate row (`pay_fx_rate_id`) and its billing-currency equivalent in `tutor_pay_minor`; the margin is what the family pays less that. Booking quotes estimate with the latest locked rate (or today's) and are moved to the month's rate when charged: the tutor's pay in their currency and what the family pays stay the same, only the margin changes, whether the lesson was priced by a family price or a margin. A new booking in a later month may be quoted a different price as the rate moves; booked classes keep theirs. A shortened lesson is repriced from its margin at the snapshot's rate, rounded the same way. Late-cancel shares and covering-tutor pay use the month's rate too, and keep the amount in the tutor's currency as well (`tutoring_lesson_changes.tutor_share_pay_currency`/`tutor_share_local_minor`, `lesson_cover_ups.covering_pay_currency`/`covering_pay_local_minor`). Tutor earnings are in the tutor's pay currency (step 2b): the tutor's Earnings screen on web and mobile shows LKR. In **Billing → Tutor earnings**, staff see the row in LKR, marked "Paid in LKR", with the billing-currency equivalent under each total. The payroll CSV adds `billing_currency`, `billing_equivalent_minor` and `billing_equivalent` columns to every row, so payroll can total every tutor in one currency. Approved (locked) pay and later adjustments are in LKR, read from the locked charge. Record an LKR tutor's payouts in LKR: the report matches paid-out amounts to the row in the same currency. The margin report stays in the billing currency.

**Tutor pay asked at sign-up ([ADR-043](../decisions/043-prices-by-tutor-subject-and-grade.md) §2).** The "teaching profile" step (the web settings dialog and the mobile setup wizard) asks a new tutor which currency they are paid in, starting on their country's, and an hourly rate. **Different rate for a subject or grade** adds lines. The step is done only once a pay request or a rate exists. Later, tutors ask for other rates the same way from their Rates tab.

- `GET /billing/:orgId/tutor-pay-requests/self/options` returns the academy's range for each currency, per hour. `POST .../self` sends `currency`, `hourlyRateMinor` for everything else, and `lines` (`subjectId` or `subject`, `gradeIds`, `hourlyRateMinor`). Asking again replaces a request still waiting.
- Each rate is checked against the subject's range, or the academy's when the subject has none:

  | Range in that currency              | Result                                                                                                |
  | ----------------------------------- | ----------------------------------------------------------------------------------------------------- |
  | Inside, approval required           | Sent to staff                                                                                         |
  | Inside, approval not required       | Approved at once, or sent to staff if it can't be applied                                             |
  | Outside                             | Refused, with the range                                                                               |
  | There is one, but proposals are off | Sent to staff                                                                                         |
  | None                                | Marked **Needs review**; staff with `billing.close` are notified and a `tutor_pay` support case opens |

- Staff with `billing.close` decide under **Billing → Tutor rates → Pay requests** (`GET .../pending`, `POST .../:requestId/approve` with `currency`, `hourlyRateMinor`, `lines`, `effectiveMonth` and `reason`, or `POST .../:requestId/decline` with `reason`), and can correct a line first. Approving sets the tutor's pay currency from that month (when it isn't already) and a rate for each subject and grade asked for, scaled to the subject's base lesson length. Rates start on the first of the month, or today in the current month.
- An approval that changes the pay currency is refused while families have the tutor booked, as above. Subjects the tutor adds later get no rate from it: set those on their Rates tab.
- Decisions are audited (`tutor_pay_request_approved`/`_declined`) and notified to the tutor. The Rates tab shows staff and the tutor where the request stands.

**Discounts (REQ-014).** Discounts are `*_discount` rows in `tutoring_pricing_settings`, so the one price resolver (`readEffectiveLessonQuotes`) applies them for slot search, holds, top-ups, lesson charges and bills. For each scope and scope ID, the latest row effective on the lesson date applies; an amount of 0 ends the discount from that date. All matching scopes stack. Each discount is worked out on tutor pay + margin, percentages round half up to a minor unit, and the total is capped at that price. Discounts come out of the margin: tutor pay never changes, and a hand-set discount larger than the margin leaves a negative margin on the stored charge. Automatic offers are capped at the margin left after hand-set discounts, so an offer never makes a loss (ADR-026). A sibling or scholarship discount is a staff-granted **family** discount labelled for the family. Discounts are read as of now, like classroom overrides, so they apply to existing classrooms from their effective date only; a booking quote keeps its locked rate, margin and introductory offer, and the discounts and tax in effect are re-applied on top when a lesson is charged or topped up. Family and classroom discounts are not known at slot search, so they start at the first top-up or charge after booking, not in the booking quote.

**Automatic offers (ADR-023).** Staff switch offers on in **Discounts → Automatic offers**, as dated rules in `tutoring_automatic_offers`. Two types exist: `family` (a billing family with at least `minCount` children in weekly classes gets the percentage off every child's lessons) and `weekly_plan` (a child with at least `minCount` weekly classes, in any subject, gets it off each class). A rule applies to everyone, one subject, one tutor, one tutor in one subject, or one classroom; for each type the most specific scope with a rule in effect wins, in that order, and a rule that is off stops the offer for its scope. When several types qualify, `tutoring_offer_combination_rules` applies only the largest (the default with no row) or adds them up to a cap. A class counts from its billing start until it is withdrawn, and for the organization's `rate_change_notice_days` after, so a family that stops qualifying keeps the saving for the notice period. Paused classes keep counting. Offers are `offer` discounts added after the hand-set ones by `readOffersForDates`, so slot search, holds, top-up estimates and lesson charges agree and tutor pay never changes. Unlike family discounts, offers are in the booking quote: slot search counts the class being booked from its first lesson and uses the guardian's billing family when there is only one. Families see the saving above the times and at review, "Add one more weekly class and save N%" at review and after booking (with **Book another class**), and the academy-wide family offer on **Add a student** in booking. Cancelling a lesson that can move offers **Move instead**. The settings form warns when a saving is larger than a subject's margin share; it does not stop the change, but each lesson's offer is capped at its margin (ADR-026), so a large saving takes off only what the margin allows.

**Monthly savings, welcome and top-up bonus (ADR-024).** Three more offer types use the same form and table:

- `monthly_lessons` (`minCount` lessons for one child in a calendar month) is paid after the month as refundable paid credit. When the monthly run is due, `settleMonthlyOffers` runs before the lessons bill, so the credit applies to it. The count is the child's weekly lesson dates in the month, less unforgiven family cancellations. Savings are recorded in `tutoring_offer_settlements`, one per offer, account, child and month.
- `new_child` (`minCount` welcome weeks) is a price offer. It applies to a child whose first class started while a brother or sister in the same billing family was in classes, and lasts that many weeks from the first class.
- `topup_bonus` is academy-wide. `minAmountMinor` is the smallest top-up that earns it. The bonus is promotional credit on the credit a family adds through Checkout, at most once per billing account per month in the billing timezone, recorded in `tutoring_topup_bonuses`. Automatic reloads and bill payments do not earn it, and a refunded top-up keeps its bonus.

Families see a warning in the cancel dialog when cancelling loses this month's saving (`monthlyOffer` on the skip preview), each child's progress on the billing page, and the bonus on **Add credit**, on the web and in the mobile app. When a withdrawal makes another class of the family lose a `family` or `weekly_plan` saving, the family gets a `billing.offer.ending` notice with the date the notice period ends.

**Tax (REQ-017).** A `tax_rate` row per organization and currency sets the rate in basis points, whether prices include it, and its label; 0 means no tax from that date. Tax is worked out per lesson after discounts and rounded half up to a minor unit:

- exclusive: tax = subtotal × rate, and the family pays subtotal + tax;
- inclusive: net = subtotal ÷ (1 + rate), tax = subtotal − net, and the family pays the subtotal.

Quotes carry `taxMinor` and `familyTotalMinor` in the price snapshot, and lesson `priceMinor` is what the family pays (tax included) with `taxMinor` alongside. Lesson charges store `family_price_minor` excluding tax and `tax_minor`; credit used and bill lines are their sum. Top-up lines record each funded lesson's tax in `lessons[].taxMinor`. Snapshots and charges with no tax have no tax fields, so their versions and fingerprints are unchanged. Staff either enter the rate or take it from Stripe Tax (below).

**Stripe Tax (ADR-009).** With an active Stripe provider, the Tax screen also shows **Use Stripe Tax**. `POST /billing/:orgId/pricing/tax/stripe-sync` (`currency`, `effectiveFrom`, `inclusive`, `reason`) does the following:

1. Reads the organization's Stripe Tax settings on its connected account. It returns `409 stripe_tax_inactive` until Stripe Tax is active and has a head office address.
2. Runs one Stripe Tax calculation of a reference amount sold at the head office, using the registrations and default product tax code in the organization's Stripe Dashboard.
3. Publishes the combined rate (rounded to a basis point) and the tax names, such as "GST", as a `tax_rate` setting with `tax_source = 'stripe'` and the calculation id. It is audited as `tax_rate_synced_from_stripe`.

When the rate in effect on that date already matches, nothing is published (`published: false`). A second rate on the same date returns `409 tax_rate_exists_for_date`.

From there, tax is worked out per lesson exactly as for an entered rate.

Limits:

- Every family is taxed at the head office's rate.
- The rate refreshes only when staff press the button.
- No Stripe Tax transactions are recorded, so Stripe's tax reports don't include these payments.

Before turning it on, set a tutoring or education product tax code as the default in the Stripe Dashboard.

**Discounts and tax on Stripe's pages (ADR-009).** Discounts stay API rules, and Stripe only shows them:

- **Booking checkout:** the line says what the payment includes (each discount by label, any introductory offer, the tax and any credit applied). The session carries the totals as `discount_minor`, `tax_minor`, `tax_label` and `credit_applied_minor` metadata.
- **Family payments:** one Checkout line per bill or lesson paid.

Amounts never change, so payment verification is unaffected.

**Receipt identity (REQ-013).** `org_receipt_identities` holds the legal name, address, tax ID, support email and logo URL, effective-dated. Document detail returns the identity, the tax rate and the total tax in effect on the issue date (`issuer`, `tax`, `taxMinor`, and per-line `taxMinor`), and the document PDF prints them. Issued documents keep the identity of their issue date.

## Tutor Booking Readiness: Calendar, Away Times And Rates (TASK-037, TASK-038, TASK-029)

Tutors open **Teaching** (web sidebar, `/<org>/teaching`; mobile Account > Teaching). Both group its pages the same way: **Schedule**, **Pay and terms** and **Grow your classes**. Web shows them in a side menu, each at its own address (`/<org>/teaching/away`); `/teaching` opens Availability, and the `?tab=` links in older notices redirect. On **Away times**, **Cancellations** and **Extra lessons** the page lists what is set or sent, and a button beside the heading opens the form in a dialog. Mobile opens on the menu, and `?tab=` opens a page directly, as notices do. The API resolves the signed-in tutor from the session on every call; it never takes a tutor id from the client.

- **Calendar overlay (TASK-037).** `GET booking/:orgId/tutor/calendar?weekStart=YYYY-MM-DD` (a Monday in the tutor's timezone; defaults to the current week) returns the tutor's weekly availability and the week's busy periods: classes, active booking holds, away periods and academy closures. Busy time comes from `readBookingOccupancy(...).forTutor(...)`, the reader slot search and hold revalidation use, so the calendar and slot search agree. Lessons keep the title the tutor already sees as a participant; holds and closures carry no family details. `busyHours` lists the local hours each period touches so web and mobile overlay them on the availability grid without timezone maths. Both show the current week's marks only and do not list the periods. `PUT booking/:orgId/tutor/availability` saves the weekly grid through the API.
- **Away times (TASK-038).** `GET|POST booking/:orgId/tutor/away-periods`, `PUT|DELETE booking/:orgId/tutor/away-periods/:id` and `POST .../away-periods/preview`. Each period is entered as local dates (all day) or local dates and times in the tutor's profile timezone; all-day periods run from local midnight to local midnight, so they stay whole days across daylight saving. A period is stored in `tutor_away_periods` (tutor, organization, timezone, interval, all-day flag, private reason) and owns one `availability_block` class schedule held by the tutor's auth user, titled only "Away". Booking already treats owner-held blocks as busy; one-off blocks are now also passed to slot coverage as plain intervals, so a vacation that started weeks earlier still blocks slots. Writes go through `BookingConflictGuard.runScheduleWrite`, so an away period overlapping an active hold is refused with `booking_conflict` (released holds no longer count). Confirmed bookings are ignored by that check and stay booked; the preview lists them for staff to move or cancel through the existing workflow. Reasons are only returned to the tutor.
- **Rates ([ADR-043](../decisions/043-prices-by-tutor-subject-and-grade.md)).** The Rates tab (web and mobile, also in the tutor's profile settings) shows the tutor's own price table without family prices: `GET billing/:orgId/pricing/tutor-rates/self/price-table?asOf=`, and `.../self/price-table/classes` for what they are paid in each class. They ask for a new rate by subject and grades through a pay request (above). Tutors no longer propose a rate for one class; rates proposed before this are still decided in **Admin → Billing → Tutors → Rate approvals**.
- **Declining a rate.** `POST .../tutor-rates/:settingId/decline { reason }` (`billing.close`, same as approval) sets `declined_at` and `decline_reason` and audits `tutor_rate_declined`. Only a waiting rate can be declined; one already approved or declined returns 409. A declined rate never prices a lesson and frees its start date, so the tutor can ask again for the same day. The tutor sees the reason beside the rate until they have a newer one there.
- **Rate notices.** A rate that needs approval tells the active staff who hold `billing.close` (not the person who asked), and the decision tells the tutor. They use the billing notice pipeline through `enqueueProfileBillingNotice`, follow each person's billing notification preference, and open **Rate approvals** or **Teaching → Rates**. On mobile, a staff request opens the inbox because approvals are web only. Nothing is sent when approval is off or staff set the rate themselves.
- **Classroom rates.** Staff set a class's tutor pay on the class (below). A rate a tutor proposed for one class before ADR-043 (`tutor_classroom_rate`) still counts once approved.
  - **Which rate pays the lesson.** The student's rate in the class, the class's, the tutor's in the subject (their grade, then every grade), the subject's default in the same way, then the academy's. At classroom level the staff `classroom_rate` agreement and the tutor's approved classroom rate compete: the one effective most recently on the lesson date wins, and staff win a tie. A tutor's classroom rate applies only while that tutor teaches the classroom, so a change of tutor falls back to the new tutor's rates.
  - **Existing lessons.** Like staff classroom overrides, it is read as of now, so once approved it reprices that classroom's unbilled lessons from its effective date. Booking quotes and already-issued charges keep their locked rate.
  - **Notice of a higher price (#369, ADR-018).** `org_billing_settings.rate_change_notice_days` (0–90, default 0 = off; 30 suggested) is set in **Admin → Settings → Payments** as **Rate increase notice**. When it is on, a classroom rate or margin that raises an enrolled family's price (active or paused) starts no earlier than today (billing timezone) plus that many days. This covers a staff approval, a staff override, and a tutor's rate that needs no approval. The row's `effective_from` is moved and the audit event keeps the date asked for. Decreases keep their own date. Any change to the family's price sends one mandatory `billing.classroom.price_changed` notice with the old price, the new price and the date. If another rate for the classroom already starts between the two dates, the change is refused with `409`, because moving it would silently replace that rate. With the setting at 0, rates apply as dated and no notice is sent.
  - **Approval preview.** `GET .../tutor-rates/:settingId/preview` (`billing.view`) returns the family price, tutor pay and margin before and after, the start date, and the first scheduled lesson at the new price. Lessons priced in the booking quote are skipped because their price is locked. **Rate approvals** shows it under each classroom rate.
- **Rates on the tutor's profile.** Staff see a **Rates** tab on **Admin → Users → [tutor]** with the price table, the tutor's pay currency, their pay request and what they are paid in each class, which links to the class. A subject with no rate of its own shows the next level's. A rate staff set applies from its date without approval, and still follows the subject's range.
- **Billing on the classroom's page.** Staff with `billing.view` see a **Billing** tab on **Admin → Classrooms → [classroom]** (edit only; a new classroom has nothing to price until a family books it). It reads `GET billing/:orgId/pricing/classrooms/:classroomId?asOf=` (`billing.view`): the booked enrollment (family, learner, subject, payment option after any switch, billing start), the classroom's tutor (the latest tutor change in effect, else the enrolled tutor, else its tutor participant), what each student's family pays and the tutor is paid per hour with where each comes from, the exchange rate and what the academy keeps, and up to 50 audited pricing changes for the classroom, newest first, with who made them. Staff with `billing.settings` set what the family pays and what the tutor is paid there (**Prices for this class**), for the class or for one student of a group; notice, audit and notifications work as for any classroom rate. **Prepaid or postpaid** shows how each student's family pays for the class, with any change already set for a later date (`upcomingPaymentOption`). Staff with `billing.operate` change it there from a date, by default the next 1st; it uses the same payment option switch as **Billing → Classroom tools**, for that enrollment only. An amount that is inherited says where it comes from, and a saved rate that starts later shows with its date. The tab saves on its own; the classroom's **Save changes** does not touch prices. In the classroom itself, the ⋯ menu offers **Edit classroom** to staff with `classrooms.update`, and **Billing** (the same tab) when they also hold `billing.view`.

Remaining: a preview before saving a staff classroom override (the moved start date is shown after saving); the settings-dialog availability editor does not show the overlay (Teaching does).

## Tutor Earnings, Cover-Ups And Payouts (TASK-030, TASK-031)

Tutor pay is the `tutor_pay_minor` already recorded on each lesson charge (REQ-019), so earnings are read from the same current charges family bills use and are never repriced. The rules live in `tutor-earnings-plan.ts` (pure, shared by the tutor view, staff report and payroll CSV); the reads are in `tutor-earnings.reader.ts`; writes in `tutor-pay.repository.ts`. Migration `20261208020000_tutor_earnings.sql`.

- **Settings (tenant, effective-dated on `org_billing_settings`).** `tutor_pay_timing` (`on_delivery` default, or `on_collection`), `short_lesson_policy` (`cover_up` default, or `prorate`), and `cover_up_deadline_days` (30). They are accepted by `POST billing/:orgId/settings`. `short_lesson_policy` and the cover-up deadline are copied into each enrollment's policy snapshot at booking, so a later change never rewrites existing classrooms.
- **Pay timing overrides.** `GET|POST billing/:orgId/tutor-earnings/pay-timing` (staff, audited) add an append-only override for one tutor or one classroom from a date. Each new lesson charge records `lesson_charges.pay_timing`: classroom override, then tutor override, then the tenant default, the newest effective on the lesson's billing date. Charges written before this have `null`, read as on delivery.
- **Cover-ups.** When a charge is billable with `cover_up_minutes > 0`, the same transaction writes `lesson_cover_ups` (one per lesson): missing minutes, the original tutor's share of the pay for them (`owed_pay_minor`; verified pay + owed pay always equals the charge's tutor pay), the family's share of the price (rounded down), and a deadline of billing date + deadline days. A later outcome without missing minutes cancels an undelivered cover-up. Staff act with `GET billing/:orgId/tutor-earnings/cover-ups[?status=]` and `POST .../cover-ups/:id/resolve` with `action`: `schedule` (covering tutor, time, new deadline), `confirm` (pay becomes earned; another covering tutor earns at their own approved rate, or the subject rate, for the missing minutes, and the margin absorbs the difference), or `credit` (posts the family share back as paid credit, `cover-up:<id>:credit`). Each step writes a `billing.*` row to `audit_events`. Booking a real session for a cover-up still goes through the normal schedule tools.
- **Forgiven late cancellations (#370).** The tutor's share is stored on the cancellation (`tutoring_lesson_changes.tutor_share_*`), not on a lesson charge. It is earned on the day of the cancellation and is payable whatever the pay timing. It appears as its own line in the tutor's earnings and the payroll CSV, and as `lateCancelCostMinor` in the margin report. If the make-up is taught, its charge pays the tutor the rest of the lesson's pay and the family's price is unchanged.
- **Tutor view.** `GET billing/:orgId/tutor-earnings/me[?month=YYYY-MM]` (the signed-in active tutor only) returns the current and next month (or one month): totals for earned, pending, scheduled, payable, waiting for family payment and adjustments; lessons grouped into **Payable**, **Waiting for family payment** and the rest (pending, scheduled, not paid with the reason); cover-ups the tutor owes with deadlines; and recorded payouts. On-collection lessons show only whether the family's payment is `received` or `pending` (no amounts). Tutors never see the family price or the margin (ADR-026); staff reports do. Scheduled and unconfirmed lessons are estimated with the same `priceEnrolledLesson` the charge will use. Web: **Earnings** in the sidebar for tutors (`/<org>/earnings`). Mobile: Account > Teaching > Earnings. Both lead each month with what is payable, fold long lists of lessons and mark a voided payout **Cancelled**.
- **Approval locks pay.** Issuing a lessons bill or credit note (staff approval or auto-send at the end of month-end review) inserts `tutor_pay_locks` for every current charge of that family's month, once per lesson. A family month with no lessons bill (lesson credit only) is locked when its statement is sent after the completion cutoff. Those locks record `billing_account_id` instead of `document_id` (migration `20261208030000_tutor_pay_corrections.sql`). A locked lesson keeps its approved pay in its month; a later change is listed as a late adjustment in the month it was written and is added to that month's payable total.
- **Monthly statement notice.** The first approved family statement that locks a tutor's lessons for a month enqueues one `billing_notice` outbox event (verb `billing.tutor_earnings.ready`, dedupe `tutor_earnings:<tutor>:<YYYY-MM>`) addressed to the tutor's profile only. It carries no amounts and opens Earnings on that month (web `/earnings?month=`, mobile via the `earningsMonth` push query).
- **Staff.** Under **Admin > Billing > Tutors**, tutor earnings are four sections, each its own page and each loading only what it shows (ADR-040 §7):
  - **Tutor earnings** (this month): `GET .../tutor-earnings/report?month=` (every tutor's totals and amount paid out) and `GET .../report/export?month=` (payroll CSV with only payable lessons and adjustments, one row each, so its total equals the sum of the tutors' payable totals; cells that start like a formula are quoted).
  - **Cover-ups owed**: `GET .../cover-ups`; staff with `billing.close` confirm one delivered or return the family's share as credit.
  - **Tutor payouts**, checked first (ADR-044): `GET .../payout-reviews?month=` lists each tutor's payable lessons and who confirmed each one (family, staff, only the tutor, nobody), with lessons still unconfirmed or on hold counted beside them. `POST .../payout-reviews` (`billing.close`, audited) approves the month by its `fingerprint`, a hash of the payable lessons, adjustments and amounts. `POST .../payouts` is refused with `payout_not_approved` until the month is approved as it stands now; any change asks for a new approval. A payout above what is approved and unpaid needs a note (`payout_over_approved`), and so does a correction upwards. The payroll CSV leaves out tutors not approved and names them (`notApproved`).
  - **Recording a payout**: `GET|POST .../payouts` (amount, date, method, reference, month; append-only and audited), voided or corrected with a reason. Payouts record money sent outside the app; nothing is transferred. Gifts owed to tutors are passed on from here too ([tutor gifts](tutor-gifts.md)).
  - **Margin**: `GET .../margins?month=&groupBy=tutor|subject|classroom` (family price, tutor pay, margin, discounts and net margin, flagging lessons where discounts exceeded the margin). The margin is before Stripe's fees, which come out of the academy's payouts and are reported under **Payouts to bank**. No fee is added to or taken from tutor pay.
- **One tutor, for staff.** `GET .../tutor-earnings/tutors/:tutorProfileId[?month=YYYY-MM]` returns the tutor view for one tutor (current and next month, cover-ups owed, payouts). No web page reads it since the tutor's admin page lost its Earnings tab (ADR-040 §4); the sections above list every tutor. It needs `billing.view` from the role or from a team that looks after the tutor (ADR-037). `showsFamilyPrice` is true only for the role: a team sees what the tutor sees, never the family price or margin.
- **Payout corrections.** A payout is never edited. `POST .../payouts/:payoutId/void { reason, replacement? }` writes an append-only `tutor_payout_voids` row and the `tutor_payout_voided` audit event. With `replacement` (amount, date, method, reference, month), it also records the corrected payout for the same tutor in the same transaction. The replacement has `replaces_payout_id` and its own `tutor_payout_corrected` audit event. A payout is voided once and replaced at most once. The report's paid-out total ignores voided payouts. Payout lists show the void reason and link the original and its correction. Staff use **Void or correct** on the payout list.

Remaining: the tenant settings above have no field on the staff settings screen yet (API only); pay timing overrides have no staff form (API only); adjustments are shown for the tutor's own lessons only, not for a cover-up confirmed after its month was approved (it simply counts in the month it was confirmed).

## Family Billing Notices: Statement, Combined Reminders And Card Expiry (TASK-023, TASK-017, TASK-022, REQ-015)

Every family notice goes through `enqueueBillingNotice` (`apps/api/src/modules/billing/billing-notice-event.ts`) to the guardians with billing permission, once per dedupe key. Copy, push and email come from `BILLING_NOTICE_SPECS` in `apps/api/src/lib/activity-feed/definitions/billing-notice-definitions.ts`; mandatory notices always choose email, whatever the person's preference. **No email or text message is sent yet**: no provider is connected (#184), so those jobs are recorded as `suppressed` with reason `email_not_connected` or `sms_not_connected` and logged by the API. Until then a notice reaches the inbox, and a phone by push unless the person muted billing. Notices sent by the monthly run and the reminder sweep wait for 09:00 in the billing timezone.

| Notice                                          | Verb                                                           | Dedupe key                                                                   | When                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Coming up                                       | `billing.coming_up`                                            | `billing_notice:coming_up:<account>:<YYYY-MM>`                               | Once the notice window (`notice_window_days`, a tenant setting) before the 1st begins: next month's credit top-up (or that credit covers it) and the pay-after lessons so far this month. Replaces the per-document notice for the monthly top-up.                                                                  |
| Family statement                                | `billing.statement.ready`                                      | `billing_notice:statement:<account>:<YYYY-MM>`                               | When the month's lessons bill is issued (after month-end review when it is on), or after the completion cutoff for a family with no bill that month. Never before the family's first billed month.                                                                                                                  |
| Catch-up top-up                                 | `billing.top_up.issued` / `billing.top_up.not_needed`          | `billing_notice:<document>:issued`                                           | Still one notice per catch-up top-up, because it is its own event.                                                                                                                                                                                                                                                  |
| Due soon, due today, past due, autopay tomorrow | `billing.payment.*`, `billing.autopay.upcoming`                | `billing_notice:family:<account>:<event>:<local date>`                       | One per family account, event and day, covering every open top-up and bill due by then. Reminders stop once nothing is outstanding.                                                                                                                                                                                 |
| Card expiring                                   | `billing.card.expiring` (optional)                             | `billing_notice:card_expiring:<method>:<YYYY-MM>:<next_month or this_month>` | For the active autopay card, in the month before it expires and in its last month.                                                                                                                                                                                                                                  |
| Class price change                              | `billing.classroom.price_changed`                              | `billing_notice:rate_change:<pricing setting>`                               | A classroom rate or margin change that alters an enrolled family's price takes effect or is approved, while `rate_change_notice_days` is above 0. Gives the old price, the new price and the date.                                                                                                                  |
| Bills to review                                 | `billing.bills_to_review` (optional)                           | `bills_to_review:<local date>`                                               | From 09:00, when a draft bill was made since staff were last told; at most once a day, and again after about 30 days if a bill still waits (outbox retention), with how many wait and how many never send by themselves. Goes to staff with `billing.close` and opens **Month-end review** (on mobile, the notice). |
| Tutor payment recorded                          | `billing.tutor_payout.recorded` (optional)                     | `tutor_payout:<payout>`                                                      | Staff record a payout, or correct a wrong one. Goes to the tutor with the amount and date, and opens Earnings. Voiding a payout without a correction sends nothing.                                                                                                                                                 |
| Tutor rate waiting                              | `billing.tutor_rate.submitted` (optional)                      | `tutor_rate:<pricing setting>:submitted`                                     | A tutor asks for a rate that needs approval. Goes to staff with `billing.close`.                                                                                                                                                                                                                                    |
| Tutor rate decided                              | `billing.tutor_rate.approved` / `.declined` (optional)         | `tutor_rate:<pricing setting>:<decision>`                                    | Staff approve or decline it. Goes to the tutor, with the reason when declined.                                                                                                                                                                                                                                      |
| Tutor cancellation terms waiting                | `billing.cancellation_terms.submitted` (optional)              | `cancellation_terms:<terms>:submitted`                                       | A tutor asks for new cancellation terms. Goes to staff with `billing.close`.                                                                                                                                                                                                                                        |
| Tutor cancellation terms decided                | `billing.cancellation_terms.approved` / `.declined` (optional) | `cancellation_terms:<terms>:<decision>`                                      | Staff approve or decline them. Goes to the tutor, with the reason when declined.                                                                                                                                                                                                                                    |

Each notice carries `documentIds`, and the action link is `/<org>/billing?family=<id>&items=<ids>[&classroom=<id>]` (`billingQuery`). Push sends the same query as `billingQuery`, and mobile routes the `billing` preference to `/(app)/billing` with it. Web and mobile Billing preselect the family, offer **Pay the items from your notice** next to **Pay all due**, and highlight a classroom.

**Family statement.** `GET /billing/:orgId/families/:familyId/statement?currency=USD&month=YYYY-MM` (billing guardian) returns `FamilyStatementVM` (`family-statement.ts`). `GET …/statement/pdf` with the same query returns its PDF copy (`renderFamilyStatementPdf` in `billing-pdf.ts`). Web **Billing** shows a **Family statement** card for each currency, defaulting to the month that just closed, with a month picker and **Download PDF**. The statement contains every learner and classroom on both options with the month's lessons-bill lines and next month's top-up lines, credit set aside, the open items one **Pay all due** settles, the next due date and the end of grace, any lesson on the 1st (the day the monthly top-up is due), and what happens to lessons while unpaid. The statement summarizes open documents and is never itself payable.

**Classroom cost (TASK-022).** The Billing summary gives each classroom `lessonPriceMinor`, `reservedCreditMinor`, `openMinor`, `openDocumentIds` and `channelIds`. The web classroom page (`s/[channelId]/classroom-billing-link.tsx`) and the mobile classroom info sheet (`ClassroomBillingRow`) show what the classroom costs to a guardian who manages billing, with a link to Billing for that classroom. Mobile opens Billing from the sheet's `onDidDismiss`, after the sheet has closed.

**Past due (TASK-017, TASK-023).** A top-up or bill is past due from the day after its due date in the billing timezone.

- `GET /billing/:orgId/past-due` (billing staff) lists classrooms of families with something past due, marking those past grace, with the last decision. It also lists pay-after bookings waiting for approval.
- `POST /booking/:orgId/admin/enrollments/:enrollmentId/past-due { decision: pause | release, reason, resumeOn?, operationKey }` (`past-due-enforcement.service.ts`) makes the decision take effect.
  - **Pause** needs `resumeOn` (after today). It applies a dated classroom pause from today (TASK-016): the lessons are cancelled, their reserved credit is released and the family gets `billing.classroom.changed`. It then sets the classroom `paused` with a `past_due_decision` audit event. A paused classroom gets no top-ups, its learner is refused at join with `403 classroom_paused`, and lessons it already had are still billed.
  - **Release** sets the classroom back to `active`, then puts the paused lessons back from today. A classroom paused before 2026-12-08 (status only) has nothing to put back.
  - Classroom changes run only on an active classroom, so pause changes the schedule first and release changes the status first. Steps are idempotent by `operationKey`, so retry with the same key.
- `POST /billing/:orgId/past-due/enrollments/:enrollmentId/decision { decision: move_to_credit, reason, operationKey, effectiveFrom? }` switches the payment option (TASK-010), from the next 1st by default. This route refuses `pause` and `release` with `use_classroom_route`.
- A guardian confirming a pay-after booking while the family has something past due gets `409 past_due_needs_approval`, and a `pay_after_approval_requested` audit event is written once per hold. `POST /booking/:orgId/admin/holds/:holdId/approve-past-due { note }` records `pay_after_past_due_approved` for the family, which lets it book pay-after for 7 days. It confirms the booking at once if the time is still held. Otherwise the family gets `billing.booking.past_due_approved` and the hold page offers another time for the same learner and subject within the 7 days. `POST /booking/:orgId/admin/holds/:holdId/decline-past-due { note }` records `pay_after_past_due_declined`, releases the hold if it is still held, and sends `billing.booking.past_due_declined`, which links to Billing. A declined request cannot be approved later, and an approved one cannot be declined. Staff do both in **Admin > Billing > Past due**, where a pause also asks for the date lessons resume.

Remaining: mobile Billing does not show the statement view yet. Approval requests expire from the list after 14 days. A self-service hold keeps its own expiry (`expires_at` is immutable), so it usually lapses before staff approve. The approval notice is how the family books again.

## Preferred Currency, Exchange Rates And Adaptive Pricing

Each organization bills in one currency: the `currency` in its billing settings. Every price, charge, credit, bill, refund and tutor payout is in that currency, unless it enables family currencies (see Family Currencies above). Option A in [the multi-currency discovery](../../plan/discovery-multi-currency-1.md) explains why.

**No converted amounts.** Nobody sees a "≈" estimate: families see only prices in their billing currency, and tutors see their pay in their pay currency (ADR-035).

**Preferred currency (parents).** A parent picks it in **Settings → Preferences → Currency** (`profiles.preferred_currency`, saved through `PUT /profiles/:id/preferred-currency`, which accepts an ISO 4217 code or `null` for the academy's currency). It is first asked at sign-up, and starts their family's billing currency when the family has none yet; if the family can't use it, the family waits for a currency (see Family Currencies above). After that, the family's currency changes only on Billing. Staff with the users permission can set it for a parent in **Admin → Users → (user) → Preferences → Currency** (`PUT /admin/users/:orgId/accounts/:accountId/settings`, which also saves the account's notification channels from the Account tab).

**Exchange rates.** They turn a tutor's pay into the billing currency (ADR-026) and start a family price staff haven't set (ADR-035).

- Rates come from ExchangeRate-API's open endpoint (`https://open.er-api.com/v6/latest/{BASE}`), which needs no key and updates daily, cached in `public.fx_rates` (one row per base currency, which only the API's database role can reach). The API refetches when the cached rates are over 12 hours old and keeps serving the cache if the fetch fails. `GET /fx/rates/:base` still serves them but has no caller since the estimates were removed.
- **Manual rates.** Billing staff set rates by hand in **Admin → Settings → Payments → Billing settings → Manual exchange rates** (`org_fx_rates`, through `GET`, `PUT` and `DELETE /fx/orgs/:orgId/manual-rates[/:quote]`, all needing billing permission). A rate is quoted against the organization's current billing currency, as units per one unit of it. If the feed is unavailable, the manual rates are used for every currency. If the feed is working, they fill in only for currencies the feed doesn't quote, because the feed wins where both have a rate. The card shows whether the feed is answering and the feed's rate beside each manual one, so staff can see drift.

**Adaptive Pricing (optional).** The billing setting **Let families pay in their local currency at Stripe checkout** (`org_billing_settings.adaptive_pricing`, effective-dated like the other settings) turns on [Stripe Adaptive Pricing](https://docs.stripe.com/payments/checkout/adaptive-pricing) for booking and family-payment Checkout sessions. Stripe shows the family a local-currency price and settles to the organization in the billing currency. The family pays Stripe's conversion fee. The session's `currency` and `amount_total`, and so webhooks, the ledger and refunds, stay in the billing currency. The family's local amount is only in the session's `presentment_details`. It does not apply to card setup or off-session autopay charges.

## Pilot Metrics

`booking-funnel.ts` sends these PostHog events, with ids and options only (no names, prices or contact details):

| Event                                                                     | When                                                                                       |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `booking slots searched`                                                  | Every slot search, with its status and slot count                                          |
| `booking hold created` / `booking hold rejected`                          | A hold, with payment option and first purchase, or the rejection code                      |
| `booking pay-after confirmed` / `booking confirmation rejected`           | Confirmation, or its rejection code (for example `notice_too_short`)                       |
| `booking classroom provisioned` / `booking classroom provisioning failed` | Each provisioning attempt, attributed to `org:<orgId>`                                     |
| `booking lesson cancelled`                                                | A lesson cancelled, once: `by`, `cancellation`, `charged`, `usedAllowance`                 |
| `booking lesson moved`                                                    | A lesson moved, once: `by`, `usedAllowance`, and `makeUp` when it replaces a cancelled one |

Family events are attributed to the signed-in user, which lets the pilot compare first-purchase conversion (ALT-009). Both lesson events carry the `enrollmentId`. Late skips are cancellations with `cancellation = family_late`, and the share of cancelled lessons made up is moves with `makeUp = true` over cancellations.

## Invariants The Database Enforces

- **No double booking between holds:** `booking_occurrence_claims` has GiST exclusion constraints on tutor and learner time ranges for active claims. A claim belongs to exactly one of a hold, an extra-lesson proposal time or a class offer; a class offer's claims have no learner yet, so only the tutor constraint applies to them. Hold writers also take per-tutor and per-learner advisory locks and recheck schedules, so a conflicting request fails cleanly instead of on the constraint.
- **One conflict rule for every writer:** the schedule writers in `schedules.service.ts` (classroom editor save, single and series reschedule, series split) run through `BookingConflictGuard`. It takes the same advisory locks, refuses (`409 booking_conflict`) a schedule whose occurrences overlap an active booking claim, and keeps the locks until the write finishes. A hold being written at the same moment either sees the new schedule or makes the schedule write fail. Cancellations only free time and are not guarded.
- **Unreadable schedules are never free time:** occupancy reads schedules with the strict builder (`buildClassSchedulesByIds(..., { strict: true })`), which throws on any failed read instead of returning an empty list. It also counts availability blocks owned by the tutor's or learner's account, which have an owner rather than participants.
- **Prices keep their provenance:** each hold stores, privately, the effective rate and margin settings and pricing hash behind every lesson price, and the enrollment copies it. The slot's `quoteVersion` includes those hashes, so a changed rate or margin is a new quote even when the family price is unchanged.
- **Holds move forward only:** `held` changes to `confirmed`, `expired` or `released`, and releasing a hold deactivates its claims in the same statement.
- **Ledger postings balance:** each posting's lines sum to zero, checked at commit.
- **Credit never goes negative:** available and reserved credit, paid and promotional, are checked per account at commit.
- **Lines match their account:** composite foreign keys tie each line to its posting's account and that account's currency, and all keys include `org_id`.
- **History is append-only:** postings, lines, allocations and `audit_events` reject update, delete and truncate, even from the table owner. Corrections are reversal postings.
- **Ledger audit:** each new posting records the actor, request source, and before-and-after balances in the same transaction. Replaying an operation key does not create another audit entry.
- **Purchase-to-use tracing:** a funding posting can never be allocated beyond what it funded. Lesson use draws on the oldest credit first, and refunds draw on the newest purchase first.
- **Records outlive deletion:** billing tables reference organizations, families, profiles and accounts with `on delete restrict`.

## Testing

```bash
# Unit tests (CI runs these)
pnpm --filter api exec jest src/modules/billing src/modules/booking

# Database invariants (pgTAP), against the local Supabase stack
pnpm test:db supabase/tests/tutoring_billing_ledger.test.sql \
  supabase/tests/classroom_provisioning_worker.test.sql \
  supabase/tests/enrollment_member_sync.test.sql

# Every database-backed API spec, against a disposable local database
LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
  pnpm --filter api test:db
```

`first-monthly-cycle.db.spec.ts` is the API-level end-to-end run of an existing classroom's first monthly cycle on each payment option. It covers:

- dry run, then activation with opening credit;
- the January top-up exactly at the 5-day notice boundary, and the January bill exactly at the 3-day completion cutoff;
- due-soon, due-today and past-due reminders at 09:00 local, including a daylight-saving Sunday in `America/New_York`;
- join coverage moving from covered to payment needed and back to covered after checkout, with the webhook replayed;
- a late adjustment on the next bill;
- a refund of unused credit;
- the ledger invariants.

Fixtures live in `apps/api/test/existing-classroom.db-fixture.ts`.

The database-backed Jest specs skip unless `LEDGER_TEST_DATABASE_URL` is set. The **Database Tests** CI job sets it, so they run on every pull request that changes the API, a shared package or `supabase/`. Keep them independent of today's date: a fixed lesson date must stay in the future or be compared with a fixed clock. The hold spec commits data and deletes its fixture organization afterwards, so never point it at a shared database. When `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` also point at the same local stack (for example by sourcing `apps/api/.env`), it provisions a real classroom from a confirmed booking and checks its members, provider and `classroom_ready` outbox event, then links and unlinks guardians and checks the member sync; otherwise Supabase reads are stubbed and that test is skipped. The worker test (a failed attempt, backoff, a read-only `GET`, then a due retry), the notice recheck at confirmation, the weekly-hours cap and the refused learner sign-in run either way.

## Local Testing With Stripe Test Mode

`supabase/seed.sql` sets up the ICONIC Academy organization (`/i`) for booking:

- **Tutors:** Denise R teaches Math and Science; Barbara Y teaches English Language Arts and Study Skills. Both have one-to-one weekly hours. The other catalog subjects have no tutor, so booking offers them as class requests.
- **Offerings:**
  - Math, Science and Study Skills use the organization-wide lesson-credit offering, paid at Stripe Checkout.
  - English Language Arts is pay-after.
  - Every lesson is 60 minutes at $40 plus a $5 margin. New classes need 2 days' notice.
- **People:**
  - Guardians: `iconicedudev+guardian1@gmail.com` and `iconicedudev+guardian2@gmail.com`.
  - Billing staff: `iconicedudev@gmail.com` (owner) and `iconicedudev+staff1@gmail.com`.
  - Student: `iconicedudev+student1@gmail.com` (Noah H, guardian1's child).
  - Every seed user's password is `Seed123!`.
- **A booked classroom** (from `supabase/seeds/basic-scenarios.sql`): Noah's weekly pay-after English Language Arts class with Barbara Y, already provisioned. Use it to test classroom, lesson-change and billing views without booking first.
- **Family currencies** (also from `basic-scenarios.sql`): AUD and LKR enabled for families; guardian2's family billed in AUD; family pricing rules in AUD (academy), LKR (Math) and AUD (Barbara Y's English); this month's AUD rate locked at US$0.65 per A$.

`supabase db reset` reloads the seed and **erases all local data**.

No payment provider is seeded, because each academy connects its own Stripe account. Pay-after and credit bookings work without Stripe. To test card payments:

1. In your own Stripe account, switch to **test mode** and create a restricted key with the permissions listed under [Own Stripe API key](#own-stripe-api-key-adr-011), or use its test secret key.
2. Forward its webhooks to the local API with the Stripe CLI:
   `stripe listen --forward-to localhost:3001/<org-slug>/webhooks/stripe/accounts`
   and keep the `whsec_...` it prints.
3. Sign in as the owner. Open **Admin → Settings → Payments → Your own Stripe API key**, paste the key, the `whsec_...` signing secret and the test publishable key (`pk_test_...`), and connect. Use **Test the payment form** to check the keys belong to one account.
4. Sign in as a guardian and book Math from **Book a class** (Explore Classes opens it too). At Checkout, use these test cards:
   - `4242 4242 4242 4242`: succeeds;
   - `4000 0025 0000 3155`: asks for authentication;
   - `4000 0000 0000 0002`: declines.

   Use any future expiry date and any CVC.

## End-To-End Flows

Browser (Playwright) and device (Maestro) flows drive the real booking screens against the local seed above. Neither needs Stripe: they stop at the hold for prepaid lessons, and only confirm pay-after bookings.

| Flow                                                                                                                                                         | Web | Mobile |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | --- | ------ |
| Explore Classes opens booking: Math, Science, English Language Arts and Study Skills are bookable, and the other subjects are offered only as class requests | ✓   | ✓      |
| A subject link for a subject nobody teaches is ignored                                                                                                       | ✓   |        |
| Hold a prepaid Math time ($45.00 a lesson), see the payment choice, then release the hold                                                                    | ✓   | ✓      |
| Confirm a pay-after English Language Arts booking (opt-in)                                                                                                   | ✓   | ✓      |
| Move a booked lesson, then cancel it, from Billing (opt-in, with the booking above)                                                                          | ✓   | ✓      |

**Web.** Start local Supabase with the seed applied, then:

```bash
pnpm --filter web test:e2e:booking
BOOKING_E2E_CONFIRM=1 pnpm --filter web test:e2e:booking   # also confirm a booking, then move and cancel a lesson
```

The runner starts its own API (port 3101), web (3100) and a stand-in PostHog flag server (3102), so servers already running on 3000 and 3001 are left alone. It signs in as guardian1 with the seed password and refuses any non-local service.

**Mobile.** Boot an iOS simulator with the development client installed, and keep the local API (3001) and Metro (8081) running against the seeded stack. Then:

```bash
pnpm --filter mobile test:e2e:booking
pnpm --filter mobile test:e2e:booking -- --confirm   # also confirm a booking, then move and skip a lesson
```

The flows sign the simulator in as guardian1 with the emailed code from the local mail sink, so they sign out whoever was signed in. Set `BOOKING_E2E_METRO_URL` if Metro is not on `http://127.0.0.1:8081`. On a new simulator, open the app once and close the developer menu introduction first.

Confirming writes a real booking, classroom and lessons to the seed. Each run books the next free time, so repeated runs keep working; `supabase db reset` clears them.

## Known Limits

- Online payments are Stripe only; PayPal is deferred (ADR-008). Bank debits stay off until DEP-011.
- Staff screens (**Admin → Billing**) take IDs for families, learners, subjects, tutors and guardians rather than search pickers.
- Phone (MOTO) card payments are not supported until DEP-010; staff send a payment link or book from credit on hand instead.
- Legacy payment records (TASK-042) can't be voided or re-linked. Corrections go through staff ledger adjustments and refunds. Refunds of legacy credit are manual payouts, because the Stripe payment may sit on another account.
- The monthly run is throttled in memory per API instance. Generation keys make a second instance's run harmless, but it does repeat the reads.
- `stripe-connect` stays a reserved workspace address, though its Stripe Connect callback page was retired (ADR-030), so an old link can't land on a workspace.

- Notice and weekly hours apply only to new bookings. Existing recurring lessons keep their schedule, and staff schedule writes aren't capped by weekly hours.
- The guard checks schedules against active booking claims only. Two staff-made schedules can still overlap each other, as they always could: group classes and staff workflows rely on that, and a stricter rule would change behavior outside booking. Booked classrooms are protected because their time is claimed while held and taken by their schedule afterwards.
- A tutor change does not add the new tutor to the classroom or its channel; staff do that separately. A withdrawal dated in the future leaves the enrollment active until staff end it, and a pause needs a resume date.
- A past-due pause is recorded and shown, but the schedule and the join check don't enforce it; staff manage the calendar. Past-due booking approvals have no decline action, and the family isn't told when staff approve.
- Tutor pay timing, the short-lesson policy and per-tutor or per-classroom pay overrides are set through the API only; there is no staff screen yet. A recorded tutor payout can't be voided, and a family month with nothing billed never locks tutor pay.
- Tutors' away periods are one-off, and staff aren't notified when one covers booked lessons; the tutor's preview lists them.

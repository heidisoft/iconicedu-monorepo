# ADR-007 — Booked Classroom Provisioning: Leased Queue Plus a Classroom-Ready Event

**Date:** 2026-12-06
**Status:** Proposed

---

## Context

A confirmed tutoring booking must become a usable classroom (learning space, channel, members, meeting and weekly schedule) without staff help (TASK-039 in `plan/feature-tutoring-enrollment-billing-1.md`). The plan proposed publishing a versioned provisioning request through the transactional outbox and event pipeline, and a classroom-ready event once provisioning succeeds.

Building a classroom spans two systems that cannot share a transaction: Prisma writes to Postgres, and Supabase REST upserts that the existing schedule writer and classroom tables depend on. Provisioning must:

- survive partial failure and retry without duplicating rows;
- never run twice at once for one enrollment, whether started by the family's confirmation, a background worker or a staff retry;
- let staff see stuck enrollments and retry one immediately;
- keep the booked time claimed until the classroom's schedule exists; and
- announce the classroom to the family and tutor exactly once, and only when it is usable.

## Decision

Split the two concerns the plan combined.

1. **Provisioning is a leased work queue on `tutoring_enrollments`**, like the other dispatch workers. `claim_classroom_provisioning` claims due pending enrollments with `FOR UPDATE SKIP LOCKED` and a lease, or one named enrollment regardless of backoff (single mode, for confirmation and staff retry). A failure records the attempt and schedules the next with exponential backoff (1 to 60 minutes). A cron job calls the `classroom-provisioning-dispatch` Edge Function every minute, which calls `POST /internal/classroom-provisioning/dispatch`. The build is an idempotent command: row ids derive from the enrollment, so a retry completes a partial classroom.
2. **Readiness is a domain event in the transactional outbox.** The transaction that marks the enrollment provisioned, and releases the hold's claims, also calls `enqueue_event_outbox` with a versioned `classroom_ready` event (`classroom-ready-event.ts`), keyed by enrollment. The event pipeline's activity worker turns it into the existing `class.schedule.created` activity. That activity already renders, pushes and emails in each recipient's timezone, and uses the same dedupe key as the schedule writer, so a classroom is announced once. Booking provisioning tells the schedule writer not to publish its own inline, non-durable announcement.

The same worker run also syncs guardians of booked classrooms when `family_links` change. A trigger marks the enrollment, and `claim_enrollment_member_sync` claims it under a separate lease.

## Alternatives considered

| Option                                                            | Why rejected                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provisioning request through the outbox (the plan's proposal)     | The event pipeline's retry, dead-letter and job kinds are built for notifications and activity. A provisioning job would need its own job kind and handler there, and staff retry and "stuck enrollment" views would have to read pipeline internals. Enrollment-row state keeps the status, attempts, last error and backoff next to the booking they belong to. |
| Announce from the schedule writer, as staff-created classrooms do | That publish runs outside any transaction and logs and swallows failures, so a classroom could be ready with no notification, or be announced before its claims were released.                                                                                                                                                                                    |
| A new `booking.classroom.ready` activity type                     | It would need a new verb across shared types, the mobile renderer, push copy and preferences. The existing `class.schedule.created` activity already says what the family and tutor need.                                                                                                                                                                         |

## Consequences

### Positive

- The provisioned state and its announcement commit together, so subscribers never miss a ready classroom and are never told about one that isn't ready.
- New subscribers, such as a tutor digest or analytics, read the versioned `classroom_ready` event without changing booking.
- Confirmation, the worker and staff retry share one claim, so they never collide.

### Negative / trade-offs

- Two queue mechanisms exist: enrollment-row leases for provisioning and member sync, and `event_pipeline_jobs` for activity. Each has its own retry policy.
- Member sync removes guardian rows outright, as the staff classroom editor does, and manages only guardian-kind members.

### Risks

- A classroom that keeps failing stays queued at the one-hour cap. Staff must watch `GET /booking/:orgId/admin/enrollments/provisioning`.
- The `classroom_ready` payload is a contract: add fields, never repurpose them, and bump `version` for breaking changes.

## References

- [Tutoring Booking and Billing](../operations/tutoring-booking-billing.md)
- `supabase/migrations/20261206105000_classroom_provisioning_worker.sql`, `20261206108000_enrollment_member_sync.sql`
- `apps/api/src/modules/booking/classroom-provisioning.service.ts`, `classroom-ready-event.ts`, `classroom-member-sync.service.ts`

---
goal: Diagnose and remediate Supabase production write amplification and disk IO exhaustion
version: 1.0
date_created: 2026-12-19
last_updated: 2026-12-19
owner: IconicEdu platform maintainers
status: 'In progress'
tags: [infrastructure, postgres, supabase, observability, performance, reliability]
---

# Introduction

![Status: In progress](https://img.shields.io/badge/status-In%20progress-yellow)

This plan identifies the source of abnormal `activity_feed_items` tuple churn, prevents no-op projection writes, adds durable pipeline observability, and reclaims event-pipeline index and heap bloat without coupling destructive maintenance or replica removal to application deployment. Production evidence collected on 2026-12-19 showed a 0% Disk IO Balance, 100% table and index cache-hit rates, no long-running or blocking queries, approximately 61.5 million tuple writes on `activity_feed_items` over six days for approximately 14,200 live rows, and approximately 1.24 GB occupied by `event_pipeline_jobs` plus `event_pipeline_logs` in a 1.54 GB database.

## 1. Requirements & Constraints

Implementation checkpoint: the conditional projection RPC, repeat-safe mark-read filters,
dispatch metrics, redacted diagnostic collector and retention batch log metrics are implemented.
Retention metrics preserve the original JSON response contract. Production attribution
and cron verification are complete. Post-deployment observation and physical maintenance remain pending.

Production investigation confirmed the primary defect: the legacy stale-activity
cleanup still references `class_session_completion_votes`, which is absent in
production. Its notification update occurs before that failure, so the transaction
rolls back and rewrites the same 3,245 eligible rows on subsequent dispatches.
The observed 6,490 dead tuples match two row versions per eligible row. The cron
schedule contains one active entry per dispatcher and the hourly retention job.
Migration `20261219150200_fix_stale_activity_cleanup_rollback.sql` removes the
obsolete completion logic while retaining the RPC contract. Phase 4 production
observation and physical maintenance remain pending deployment.

Review follow-up: the regression now renames the obsolete table within a rolled-back
test transaction. Failed projection results enter the existing retry path, partial
writes remain visible, already projected events are skipped, and intentional
refreshes reset the projection attempt budget. The claim trigger records prior
status and expired lease counts without changing claim RPC results. Concurrent
projection testing uses two local database sessions and verifies actual lock
contention before the first transaction commits. Retention metrics are emitted as
Postgres logs rather than changing the public JSON contract.

- **REQ-001**: Attribute every `activity_feed_items` insert, semantic update, and no-op conflict to a projection invocation and source activity event without logging payloads, user data, tokens, SQL literals, or database credentials.
- **REQ-002**: Preserve the existing idempotency keys `recipient_profile_id,dedupe_key` and `recipient_profile_id,source_event_id` and preserve all legitimate semantic updates to an existing projected row.
- **REQ-003**: Prevent a replayed projection whose semantic row is unchanged from creating a new PostgreSQL row version or advancing `updated_at`/`updated_by`.
- **REQ-004**: Measure claimed event-pipeline jobs by `job_kind`, prior status, resulting status, lease attempt, and rows claimed so repeated claims can be distinguished from expected retries.
- **REQ-005**: Measure retention work by table, rows deleted, batch count, elapsed time, and whether the configured batch ceiling was reached using Postgres log entries. Retain the existing public JSON result.
- **REQ-006**: Provide an operator query that reports live tuples, dead tuples, inserts, updates, HOT updates, deletes, sequential scans, relation size, index size, last vacuum, and last analyze for the four affected public tables.
- **REQ-007**: Reclaim bloated indexes with concurrent operations that keep normal reads and writes available.
- **REQ-008**: Treat heap compaction and read-replica removal as separately approved operational actions, never as automatic migrations or application deploy steps.
- **SEC-001**: Monitoring output must contain only aggregate counts, durations, enum-like status/job-kind values, table names from a fixed allowlist, and opaque event/job IDs when correlation is required.
- **SEC-002**: Any new database function must revoke execution from `public`, `anon`, and `authenticated`, grant only to `service_role`, use a fixed `search_path`, and accept no dynamic table or SQL input.
- **CON-001**: Never edit an existing Supabase migration; all database changes use a unique forward migration.
- **CON-002**: Supabase migrations remain the schema source of truth; Prisma requires no model change unless a new table or API-consumed column is introduced.
- **CON-003**: Do not run `VACUUM FULL`, `CLUSTER`, non-concurrent `REINDEX`, replica deletion, or production statistics reset during implementation or CI.
- **CON-004**: Do not use the Supabase API load balancer as Prisma `DATABASE_URL` or `DIRECT_URL`.
- **CON-005**: Production maintenance requires verified PITR or a completed scheduled backup and an explicit maintenance approval.
- **GUD-001**: Diagnose and stop write amplification before reclaiming physical space; otherwise the bloat will immediately return.
- **GUD-002**: Use the existing `AnalyticsService`, NestJS structured logging conventions, Postgres logs, and Supabase reports instead of adding a second telemetry vendor.
- **PAT-001**: Follow the existing lease-based, idempotent event pipeline and forward-only retention function replacement patterns.

## 2. Implementation Steps

### Implementation Phase 1 — Establish repeatable evidence

- GOAL-001: Convert the one-time production investigation into safe, repeatable diagnostics and establish a pre-change baseline.

| Task     | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Completed | Date       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ---------- |
| TASK-001 | Add `scripts/inspect-production-pipeline.mjs`. Invoke the authenticated `supabase inspect db` commands `db-stats`, `outliers`, `long-running-queries`, `blocking`, `vacuum-stats`, `table-stats`, and `traffic-profile` with `--linked`; parse their JSON output; retain only aggregates for `activity_events`, `activity_feed_items`, `event_pipeline_jobs`, and `event_pipeline_logs`; redact query text; and exit nonzero when a command fails. The script must perform no SQL mutation. | ✅        | 2026-12-19 |
| TASK-002 | Add root package script `inspect:production:pipeline` that runs `node scripts/inspect-production-pipeline.mjs`. Add a unit test using fixture command output that proves query text and connection information are absent from the rendered report.                                                                                                                                                                                                                                         | ✅        | 2026-12-19 |
| TASK-003 | Capture a baseline with TASK-001 after confirming the CLI is linked to project `yneiylhtjuvraivkeone`. Record the timestamp, PostgreSQL statistics-reset age, live/dead tuple counts, tuple-write counters, relation/index sizes, cache-hit rates, and active cron schedule in the implementation PR description; do not commit a production data dump or point-in-time report.                                                                                                             | Partial   |            |
| TASK-004 | Add fixed diagnostic SQL to `docs/operations/notification-retention.md` for `pg_stat_user_tables`, `pg_stat_user_indexes`, `pg_total_relation_size`, `pg_stat_activity`, `cron.job`, and `cron.job_run_details`. Queries must be read-only and restricted to the four affected public tables and the documented pipeline cron jobs.                                                                                                                                                         | ✅        | 2026-12-19 |

Phase 1 completion criteria: `pnpm inspect:production:pipeline` returns a redacted report; fixture tests prove redaction; the PR records a baseline without raw SQL, credentials, payloads, or user data; and the cron schedule is verified against the expected per-minute dispatchers and hourly `notification-job-retention` job.

### Implementation Phase 2 — Instrument projection, claims, and retention

- GOAL-002: Make projection replays, duplicate conflicts, retry loops, and cleanup volume observable before changing write behavior.

| Task     | Description                                                                                                                                                                                                                                                                                                                                                                              | Completed | Date       |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ---------- |
| TASK-005 | Extend `apps/api/src/lib/activity-feed/projector/project-activity-events.ts` so one projection invocation records `eventsLoaded`, `eventsProjected`, `eventsFailed`, `recipientRowsAttempted`, and elapsed milliseconds. Record event type and projection attempt but never payload or rendered content. Emit one aggregate analytics event per invocation, not one event per recipient. | ✅        | 2026-12-19 |
| TASK-006 | Extend `apps/api/src/modules/events/event-pipeline.service.ts` to record aggregate claim and completion metrics grouped by `job_kind`, prior status, resulting status, and attempt bucket. Emit API claim/completion aggregates and database statement-level prior-status and expired-lease counts. Reuse `AnalyticsService`; keep existing error semantics unchanged.                   | ✅        | 2026-12-19 |
| TASK-007 | Instrument the existing private batch helper with per-table PostgreSQL log metrics (`batches`, `rows_deleted`, `ceiling_reached`, `elapsed_ms`), preserving the public JSON response contract. Preserve every current retention predicate, lock timeout, privilege grant, and cron schedule.                                                                                             | ✅        | 2026-12-19 |
| TASK-008 | Add focused unit tests for projector and event-pipeline aggregation, including success, partial failure, retry, and zero-work cases. Run the existing retention safety suite and claim logging trigger regression while retaining all existing deletion-safety assertions.                                                                                                               | ✅        | 2026-12-19 |

Phase 2 completion criteria: tests prove bounded aggregate telemetry, no per-recipient telemetry, no sensitive payloads, correct retry attribution, and unchanged retention eligibility.

### Implementation Phase 3 — Eliminate no-op projection updates

- GOAL-003: Preserve projection correctness while preventing unchanged conflict rows from producing dead tuples and index churn.

| Task     | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Completed | Date       |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ---------- |
| TASK-009 | Add a uniquely timestamped forward migration defining `public.upsert_activity_feed_projection(...)`. Implement `INSERT ... ON CONFLICT ... DO UPDATE` for both existing conflict keys. The `DO UPDATE` branch must execute only when a semantic column is `IS DISTINCT FROM` its excluded value. Exclude `created_at`, `created_by`, `updated_at`, and `updated_by` from the equality decision; preserve original creation fields; change update fields only for a semantic update; return `(id, write_action)` where `write_action` is `inserted`, `updated`, or `unchanged`. Apply SEC-002 privileges. | ✅        | 2026-12-19 |
| TASK-010 | Replace the generic Supabase `.upsert()` in `upsertProjectionRow` with the typed RPC from TASK-009. Increment invocation counters for `inserted`, `updated`, and `unchanged`; preserve the RPC row identity and notification preparation by source event.                                                                                                                                                                                                                                                                                                                                                | ✅        | 2026-12-19 |
| TASK-011 | Add database tests that project the same semantic row twice and assert identical tuple location and `updated_at` on the second call; then alter one semantic field and assert one update, preserved creation fields, and the expected conflict-key behavior for rows with and without `dedupe_key`.                                                                                                                                                                                                                                                                                                      | ✅        | 2026-12-19 |
| TASK-012 | Add API tests that replay a projected event and retry a failed event, plus SQL tests for two events sharing an intentional dedupe key and a concurrent identical projection. Assert content, read state, identity, retry counts and idempotency.                                                                                                                                                                                                                                                                                                                                                         | ✅        | 2026-12-19 |

Phase 3 completion criteria: identical projection replay creates no new tuple version; semantic changes still update exactly once; both unique-key paths are tested; all existing activity-feed and notification tests pass.

### Implementation Phase 4 — Correct retry or cron amplification demonstrated by evidence

- GOAL-004: Remove any repeated claim/projection loop proven by the Phase 1–3 telemetry without weakening delivery guarantees.

| Task     | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Completed | Date       |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ---------- |
| TASK-013 | Observe production telemetry for at least 24 hours after Phase 3. Calculate per-job-kind ratios: claims per terminal completion, failed-to-pending transitions, expired leases, projection attempts per source event, and unchanged projection writes. Attach aggregate ratios to the PR or follow-up issue; attach no event payloads or user identifiers.                                                                                                           |           |            |
| TASK-014 | If any job kind has more than 1.10 claims per terminal completion outside explicit failure retries, add a forward migration and API change that corrects that job kind's lease/status transition. The correction must use the existing row lock and dedupe key, must not change another job kind, and must include a concurrency database test with two simultaneous claimers. If no job kind exceeds 1.10, close TASK-014 as not required with the measured ratios. |           |            |
| TASK-015 | If any source event reaches more than one successful `activity.project` completion, introduce a fenced projection claim and compare-and-set completion tied to that claim, while allowing intentional event refreshes. Add a race test proving one successful projector. If no duplicate successful completion exists, close TASK-015 as not required with the measured evidence.                                                                                    |           |            |
| TASK-016 | Verify `cron.job` contains exactly one active entry for each documented dispatcher and exactly one `notification-job-retention` entry at `41 * * * *`. Add a forward migration that unschedules duplicates by job name before scheduling the canonical entry only if duplicates exist; otherwise close TASK-016 as verification-only.                                                                                                                                | ✅        | 2026-12-19 |

Phase 4 completion criteria: measured claim and projection ratios are documented; every threshold breach has a scoped fix and concurrency regression test; cron has one canonical row per job.

- **TASK-025**: Completed 2026-12-19 — remove obsolete completion-vote processing from `run_stale_activity_cleanup`, preserve the RPC signature, and verify the first cleanup succeeds with the legacy table absent and the second writes zero rows. Production deployment and verification are pending.

### Implementation Phase 5 — Reclaim bloat with availability gates

- GOAL-005: Reduce index and heap bloat only after write amplification is controlled and recovery prerequisites are verified.

| Task     | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Completed | Date       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- | ---------- |
| TASK-017 | Re-run TASK-001 after seven stable days. Maintenance may proceed only when `activity_feed_items` write-counter deltas, after the initial cleanup, are consistent with measured legitimate traffic and at least 90% below the pre-fix per-minute rate (compare identical statistics-reset epochs and use absolute writes per minute when no feed rows are inserted), no unexpected duplicate projection success exists, retention logs show `ceiling_reached=false`, Disk IO Balance is above 50%, and replica lag is below 30 seconds if a replica exists. Otherwise stop and return to Phase 4. |           |            |
| TASK-018 | Create an operator-only maintenance runbook section in `docs/operations/notification-retention.md`. Require a current PITR recovery point or completed scheduled backup, a low-traffic window, baseline relation sizes, active-session/lock checks, replica-lag checks, one operation at a time, abort criteria, and post-operation API read/write smoke tests.                                                                                                                                                                                                                                  | ✅        | 2026-12-19 |
| TASK-019 | Rebuild bloated non-constraint indexes on `event_pipeline_logs` and `event_pipeline_jobs` one at a time with `REINDEX INDEX CONCURRENTLY`. For unique/constraint-backed indexes, create a replacement index concurrently, validate uniqueness, attach or swap it in an explicitly approved maintenance step, and remove the old index only after verification. Record before/after index sizes and query plans.                                                                                                                                                                                  |           |            |
| TASK-020 | Run `VACUUM (ANALYZE)` on the four affected tables after index maintenance. Do not run `VACUUM FULL` when reusable free space is sufficient or the heap bloat ratio is at most 2.0. If heap bloat remains above 2.0 and consumes more than 250 MB, schedule a separate approved maintenance event for an online repack supported by the hosted platform; use `VACUUM FULL` only when no supported online rewrite exists and downtime is explicitly approved.                                                                                                                                     |           |            |
| TASK-021 | Compare relation sizes, index sizes, cache hit rates, dead tuples, query latency, Disk IO Balance, API error rate, and replica lag after each operation. Stop immediately if replica lag exceeds five minutes, API errors exceed the pre-maintenance baseline by 1 percentage point, or a blocking lock persists for more than 30 seconds.                                                                                                                                                                                                                                                       |           |            |

Phase 5 completion criteria: index bloat is reduced with concurrent operations; statistics are current; no unapproved exclusive rewrite occurs; post-maintenance API reads and writes pass; before/after measurements are recorded outside the repository or in the PR.

### Implementation Phase 6 — Decide replica retention separately

- GOAL-006: Remove the unused read replica only through an independent cost/resilience decision.

| Task     | Description                                                                                                                                                                                                                                                                                                                                                 | Completed | Date |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ---- |
| TASK-022 | Use Supabase API logs and reports over seven days to count requests served by the load-balancer and replica redirect identifiers. Confirm production `DATABASE_URL`, `DIRECT_URL`, `SUPABASE_URL`, and `NEXT_PUBLIC_SUPABASE_URL` target primary endpoints as expected. Record aggregate counts only.                                                       |           |      |
| TASK-023 | If replica-served application requests are zero and PITR is enabled with a verified restore window, prepare a separate change record describing cost savings, loss of geographic read redundancy, removal of the load-balancer endpoint, rollback by redeploying a replica, and post-removal smoke checks. Do not remove the replica in the application PR. |           |      |
| TASK-024 | After explicit operator approval, remove the replica in Supabase, verify the primary remains healthy, run Railway API health/read/write checks, and confirm no application configuration references the removed load-balancer or replica endpoint.                                                                                                          |           |      |

Phase 6 completion criteria: the replica decision is evidence-based, independently approved, and does not block the write-amplification remediation.

## 3. Alternatives

- **ALT-001**: Upgrade compute immediately. Rejected as the first action because it increases the disk IO budget without correcting the measured write amplification and bloat.
- **ALT-002**: Route Prisma through the Supabase API load balancer. Rejected because the load balancer is an HTTP Data API endpoint, not a PostgreSQL connection endpoint, and cannot preserve transaction/read-after-write semantics for Prisma.
- **ALT-003**: Run `VACUUM FULL` immediately. Rejected because it takes `ACCESS EXCLUSIVE` locks, produces WAL for logged tables, can increase replica lag, and does not prevent bloat from recurring.
- **ALT-004**: Delete all historical pipeline rows immediately. Rejected because notification-delivery rows are a dedupe ledger and the documented retention windows protect retry and support behavior.
- **ALT-005**: Remove the replica as the performance fix. Rejected as a primary remediation because the live evidence points to write churn and bloated pipeline relations; replica removal is a separate cost/resilience choice.

## 4. Dependencies

- **DEP-001**: Authenticated Supabase CLI linked to production project `yneiylhtjuvraivkeone` for read-only diagnostics.
- **DEP-002**: Existing `AnalyticsService` and server-side structured logging in `apps/api`.
- **DEP-003**: `pg_stat_statements`, PostgreSQL statistics views, Supabase Database Reports, and cron metadata available in the hosted project.
- **DEP-004**: Verified PITR or completed scheduled backup before physical maintenance.
- **DEP-005**: Supabase platform confirmation that an online repack mechanism is supported before choosing it for heap compaction.

## 5. Files

- **FILE-001**: `scripts/inspect-production-pipeline.mjs` — new redacted read-only production diagnostic collector.
- **FILE-002**: `scripts/inspect-production-pipeline.test.mjs` — fixture-based parsing and redaction tests.
- **FILE-003**: `package.json` — expose `inspect:production:pipeline`.
- **FILE-004**: `apps/api/src/lib/activity-feed/projector/project-activity-events.ts` — projection counters and conditional RPC call.
- **FILE-005**: `apps/api/src/lib/activity-feed/projector/project-activity-events.spec.ts` — projection replay and telemetry tests.
- **FILE-006**: `apps/api/src/modules/events/event-pipeline.service.ts` — aggregate claim/completion telemetry.
- **FILE-007**: `apps/api/src/modules/events/event-pipeline.service.spec.ts` — retry, lease, and aggregation tests.
- **FILE-008**: `supabase/migrations/20261219150000_activity_projection_write_control.sql` — conditional projection RPC and privileges.
- **FILE-009**: `supabase/migrations/20261219150100_pipeline_retention_metrics.sql` — batch log metrics without changing the public result or retention predicates.
- **FILE-010**: `supabase/tests/notification_job_retention.test.sql` — retention metrics and safety regression tests.
- **FILE-011**: `supabase/tests/activity_projection_idempotency.test.sql` — tuple-version and semantic-update database tests.
- **FILE-012**: `docs/operations/notification-retention.md` — diagnostics, thresholds, maintenance gates, and recovery/rollback runbook.
- **FILE-013**: `docs/operations/push-notifications.md` — projection write semantics and telemetry interpretation.
- **FILE-014**: `supabase/migrations/20261219150200_fix_stale_activity_cleanup_rollback.sql` — root-cause fix.
- **FILE-015**: `supabase/migrations/20261219150300_pipeline_claim_observability.sql` — claim status and expired lease log metrics.
- **FILE-016**: `apps/api/scripts/test-activity-projection-concurrency.mjs` — local two-session contention regression.
- **FILE-017**: `apps/api/src/lib/activity-feed/activity-publisher.ts` — reset attempt budget on deliberate refresh.

## 6. Testing

- **TEST-001**: Run `node --test scripts/inspect-production-pipeline.test.mjs`; assert deterministic aggregate output and absence of raw SQL, URLs, credentials, payloads, and identifiers not explicitly allowlisted.
- **TEST-002**: Run focused API tests for the projector and event pipeline; assert metric counts for success, retry, lease expiry, partial failure, unchanged replay, and zero-work invocations.
- **TEST-003**: Run the database tests for projection idempotency and notification retention against a reset local Supabase database.
- **TEST-004**: Run `pnpm guard:activity-feed-writes` to retain single-writer ownership of direct feed inserts/upserts.
- **TEST-005**: Run `pnpm lint:affected`, `pnpm typecheck:affected`, and `pnpm test:affected` during implementation.
- **TEST-006**: Run `supabase db reset`, the relevant `supabase test db` suite, and `pnpm run ci` before handoff.
- **TEST-007**: In preview, enqueue one event, replay it, force one retry, and verify one feed row, one semantic write, bounded telemetry, correct terminal job status, and no duplicate notification.
- **TEST-008**: During maintenance, run API health, authenticated read, and controlled write smoke tests before and after each concurrent index operation; verify no sustained blocking lock and acceptable replica lag.
- **TEST-009**: Run `pnpm test:db:projection-concurrency` against the disposable local Supabase database. Verify the second session waits for the first insert and returns the same item ID with `unchanged`.

## 7. Risks & Assumptions

- **RISK-001**: A conditional upsert can suppress a legitimate update if the semantic comparison omits a user-visible column; database tests must enumerate every projected semantic column.
- **RISK-002**: Added telemetry can itself create cost or noise; aggregate once per invocation and prohibit payloads and per-recipient events.
- **RISK-003**: Concurrent index rebuilding still consumes CPU, IO, temporary disk, and WAL and may prolong the exhausted IO condition.
- **RISK-004**: Heap bloat may remain after concurrent index maintenance; physical size reduction may require an online repack or approved downtime.
- **RISK-005**: Statistics counters reset on restart or failover; every comparison must include the statistics-reset timestamp and normalize rates by elapsed time.
- **RISK-006**: Replica lag can rise sharply during maintenance; apply TASK-021 abort thresholds between individual operations.
- **RISK-007**: Removing the replica removes the API load-balancer endpoint and geographic read redundancy even if current traffic is zero.
- **ASSUMPTION-001**: Production schema and function metadata identify the stale-cleanup rollback defect. Post-deployment counter deltas must confirm the observed churn has subsided.
- **ASSUMPTION-002**: Activity events can be refreshed deliberately through the existing `refreshOnDedupe` publisher path, which resets the projection state and attempt budget. Identical completed-event deliveries can be skipped.
- **ASSUMPTION-003**: Current retention windows and notification-delivery dedupe semantics are correct and must remain unchanged unless separately specified.
- **ASSUMPTION-004**: The hosted Supabase project continues to expose the statistics required by the diagnostic CLI and Dashboard reports.

## 8. Related Specifications / Further Reading

- [Notification job retention](../docs/operations/notification-retention.md)
- [Push notification pipeline](../docs/operations/push-notifications.md)
- [Reminder and event pipeline](../docs/operations/reminders.md)
- [Local event-pipeline testing](../docs/operations/local-event-pipeline-testing.md)
- [Supabase compute and disk](https://supabase.com/docs/guides/platform/compute-and-disk)
- [Supabase high disk IO troubleshooting](https://supabase.com/kb/troubleshooting/exhaust-disk-io)
- [PostgreSQL routine vacuuming](https://www.postgresql.org/docs/current/routine-vacuuming.html)
- [PostgreSQL REINDEX](https://www.postgresql.org/docs/current/sql-reindex.html)

# Notification Job Retention

Last Updated: 2026-11-23

The `notification-job-retention` pg_cron job deletes old **operational** rows
left behind by the event, notification, push, and reminder pipelines. It keeps
database size bounded without touching anything users see.

- Defined in `supabase/migrations/20261115000000_notification_job_retention.sql`;
  retention windows last changed in
  `supabase/migrations/20261123000100_shorten_pipeline_history_retention.sql`.
- Runs `select public.purge_notification_job_history();` at minute 41 of every hour.
- Deployed by the normal migration step (`supabase db push`) in preview and
  production CI. Both CI cron-verification steps fail if the job is missing or
  misconfigured.
- Regression test: `supabase/tests/notification_job_retention.test.sql`
  (`supabase test db` on a disposable local database).

## What Is Purged

| Table                           | Deleted when                                                                                                                                                               | Why that window is safe                                                                                                                                                                                                                                          |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `event_pipeline_logs`           | `created_at` older than 7 days                                                                                                                                             | Diagnostic only. Since 2026-11-23 the API logs only failures and suppressions, never successes.                                                                                                                                                                  |
| `event_pipeline_jobs`           | terminal `reminder.reconcile` older than 7 days; other `succeeded`/`suppressed`/`canceled` older than 30 days; `notification.deliver` and `dead_letter` older than 90 days | `notification.deliver` rows are the per-recipient push dedupe ledger, so they are kept well past any prepare retry window. Terminal reconcile rows are history only (the dedupe index covers active rows); 7 days stays above the repair pass's 6-hour cooldown. |
| `event_outbox`                  | `processed`/`canceled` older than 30 days, `dead_letter` older than 90 days, and no live (`pending`/`leased`/`failed`) job                                                 | `enqueue_event_outbox()` re-queues on conflict anyway, so deleting a processed row does not change re-emission behavior.                                                                                                                                         |
| `reminder_dispatch_logs`        | `created_at` older than 90 days                                                                                                                                            | Only used by the admin activity feed's reminder detail.                                                                                                                                                                                                          |
| `reminder_jobs`                 | `succeeded`/`canceled`/`dead_letter`, updated more than 90 days ago, and occurrence (or `run_at`) more than 90 days ago                                                    | Reconcile only regenerates occurrences from `now() - 3 days`, so a deleted dedupe key can never be re-created and re-sent.                                                                                                                                       |
| `scheduled_messages`            | `sent`/`canceled` older than 30 days                                                                                                                                       | Sent rows already exist as real messages; `failed` rows are kept because senders can still see and retry them.                                                                                                                                                   |
| `cron.job_run_details`          | `end_time` older than 7 days                                                                                                                                               | pg_cron run history; the per-minute dispatchers add roughly 10k rows a day.                                                                                                                                                                                      |
| Any of the above (soft-deleted) | `deleted_at` older than 30 days                                                                                                                                            | Already hidden from every reader.                                                                                                                                                                                                                                |

Rows in `pending`, `leased`, or retryable `failed` states are **never** deleted,
whatever their age.

## What Is Not Purged (Yet)

The admin Job activity page can display workspace-scoped record totals and
estimated row data per job type when the PostHog flag `admin-job-storage` is on
([ADR-034](../decisions/034-one-feature-flag-mechanism-posthog-only.md)). These estimates exclude shared indexes and free space. They are separate
from the recent activity sample and from physical database size.

User-facing notification content is out of scope for this job:
`activity_events`, `activity_feed_items`, `notification_preferences`, and
`push_tokens`. Expiring classroom rows already have their own jobs
(`classroom-calls-retention`, `cleanup-live-session-browser-links`,
`expired-meeting-admissions`).

## Operating It

Each run deletes at most `p_batch_size × p_max_batches` rows per table (defaults
5,000 × 20). It uses `FOR UPDATE SKIP LOCKED` and a 5-second `lock_timeout`, so it
never blocks the per-minute workers. A large first backlog drains over a few
hourly runs.

Inspect recent runs:

```sql
select start_time, status, return_message
from cron.job_run_details
where jobid = (select jobid from cron.job where jobname = 'notification-job-retention')
order by start_time desc
limit 10;
```

Per-table counts are written to the Postgres log as
`purge_notification_job_history: {...}`. To see them directly, or to drain a
backlog faster, run it manually as an admin:

```sql
select public.purge_notification_job_history(10000, 100);
```

To change a retention window, add a new forward migration that replaces
`public.purge_notification_job_history`. Never edit the original migration.

## Reclaiming Disk Space After A Backlog

Purging rows does not shrink tables: Postgres reuses the freed space, but the
dashboard's "space used" only drops once a table is rewritten. After a large
backlog has been purged, reclaim the space once:

1. Drain the backlog until every count in the result is `0`:

   ```sql
   select public.purge_notification_job_history(10000, 50);
   ```

2. Verify a current backup, available temporary disk capacity, sustained normal
   write rates, and the maintenance prerequisites below. Measure individual
   index sizes and bloat before choosing indexes to rebuild. Run `REINDEX INDEX
CONCURRENTLY` for one confirmed bloated index at a time, outside a transaction,
   then run `VACUUM (ANALYZE)` on the affected tables. Check application health,
   database locks, and replication lag between operations. Heap rewrites require
   a separate maintenance window because `VACUUM FULL` takes an `ACCESS EXCLUSIVE`
   lock for its duration.

3. With a read replica attached, each rewrite of a logged table streams its
   new size as WAL and replays the exclusive lock on the replica. Check lag
   between tables:

   ```sql
   select application_name, pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn)) as lag
   from pg_stat_replication;
   ```

The provisioned disk size cannot be reduced; reclaiming space lowers usage and
growth, not the provisioned disk.

## Diagnosing Write Amplification Before Maintenance

The stale activity cleanup now marks expired unread feed items only. Session
completion expiry is handled by `run_class_session_completion_expiry_sweep`.
Previously the cleanup updated feed rows and then referenced an obsolete
completion-votes table. A failed transaction rolled back the read-state changes
while generating tuple churn on each subsequent reminder dispatch. The original
RPC result fields remain available for rolling deployments.

Run the redacted repository diagnostic before choosing a maintenance action:

```bash
pnpm inspect:production:pipeline
```

The command uses the authenticated, linked Supabase CLI and emits only aggregate
database statistics for `activity_events`, `activity_feed_items`,
`event_pipeline_jobs`, and `event_pipeline_logs`. It omits query text, connection
information, payloads, and user data.

For a focused SQL check, compare logical churn and physical size together:

```sql
select relname,
       n_live_tup,
       n_dead_tup,
       n_tup_ins,
       n_tup_upd,
       n_tup_hot_upd,
       n_tup_del,
       seq_scan,
       last_autovacuum,
       last_autoanalyze,
       pg_size_pretty(pg_total_relation_size(relid)) as total_size
from pg_stat_user_tables
where schemaname = 'public'
  and relname in (
    'activity_events',
    'activity_feed_items',
    'event_pipeline_jobs',
    'event_pipeline_logs'
  )
order by pg_total_relation_size(relid) desc;

select stats_reset from pg_stat_database where datname = current_database();
```

Since `20261219150000_activity_projection_write_control.sql`, activity projection
returns `inserted`, `updated`, or `unchanged`. An identical replay does not advance
`xmin` or `updated_at`, which prevents idempotent retries from producing dead tuples.

The retention helper emits `pipeline_retention_batch` Postgres log entries with
the table, deleted rows, batch count, elapsed milliseconds and batch ceiling
status. Existing callers continue to receive the original per-table counts.

The `pipeline_claim` Postgres log records claim counts grouped by job kind and
prior status, including expired leases. The API emits `api activity projection
completed` with source event and job IDs, attempt bucket and aggregate write
counts, including writes completed before a failed projection. Failed projections
enter the normal retry/dead-letter path.

Inspect index sizes and active blocking sessions without returning query text:

```sql
select relname, indexrelname, idx_scan,
       pg_size_pretty(pg_relation_size(indexrelid)) as index_size
from pg_stat_user_indexes
where schemaname = 'public'
  and relname in ('activity_events', 'activity_feed_items',
                  'event_pipeline_jobs', 'event_pipeline_logs');

select count(*) filter (where state = 'active') as active_sessions,
       count(*) filter (where cardinality(pg_blocking_pids(pid)) > 0) as blocked_sessions
from pg_stat_activity where datname = current_database();

select jobname, schedule, active from cron.job
where jobname like 'edge-function-%' or jobname = 'notification-job-retention';

select j.jobname, d.status, count(*) as runs
from cron.job_run_details d join cron.job j using (jobid)
where (j.jobname like 'edge-function-%' or j.jobname = 'notification-job-retention')
  and d.start_time >= now() - interval '24 hours'
group by j.jobname, d.status;
```

Do not compact while abnormal writes continue. Before maintenance, require a
current PITR recovery point or completed scheduled backup, Disk IO Balance above
50%, replica lag below 30 seconds, no blocking lock, and retention runs that no
longer hit their batch ceiling. Prefer `REINDEX INDEX CONCURRENTLY` for bloated
non-constraint indexes. Run `VACUUM (ANALYZE)` afterward. Treat an online repack
or `VACUUM FULL` as a separately approved operation with explicit downtime and
rollback planning.

Record baseline sizes, query latency, API errors and replica lag. Stop if lag
exceeds five minutes, API errors increase by one percentage point, or a blocking
lock persists over 30 seconds. Inspect invalid indexes after an interrupted
concurrent rebuild. Verify API health, authenticated reads and a controlled write
after each operation. Keep the previous index available until its replacement
is valid where a manual index replacement is needed.

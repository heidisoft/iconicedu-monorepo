# ADR-031 — One audit log for the whole product, shown to admins, staff and everyone else, with structured logs from pino

**Date:** 2026-12-21
**Status:** Proposed

---

## Context

The product records who did what in several unrelated places, each built for one feature:

| Table                               | Written by                                           | Shape                                                                                         | Who can read it                                                                     |
| ----------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `org_audit_events`                  | `recordOrgAuditEvent` and several database functions | `actor_account_id`, `action`, `target_type`, `target_id`, `details`                           | Admins with `audit.view` ([ADR-013](013-member-rules-and-org-audit-log.md))         |
| `billing_audit_events`              | Billing, booking and payment services                | `actor_kind`, `actor_id`, `action`, `target_id`, `reason`, `request_source`, before and after | Billing staff, with a CSV export ([ADR-008](008-organization-payment-providers.md)) |
| `profile_change_events`             | Profile and family settings, onboarding, schedules   | `entity_table`, `entity_id`, `operation`, before and after                                    | No screen                                                                           |
| `channel_live_session_audit_events` | Live sessions                                        | `actor_profile_id`, `action`, `target_profile_id`, `metadata`                                 | No screen                                                                           |
| `auth_telemetry_events`             | Onboarding                                           | `event_key`, `payload`                                                                        | No screen                                                                           |

These logs disagree on how they name the actor (account, profile or a kind plus an id), how they store changes, whether a reason is required, and whether rows can be changed. Each needs its own writer, permission check, list endpoint and screen. ADR-013 kept billing separate because billing needs fields the organization log lacked. That was a fair reason when there were two logs. With five, the cost has grown.

Some needs no table meets today:

- **Staff** see the history of a family, classroom or booking only if they hold the billing permission. Nothing shows the history of a record to everyone allowed to open it.
- **Families, tutors and students** cannot see anything done to their account or on their behalf. A guardian cannot see that a credit was adjusted or that a card was removed. A tutor cannot see who changed their pay or their cancellation terms.
- **Operators** cannot follow one request from its HTTP log line to the changes it made. The API logs with Nest's default `Logger`: plain text lines, no levels a log store can filter, no redaction. The request id kept in `AsyncLocalStorage` ends up in one line inside a string.

The audit log and the application log answer different questions. The audit log is a durable record that a person can read: "who changed this family's price, and why?" The application log is operational, short-lived output for engineers: "why did this request take four seconds?" Both should share one request id, so one can lead to the other.

## Decision

### 1. One append-only table, `audit_events`, is the record of every change that matters

A new forward migration creates `public.audit_events`:

| Column                          | Purpose                                                                                                                            |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `id`                            | `uuid`, primary key                                                                                                                |
| `occurred_at`                   | When the change happened, `timestamptz`                                                                                            |
| `org_id`                        | The organization, nullable only for account-level events (for example a password change)                                           |
| `actor_kind`                    | `account`, `system`, `provider` (a Stripe or Zoom webhook) or `job` (cron, event pipeline)                                         |
| `actor_account_id`              | The account that acted. Required when `actor_kind = 'account'`                                                                     |
| `actor_role`                    | The role the actor acted in, where the writer knows it (`staff`, `guardian`, `tutor`)                                              |
| `actor_label`                   | The actor's display name at the time, so the log stays readable after an account is deleted or renamed                             |
| `on_behalf_of_account_id`       | Set when staff act for someone else, for example booking for a family                                                              |
| `action`                        | A dotted verb from the catalog (§2), for example `family_credit.adjusted`                                                          |
| `target_type`, `target_id`      | The record changed, for example `family`, `classroom`, `booking`, `role`                                                           |
| `family_id`                     | The family the change is about, found from the target or a billing row when the writer doesn't pass it                             |
| `subject_account_ids`           | `uuid[]`: the people the change is about, who may see it in **Your activity** (§4)                                                 |
| `reason`                        | Free text. Required for actions the catalog marks `reason_required` (every money change, as `billing_audit_events` requires today) |
| `before_values`, `after_values` | `jsonb` snapshots of the fields that changed, never whole rows                                                                     |
| `details`                       | `jsonb` for anything else: names, counts, provider ids                                                                             |
| `source`                        | `web`, `mobile`, `api`, `webhook`, `job` or `database`                                                                             |
| `request_id`                    | The request id from the API's request context (§6), so a log line and an audit row can be matched                                  |

The table is append-only:

- `anon` and `authenticated` have no grants, and RLS is on with no policies. Only the API reads it, as every table is read ([ADR-004](004-api-first-frontend-boundary.md)).
- A trigger rejects `UPDATE` and `DELETE` for every role. The only exceptions are the retention function (§7) and the erasure function (§8), which set a transaction-local flag the trigger checks.
- Indexes: `(org_id, occurred_at desc, id)` for the admin log, `(target_type, target_id, occurred_at desc)` for record history, GIN on `subject_account_ids` for Your activity, and `(actor_account_id, occurred_at desc)`.
- If volume calls for it, the table is range-partitioned by month on `occurred_at`. The column set does not change.

### 2. A catalog in the database names every action and who may see it

`public.audit_actions` is seeded by migrations and referenced by `audit_events.action` through a foreign key, so neither the API nor a database function can record an action nobody declared. Each row holds:

- `action`, `category` (`access`, `billing`, `booking`, `classroom`, `integration`, `messaging`, `moderation`, `profile`, `safeguarding`, `security`, `staffing`);
- `reason_required`;
- `visible_to_subjects`: whether the people in `subject_account_ids` may see it. A check constraint keeps it false for every safeguarding action, such as `conversation.audited` or `message_report.viewed`, so reviewing someone's messages is never shown to them;
- `record_history`: whether it appears in the history of its target for anyone who can open that target;
- `retention`: `standard` (7 years), `security` (2 years) or `financial` (7 years, never shortened by an organization setting).

`packages/shared-types` exports the actions the API records as a union (`ApiAuditAction`), the categories, and the read-side VM (`AuditEventVM`), so web and mobile can label events without importing each other. The foreign key refuses any action the catalog lacks, so a missing seed fails the write in tests.

### 3. One way to write: `AuditService` in the API, `record_audit_event` in the database

- **API.** `AuditService.record(event, tx)` fills `request_id`, `source` and the actor kind from the request context, so callers pass only the action, target, subjects, reason and before/after. When the change goes through a Prisma transaction, the audit row is written inside the same transaction. A change and its record commit together or not at all. That removes the gap ADR-013 accepted ("the audit write happens after the change and is not in the same transaction"). `recordOrgAuditEvent` stays for code that writes through the Supabase service client and now inserts into `audit_events`.
- **One set of rules for every insert.** A `BEFORE INSERT` trigger on `audit_events` fills in `actor_label`, finds `family_id`, counts a targeted account among the subjects, refuses a missing reason where the catalog needs one, and drops secret-looking keys. A Prisma insert, a Supabase insert and the SQL function behave the same.
- **Database.** `public.record_audit_event(...)`, `security definer`, or a direct insert into `audit_events`, is how database functions record. It runs inside the function's own transaction, so the guarantee is the same.
- **Never from a frontend.** Web and mobile do not write audit rows. They call the API, and the API records the change.
- **What not to put in.** `before`, `after` and `details` never hold secrets, tokens, API keys, card data, message text, passwords or free-text notes about a child. They hold field names, ids, amounts, statuses and display names. `AuditService` drops keys on a deny list shared with the logger's redaction list (§6), and a unit test fails if a known secret field reaches an event.
- **Reads are recorded too.** Opening something sensitive is an action: viewing a reported message, auditing a conversation, exporting the audit log, revealing a guardian's contact details.

### 4. Who sees what

Every read goes through one API module, `audit`, which applies the catalog:

| Reader                                                    | Screen                                                                                  | Sees                                                                                                                                                                                                                                                                                                  |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owners and admins, or any role granted `audit.view`       | **Admin → Audit log** (web)                                                             | Every event in the organization, filtered by category and actor, and exportable as CSV. Billing events also need `billing.view` ([ADR-014](014-granular-billing-permissions.md)). Safeguarding events stay visible to `audit.view`, as they are today, so the people who review messages are overseen |
| Staff who can open a record                               | **History** tab on a person or a classroom (web); **History** from My families (mobile) | Events on that target whose action is marked `record_history`, limited to categories their permissions already cover: billing needs `billing.view`, role changes `audit.view` or `roles.manage`. A person's history includes their family's. Never safeguarding                                       |
| Everyone, including guardians, students, tutors and staff | **Your activity** under account settings (web and mobile)                               | Events where they are the actor, or are in `subject_account_ids` and the action is `visible_to_subjects`. A guardian also sees events whose subjects include a child they look after                                                                                                                  |
| Platform operators                                        | No product screen                                                                       | Direct SQL through the service role for support and incidents. Each such query is logged as described in the operations guide                                                                                                                                                                         |

The list endpoints page by `(occurred_at, id)`: `GET /audit/:orgId`, `/audit/:orgId/export`, `/audit/:orgId/history/:target/:id` and `/audit/:orgId/me`. They replace `GET /org-audit/:orgId`. `audit.view` keeps its meaning; no permission is added.

Sign-ins, sign-outs and failed sign-ins already live in Supabase Auth's own audit log (`auth.audit_log_entries`), so the product does not keep a second copy. **Your activity** shows a person their own recent sign-ins, sign-outs, password resets and session revocations from there (`GET /audit/:orgId/me/sign-ins`). Auth does not record failed password attempts in that table, and a project can keep Auth's audit log out of the database; then the section is left out. The catalog declares `security` actions for changes made through the API (email, password, sessions revoked); the API records them as those flows move behind it.

### 5. Existing logs move into `audit_events`

In stages, with new forward migrations and never edits to existing ones:

1. **Done:** create `audit_actions` and `audit_events`, seeding the catalog with every action recorded today.
2. **Done:** copy the history of `org_audit_events`, `billing_audit_events`, `profile_change_events` and `channel_live_session_audit_events` into `audit_events`, with the same ids. Account ids are resolved from profiles where the old table stored a profile id. Billing actions become `billing.<action>`, live-session actions `live_session.<action>`, and profile changes `profile.created|updated|deleted` with only the fields that changed.
3. **Done, then removed:** while writers moved, each old table copied every new row into `audit_events` with an `AFTER INSERT` trigger. About 70 billing call sites write inside their own transactions, and several read the log as state (duplicate checks, approvals, the past-due checks in `past-due.ts`), so the copy let them move one at a time.
4. **Done:** the API's own organization events (`recordOrgAuditEvent`) and the reads that check them write and read `audit_events` directly.
5. **Done:** billing writes `audit_events` through `recordBillingAudit` (`apps/api/src/modules/audit/billing-audit.ts`) in its own transactions, and its state reads query `audit_events` by action and target. Billing keeps its vocabulary (`actorKind`, a bare action, a request source); the helper maps it to the shared columns and back, so billing screens keep their shape. Live sessions, the profile trigger and the organization's database functions write `audit_events` directly. `20261227080000_retire_older_audit_logs.sql` then drops the four old tables. A billing action no migration declared is declared on first use, hidden from families, rather than failing the money change it records.

Tables that are part of a feature's own workflow stay as they are: `message_report_events` and `support_request_events` are timelines on a report or request, `payment_provider_events` deduplicates webhooks, and `activity_events`, `event_outbox` and `event_pipeline_*` drive the activity feed and notifications. Each still writes an `audit_events` row when a person changes something through it.

### 6. pino is the application logger, joined to the audit log by request id

The API replaces Nest's default `ConsoleLogger` with **pino** through **`nestjs-pino`** (`pino-http` underneath):

- One JSON line per entry to stdout, which Railway collects. Fields: `level`, `time`, `msg`, `context` and `requestId`, plus `orgId` and `authUserId` when known, all taken from the existing `AsyncLocalStorage` request context so callers do not pass them.
- `pino-http` writes the one request-completed line that `RequestLoggingInterceptor` builds by hand now. The interceptor keeps only its PostHog capture.
- `redact` removes `req.headers.authorization`, `req.headers.cookie`, the Stripe signature header, and `password`, `secret`, `token`, `apiKey`, `clientSecret` and similar fields, from the same deny list `AuditService` uses. Requests log only their method and path: query strings, which can carry link tokens, are stripped from log lines and from analytics.
- A caller's `x-request-id` is kept only if it looks like one (1–128 characters of letters, digits and `._:-`), because it is written to logs and audit rows.
- `pino-pretty` only in local development. Level from `LOG_LEVEL`, default `info`.
- Existing `new Logger(Context)` calls keep working, because `nestjs-pino` implements Nest's `LoggerService`. There are about 40.
- `AuditService.record` also writes a `debug` line with the action, target and audit id, so an engineer reading logs can find the matching audit row.

Edge functions (`supabase/functions/*`) are thin bridges to the API. A shared helper (`supabase/functions/_shared/request-log.ts`) gives each run a request id (`<function>:<uuid>`), logs the same JSON fields, and sends the id as `x-request-id`, so one request id follows a cron run into the API.

Logs are not a substitute for the audit log. They are kept for days, are not filtered by organization, and nobody outside engineering reads them.

### 7. Retention

A daily `pg_cron` job (`audit-event-retention`) deletes events past their category's retention through `purge_expired_audit_events()`, the only path besides erasure that the append-only trigger allows. Financial events keep 7 years. An organization can ask for longer, never shorter: at least 7, 10 or 15 years for all its events (`org_audit_settings`), set on the Admin audit log by someone with `audit.view` and `settings.general`, and recorded as `audit.retention_changed`. The purge keeps an event until both its minimum and the organization's choice have passed.

### 8. Erasure

When an account is erased, `erase_account_from_audit(account_id)` sets `actor_label` to "Deleted user", removes the account from `subject_account_ids`, and clears name fields in `details`. It keeps `actor_account_id`, which is a bare id with no profile left behind it, so the record of what happened stays intact. Financial events keep the amounts and ids that bookkeeping law requires.

### 9. Release

Writing to `audit_events` is always on, because it records changes the product already makes. The **History** tabs (web, and from My families on mobile), **Your activity** with its sign-ins (web settings and the mobile Account screen), and the retention setting are new user-facing screens, behind a catalogued flag `enable-activity-history` that defaults off; mobile reads it from PostHog with no build-time fallback. The Admin audit log is already generally available (its `enable-member-policies` flag was retired) and switches to `audit_events` without a flag.

**As built (2026-12-26).** The flag was removed before release, because nothing here was live yet. The History tabs, Your activity, Sign-ins and the retention setting are always available, under their permissions.

## Alternatives considered

| Option                                                                      | Why rejected                                                                                                                                                                                                                                                                            |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep one table per feature and add a "union all" view to read them together | Five writers, five shapes and five permission checks remain. The view cannot be indexed for record history or Your activity, and every new feature adds a sixth table.                                                                                                                  |
| Use application logs as the audit log (pino to a log store, query there)    | Log stores keep entries for days or weeks, are not append-only, cannot be filtered by organization permissions, and are outside the database the API authorizes against. Showing a guardian their activity from a log vendor would send personal data to another processor.             |
| A generic row-change trigger on every table (`supa_audit`-style)            | It records what changed but not who or why. The API writes with the service role, so the trigger sees the same database user every time. Passing the actor through `set_config` breaks with pooled connections. It also records every column, including ones that must never be logged. |
| `pgaudit`                                                                   | It records SQL statements for database administrators, not business actions a person can read. The actor is always the service role. It may still help platform operations later, alongside this log.                                                                                   |
| An external audit-log service (for example WorkOS Audit Logs)               | Another processor for data about children and families, a per-event cost, and reads that cannot use the API's existing permission checks without copying them.                                                                                                                          |
| A hash chain over events for tamper evidence                                | The append-only trigger and service-role-only access cover the threats we have now. A chain makes partitioning, retention and erasure harder. It can be added later as a column without changing writers.                                                                               |
| winston as the logger                                                       | Slower and less used with Nest than pino. Redaction and request-scoped child loggers need extra code.                                                                                                                                                                                   |
| Nest 11's `ConsoleLogger` with `json: true`                                 | No dependency, but no redaction, no HTTP request logging and no child loggers bound to a request. We would rebuild what `nestjs-pino` already does.                                                                                                                                     |
| OpenTelemetry logs and traces now                                           | No collector or backend is in place. pino can send to OpenTelemetry later through a transport without changing call sites.                                                                                                                                                              |

## Consequences

### Positive

- One writer, one schema, one permission check and one export for every change in the product.
- A change and its audit row commit in the same transaction, both from the API and from database functions, including the older logs' writers through their copy triggers.
- Staff see the history of the records they work on. Families, tutors and students see what was done to their account.
- Safeguarding reviews stay hidden from the person reviewed, because visibility is declared per action in the database, not decided in each screen.
- An audit row and the API log line for the same request share a request id.
- Logs become structured JSON with redaction, filterable by level, organization and request in Railway.

### Negative / trade-offs

- `audit_events` becomes the largest table and the hottest insert path. Partitioning by month may be needed sooner than for other tables.
- The action catalog lives in a migration, and the API's own actions also in shared-types. The foreign key fails a write whose action was never declared, so tests catch a missing seed.
- Billing loses its separate table, the reason ADR-013 gave for keeping it apart. The required reason and before/after values carry over through `reason_required` and the shared columns, and financial retention gets its own category.
- Three new dependencies in the API (`nestjs-pino`, `pino-http`, `pino`), plus `pino-pretty` for development.
- Admins without `billing.view` no longer see billing in the one log they have; billing staff still have the billing audit page.

### Risks

- **Personal data in `before`, `after` or `details`.** Mitigation: the shared deny list, a unit test with known secret fields, field-level snapshots instead of whole rows, and code review of each new action.
- **Showing a subject an event they must not see.** Mitigation: `visible_to_subjects` defaults to false in the catalog, safeguarding actions are false by rule, and a pgTAP test checks every `safeguarding` action.
- **Slower writes inside transactions.** Each insert runs the prepare trigger: a few primary-key lookups to find the family and the actor's name. Mitigation: one narrow insert per change, and indexes limited to the read paths.
- **Losing readability of migrated rows.** Old `details` shapes differ. Mitigation: the migration maps known fields into `before_values`/`after_values`, and the API falls back to the action name in plain words for any it cannot describe.
- **An undeclared billing action becomes private by default.** Copied rows with a new action are hidden from families until a migration declares the action with its real visibility.

## References

- [ADR-004](004-api-first-frontend-boundary.md): API-first frontend data boundary
- [ADR-008](008-organization-payment-providers.md): billing audit events
- [ADR-010](010-org-roles-and-permissions.md), [ADR-012](012-granular-permissions-and-editable-builtin-roles.md), [ADR-014](014-granular-billing-permissions.md): permissions the readers use
- [ADR-013](013-member-rules-and-org-audit-log.md): the organization audit log this replaces
- [ADR-016](016-review-support-and-hosting-follow-roles.md): reviewing private messages
- `apps/api/src/lib/org/audit-log.ts`, `apps/api/src/modules/billing/billing-audit.controller.ts`
- `apps/api/src/observability/`: request context and request logging
- `supabase/migrations/20261227070000_unified_audit_log.sql`; the older logs: `20261212110000_org_member_policies_and_audit_log.sql`, `20261205121000_billing_audit_events.sql`
- `apps/api/src/modules/audit/`, `apps/api/src/observability/logger.ts`, [Audit log operations guide](../operations/audit-log.md)
- pino: https://getpino.io, nestjs-pino: https://github.com/iamolegga/nestjs-pino

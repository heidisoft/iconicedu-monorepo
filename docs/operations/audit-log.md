# Audit Log And Application Logs

**Last Updated:** 2026-12-21

One record of every change that matters, shown to admins, staff and everyone else
([ADR-031](../decisions/031-one-audit-log-for-everyone.md)), and the API's structured logs.
Migrations: `20261227070000_unified_audit_log.sql` (the log), `20261227080000_retire_older_audit_logs.sql`
(the older logs moved in) and `20261227090000_audit_retention_setting.sql` (longer retention).

## Where Changes Are Recorded

| Table                | What it holds                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `audit_actions`      | Every action that may be recorded: its category, whether it needs a reason, who may see it and how long it is kept       |
| `audit_events`       | Every recorded change. Append-only, read only by the API (service role), with no foreign keys so it outlives its subject |
| `org_audit_settings` | How long each organization keeps its log beyond the minimums                                                             |

Each event has an actor (`actor_kind` is `account`, `system`, `provider` or `job`), the actor's name
at the time (`actor_label`), an `action` from the catalog, a target (`target_type`, `target_id`), the
family it concerns (`family_id`), the people it concerns (`subject_account_ids`), a `reason`, the
fields that changed (`before_values`, `after_values`), `details`, a `source` and the API `request_id`.

A `BEFORE INSERT` trigger fills in the actor's name, finds the family from the target or a billing
row, counts a targeted account among the subjects, refuses a missing reason where the catalog needs
one, and drops secret-looking keys (`password`, `token`, `apiKey`, `clientSecret`, message text and
similar). Updates and deletes are refused for every role.

### The older logs

`org_audit_events`, `billing_audit_events`, `profile_change_events` and
`channel_live_session_audit_events` are retired. Their history was copied into `audit_events` with
the same ids, and their writers now write `audit_events` directly:

- Billing code calls `recordBillingAudit(tx, …)` (`apps/api/src/modules/audit/billing-audit.ts`) in
  its own transaction. Billing keeps its vocabulary (`actorKind` staff/guardian/tutor/system/stripe,
  a bare action, a request source); the helper stores `billing.<action>`, the actor's role, and the
  request source in `details`. Billing screens read the log back in that shape with
  `toBillingAuditRow`. Billing decisions read as state (approvals, duplicates, past-due choices)
  query `audit_events` by `action` and `target_id`.
- Live sessions record `live_session.<action>`.
- The `record_profile_change` trigger records `profile.created|updated|deleted` with only the fields
  that changed.
- The organization's database functions (moderation, community, dedicated staff, family contacts)
  insert into `audit_events` with `source = 'database'`.
- A billing action no migration declared (some are built at run time) is added to the catalog on
  first use, hidden from families, rather than failing the money change it records. Declare new
  billing actions in a migration with their real visibility.

Tests can't delete from `audit_events`. Each test works in its own organization, so leftover rows do
not interfere; billing specs read them with `billingAudit(tx)` from `apps/api/test/billing-audit.ts`.

## Who Sees What

| Reader                                      | Where                                                                                                                          | Sees                                                                                                                                            |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Anyone with `audit.view`                    | **Admin → Settings → Audit log** (`GET /audit/:orgId`, CSV at `/export`)                                                       | Every category; billing only with `billing.view`. Downloading the CSV is recorded as `audit.exported`                                           |
| Anyone who can open a person or a classroom | **History** tab on web people and classrooms; **History** on mobile from My families (`GET /audit/:orgId/history/:target/:id`) | Events marked `record_history` about that record. Billing needs `billing.view`, role changes `audit.view` or `roles.manage`. Never safeguarding |
| Everyone                                    | **Your activity** in settings, web and mobile (`GET /audit/:orgId/me`)                                                         | What they did, and actions marked `visible_to_subjects` about them, their children or their family. Never safeguarding                          |
| Everyone                                    | **Sign-ins** under Your activity (`GET /audit/:orgId/me/sign-ins`)                                                             | Their own last 30 sign-ins, sign-outs, password resets and session revocations, read from Supabase Auth's `auth.audit_log_entries`              |

The History tabs, Your activity, Sign-ins and the retention setting have no feature flag: they are
available as soon as the API is deployed, under the permissions above.

Sign-ins are not copied into `audit_events`: Supabase Auth already keeps them. Auth does not record
failed password attempts there. A project that keeps Auth's audit log out of the database (a
Supabase Auth setting) gets `available: false`, and the screens leave the section out.

## Recording A Change

- **API code using Prisma:** `AuditService.record(input, tx)` inside the transaction that makes the
  change. The change and its record commit together. `AuditService` is global; inject it.
- **API code using the Supabase service client:** `recordOrgAuditEvent(supabase, input)` from
  `apps/api/src/lib/org/audit-log.ts`.
- **Database functions:** `public.record_audit_event(p_org_id => ..., p_action => ..., ...)`.
- **Never** from web or mobile: they call the API.

Put field names, ids, amounts, statuses and display names in `before`, `after` and `details`.
Never secrets, tokens, card data, message text or free-text notes about a child.

### Adding an action

1. Add it to `audit_actions` in a new forward migration, with its category, `reason_required`,
   `visible_to_subjects`, `record_history` and `retention`. A safeguarding action can never be visible
   to its subjects (a check constraint refuses it), and billing actions are kept as financial records.
2. If the API records it, add it to `API_AUDIT_ACTIONS` in `packages/shared-types/src/vm/audit.ts`.
3. Give it a sentence in `apps/api/src/modules/audit/audit-describe.ts`; otherwise the action name is
   shown in plain words.

## Retention And Erasure

The `audit-event-retention` pg_cron job runs `purge_expired_audit_events()` daily at 04:17. The
minimums: security events 2 years; everything else, including financial events, 7 years.

An organization can keep its log longer, never shorter: **Admin → Settings → Audit log → Keep the
audit log for** (at least 7, 10 or 15 years; `GET`/`PUT /audit/:orgId/retention`). Reading it needs
`audit.view`; changing it also needs `settings.general`, and each change is recorded as
`audit.retention_changed`. The purge keeps an event until both its minimum and the organization's
choice have passed.

`erase_account_from_audit(account_id)` keeps what happened and drops who it was: the actor's name
becomes "Deleted user", the account leaves every subject list, and name fields leave `details`. The
bare account id stays. Both functions are the only paths the append-only trigger allows.

## Application Logs

The API logs with pino through `nestjs-pino`: one JSON line per entry on stdout, which Railway
collects. `NODE_ENV=development` pretty-prints.

- Every line carries `requestId`, and `authUserId` and `route` once known, from the request context.
- `pino-http` writes one `request completed` line per request with the method, the path without its
  query string, the status and `responseTime`. 4xx log at `warn`, 5xx at `error`.
- Authorization headers, cookies, Stripe signatures and secret-looking fields are redacted.
- A caller's `x-request-id` is kept only if it is 1–128 characters of `A-Z a-z 0-9 . _ : -`;
  otherwise the API makes one. The same id is returned in the `x-request-id` header and stored on
  audit events, so a log line leads to the changes it made.
- `LOG_LEVEL` sets the level (`info` by default, `silent` under tests).

Supabase edge functions (`supabase/functions/*`) log the same JSON shape through
`supabase/functions/_shared/request-log.ts`. Each run makes a request id (`<function>:<uuid>`), logs it
on every line, and sends it to the API as `x-request-id`, so one id follows a cron run from the edge
function's logs into the API's logs and onto the audit events it caused. A failed run answers with `error: 'failed'` and its
request id, never the error itself; the detail is in the logs under that id.

Logs are for engineers and are kept only as long as Railway and Supabase keep them. They are not an
audit trail.

## Checking It Locally

```bash
supabase test db supabase/tests/audit_events.test.sql
LIVE_SUPABASE_TESTS=1 pnpm --filter api exec jest audit.live.db
pnpm --filter api exec jest src/modules/audit src/observability
```

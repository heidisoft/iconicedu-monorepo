# Message Reports And Moderation

**Last Updated:** 2026-12-21

How anyone reports a message, who handles the report, and what they can do about it (ADR-028 §5
and §10). Migration: `20261226210000_message_reports.sql`. API:
`apps/api/src/modules/message-reports`.

## Reporting

**Report message** is in the message menu on web and mobile, for every message except your own,
including in conversations you can only read. The reporter picks a reason and can add a note.

The API reads the message as the reporter, so row-level security decides what they can report. It
keeps a copy of the message and up to five messages on each side that the reporter can see. In a
support channel the copy stays inside the same thread, because the messages around it belong to
other families. Editing or deleting the message later does not change the copy.

The person who wrote the message is not told. Reporting the same message again while the first
report is open changes nothing.

## Who Handles A Report

| Report                                                            | Needs                  | Default roles       |
| ----------------------------------------------------------------- | ---------------------- | ------------------- |
| Any other reason                                                  | `messages.moderate`    | Owner, Admin, Staff |
| "A child may not be safe", or a message in a confidential request | `support.confidential` | Owner               |

- Handlers get an in-app notification, a push and an email. These say only that there is a report,
  and people cannot turn them off.
- Nobody handles a report about themselves. It is not in their list and they are not notified.
- If the only `support.confidential` holder is the person reported, a child-safety report goes to
  the other `messages.moderate` holders. A report from inside a confidential support request never
  does, because it would reveal the request.

**Known limit.** If nobody else can handle a report, it is saved but nobody is notified or can open
it. The API logs `report <id> has nobody to handle it`. Every organization should have at least two
people with `support.confidential`.

## Handling A Report

Staff use **Admin → Channels → Reported messages** (`/[orgSlug]/admin/moderation`). There is no
mobile queue: the notification appears in the mobile inbox, and the report is handled on the web.

| Action         | What it does                                                                                     | Also needs     |
| -------------- | ------------------------------------------------------------------------------------------------ | -------------- |
| Remove message | Deletes the message and the copies of it in notifications. Retention then applies as usual       | —              |
| Pause posting  | Stops the person writing, reacting or editing for 1 hour, 1, 3, 7 or 30 days. Support stays open | —              |
| Suspend        | Suspends the account until someone restores it                                                   | `users.remove` |
| Close          | Closes every open report of the message at the same level. Dismissed if nothing was done         | —              |

- Owners cannot be paused or suspended. Only an owner can do either to an admin or a member of
  staff.
- An open report is the only way to remove someone else's direct or group message.
- Pauses and suspensions are listed on the same page, where they can be ended early.
- Every action is written to the report's history and to `audit_events` ([audit log](audit-log.md)). Opening a report from
  a direct or group message is recorded too, at most once per person and report every 30 minutes.
  The audit log never includes the reason, so its readers cannot tell which reports are
  confidential.

## Retention

A reported message, its files and its earlier versions are held while any report of it is open.
After a report closes, its copy and note are erased once the organization's retention period has
passed ([Deleted Message Retention](deleted-message-retention.md)). The report itself, its outcome
and its history stay.

## Sending Limits

`take_rate_limit()` counts per account in the database, so the limits hold however many API
instances are running. Past a limit the API answers 429 with a sentence for the person. The numbers
are in `apps/api/src/lib/org/rate-limit.ts`.

| Action                                 | Limit       |
| -------------------------------------- | ----------- |
| Sending or scheduling messages         | 30 a minute |
| Starting conversations                 | 20 a day    |
| Starting conversations, staff profiles | 200 a day   |
| Reporting messages                     | 20 a day    |

## Rollout

`enable-message-reports` controls **Report message** and new reports. Handling existing reports,
pauses and the sending limits do not depend on it: they run as soon as the migration and API are
deployed. Before turning it on, check that at least two people hold `messages.moderate` and two
hold `support.confidential`.

```sql
-- Open reports, oldest first. Do not paste evidence or notes into tickets.
select id, org_id, is_confidential, created_at from message_reports
 where status = 'open' order by created_at;

-- People who cannot post right now.
select org_id, account_id, ends_at from posting_restrictions
 where lifted_at is null and ends_at > now();
```

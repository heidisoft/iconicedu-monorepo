# Deleted Message Retention

**Last Updated:** 2026-12-21

What happens to a message after someone edits or deletes it, and how long it can still be
audited (ADR-028 §5). Migration: `supabase/migrations/20261226140000_message_history_and_retention.sql`.

## What Is Kept

| What                       | Where                                                | Who can read it                                     |
| -------------------------- | ---------------------------------------------------- | --------------------------------------------------- |
| The text before each edit  | `message_revisions`, written by a trigger on edit    | Only the API, for a conversation audit              |
| A deleted message          | Its own rows, in place; `messages.deleted_at` is set | Members see "Message deleted"; auditors see content |
| Files of a deleted message | Storage, until the purge queues them                 | Auditors, through the API                           |

Nothing is copied when a message is deleted: row-level security already hides deleted
messages from everyone, so the content waits where it is.

## How Long

Each organization sets **Settings → Member rules → Keep deleted messages and edits for**: 7, 30, 90, 180
or 365 days, 30 by default (`org_member_policies.policies.messaging.deletedMessageRetentionDays`,
read by `deleted_message_retention_days(org_id)`).

The `deleted-message-retention` pg_cron job runs `purge_deleted_message_content()` daily at
03:43 UTC. For every message deleted longer ago than its organization's period it:

1. queues the message's storage files in `storage_purge_queue`, unless another message still
   uses the same file;
2. deletes its payload, file, reaction and revision rows, and clears the thread snippet copied
   from it;
3. sets `messages.content_purged_at`. The message row stays, so replies and counts still line up.

Revisions of messages that still exist are deleted after the same period.

The API erases the queued files at the end of each scheduled-message dispatch run
(`apps/api/src/lib/messages/erase-queued-files.ts`).

## Not Purged

- Copies of message text in activity-feed items and notifications. They follow
  [notification retention](notification-retention.md).
- Messages in an open report, with their files and earlier versions. They wait until every report
  of the message is closed. The copy a report keeps is erased one retention period after the report
  closes; see [Message Reports](message-reports.md#retention).
- Community posts that were never published. They are not messages, so the `held-post-retention` job
  erases them after the same period; see [Community Channels](community-channels.md#retention).
- Copies in notifications are removed early when a moderator removes the message through a report.

## First Run On Production

The first run erases the content of **everything deleted more than the retention period
ago**, which before this release was kept forever. Check the count first:

```sql
select count(*) from public.messages
 where deleted_at < now() - interval '30 days' and content_purged_at is null;
```

## Operating It

```sql
-- Run it now; returns {"messages": n, "revisions": n, "reports": n}.
select public.purge_deleted_message_content();

-- Files still waiting to be erased.
select count(*) from public.storage_purge_queue;
```

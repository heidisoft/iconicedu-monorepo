# Channel Audiences And Announcements

**Last Updated:** 2026-12-20

How people come to be in a channel, how automatic channels stay in step, and how every
organization gets its Announcements channel (ADR-028 §1, §8). Migrations:
`20261226160000_channel_audiences.sql`, `20261226170000_org_announcements.sql` and
`20261226190000_channel_directory.sql`.

## Join Modes

| `channels.join_mode` | Who is in it                                                                  | Can people leave? |
| -------------------- | ----------------------------------------------------------------------------- | ----------------- |
| `invite`             | The people staff add. The default.                                            | Groups only       |
| `open`               | Whoever joins from **Browse channels**. Only its audience can find it.        | Yes               |
| `automatic`          | Everyone in its audience, kept in step by the database. Announcements use it. | No                |

`channels.audience_kinds` lists the kinds of people a channel is for (`guardian`, `educator`,
`student`, `staff`); null means everyone. It is read only for open and automatic channels; when
set it must name at least one kind and never `system` (`channels_audience_fits_join_mode`).
Direct messages, groups, support, class-request and classroom channels are always `invite`
(`channels_join_mode_fits_kind`); the admin form offers open and automatic for General and
Announcements channels only.

Someone counts as being in an audience once they have finished signing up and while their account
is active (`is_channel_audience_member()`).

## Keeping Automatic Channels In Step

`sync_automatic_channel_members(channel, profile)` adds the people an automatic channel is missing
and soft-deletes members who no longer belong. Someone who comes back gets their old row restored,
so their read state comes back too. It returns `{added, removed}`.

It runs:

- from triggers on `profiles` (kind, deletion), `accounts` (status, deletion, finishing sign-up) and
  `channels` (join mode, audience, status), for the rows that changed; and
- nightly, from the `automatic-channel-members` pg_cron job at 03:53 UTC, over every automatic
  channel. This repairs anything the triggers couldn't see, such as a restored backup or a bulk
  fix made with triggers disabled.

Staff can still mark members as managers on an automatic channel. Saving the channel form never
removes anyone from it.

## Announcements Bootstrap

`ensure_org_announcements(org)` creates an Announcements channel for an organization that has
none: automatic, for parents, tutors and staff, staff-only posting, no threads or reactions. The
`orgs_create_announcements` trigger calls it for every new organization, and the migration ran it
once for every existing one. An organization that already had one keeps it; the migration made it
automatic for the kinds of people already in it, so nobody new is reached by surprise.

Students are not added unless staff add them to the audience.

## Checks

The job is scheduled:

```sql
select jobname, schedule, active from cron.job where jobname = 'automatic-channel-members';
```

Recent runs:

```sql
select status, start_time, end_time, return_message
from cron.job_run_details
where jobid = (select jobid from cron.job where jobname = 'automatic-channel-members')
order by start_time desc
limit 5;
```

Every organization has one Announcements channel:

```sql
select o.id
from public.orgs o
where not exists (
  select 1 from public.channels c
  where c.org_id = o.id and c.purpose = 'announcements' and c.deleted_at is null
);
```

Repair one channel by hand (returns how many were added and removed):

```sql
select public.sync_automatic_channel_members('<channel-id>'::uuid, null);
```

## Related

- [Deleted Message Retention](deleted-message-retention.md)
- [ADR-028](../decisions/028-conversation-types-and-one-access-rule.md)

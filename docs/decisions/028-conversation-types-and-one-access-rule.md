# ADR-028 — Conversation types with fixed rules, and one place that decides access

**Date:** 2026-12-20
**Status:** Accepted (all phases built 2026-12-21). Before release, the production checks TASK-001 and TASK-017 must be run; the community pilot has not started.

Builds on [ADR-004](004-api-first-frontend-boundary.md), [ADR-006](006-private-message-safeguarding.md),
[ADR-013](013-member-rules-and-org-audit-log.md), [ADR-015](015-messaging-access-follows-roles.md) and
[ADR-016](016-review-support-and-hosting-follow-roles.md). It changes ADR-015: reading
direct messages moves from `messages.view` to a new permission, and `messages.moderate` no longer
reaches into direct messages by default.

The work is in [plan/feature-conversation-standardization-1.md](../../plan/feature-conversation-standardization-1.md),
which also holds the evidence for the problems below.

---

## Context

A conversation is described today by `kind`, `purpose`, `visibility`, `posting_policy_kind`,
`allow_threads` and `allow_reactions`. The admin form lets staff combine them freely. Three things
are wrong with this.

1. **Most of the settings do nothing.** Posting policy, threads and reactions are saved and shown,
   but neither the database nor the API reads them. A parent can post in an owners-only
   announcements channel.
2. **Access is decided in many places that disagree.** Row-level security, `messages.service.ts`,
   scheduled sending, reactions, pins, the web pages and mobile each have their own check. The web's
   staff read-only check always returns `false`, so staff opening someone else's direct message get
   a composer that the API then refuses.
3. **Direct database writes bypass the API's rules.** Every tutor counts as a manager of every
   conversation, so a tutor can add themselves to any private direct message. A member can delete
   the text of someone else's message.

The academy needs direct messages staff can audit, group messages, announcements, general channels,
classroom channels, a support queue, and possibly public community channels. Each has different
rules, and children use the same product.

## Decision

### 1. Seven conversation types, each with a preset

Staff choose a **type**. The type fixes the rules that must not vary and sets defaults for the rest.
The type is worked out from the existing `kind` and `purpose` columns, so there is no third column
to keep in step. Only one new `purpose` value is added: `community`.

| Type           | Who is in it                                    | Who can post                           | Threads   | Reactions | Staff can change                           |
| -------------- | ----------------------------------------------- | -------------------------------------- | --------- | --------- | ------------------------------------------ |
| Direct message | Exactly two people                              | Both                                   | On        | On        | Archive only                               |
| Group message  | 3 to 9 people                                   | All of them                            | On        | On        | Archive, convert to a private channel      |
| Announcement   | Everyone, or chosen roles; filled automatically | Holders of `channels.announce`         | Off       | Off       | Audience, threads, reactions               |
| General        | By invitation, or open to chosen roles          | Members                                | On        | On        | Audience, joining, posting, both switches  |
| Classroom      | The class, managed by the class lifecycle       | Members, and `messages.post`           | On        | On        | Posting, both switches, classroom features |
| Support        | Each person sees only their own requests        | The requester and `support.answer`     | Always on | On        | Categories, response target                |
| Community      | Verified adults who joined                      | Members, after approval of early posts | On        | On        | Topic, slow mode, approval, public reading |

- **Staff-only channels and a tutors' lounge are General channels** with a role audience. They need
  no type of their own.
- **Class requests** keep their stored value (`chass-requests`) because released mobile builds read
  it. They become a category in the support queue.
- The API refuses combinations a type does not allow, such as a public direct message. Channels
  saved earlier with such a combination keep it until someone changes those settings.

### 2. Each posting level gets one meaning

| Stored value   | Label                  | Who can post                                                                      |
| -------------- | ---------------------- | --------------------------------------------------------------------------------- |
| `everyone`     | Anyone in the audience | Anyone allowed to join; posting joins them                                        |
| `members-only` | Members                | Members                                                                           |
| `staff-only`   | Staff and managers     | Holders of `channels.announce`, and members marked `manager` in `role_in_channel` |
| `owners_only`  | Owners                 | Organization owners                                                               |
| `read-only`    | Nobody                 | System messages only                                                              |

A class's tutors are its managers, so "Staff and managers" gives a tutor a quiet classroom. Being
able to reply in a thread needs `allow_threads` **and** permission to post, unless the type is an
announcement with threads switched on, where any member may reply.

### 3. One function decides access

`public.resolve_conversation_access(org, channel, user, profile)` returns `mode` (member, supervisor,
observer, support, visitor, none) and `can_read`, `can_post`, `can_reply`, `can_react`, `can_upload`,
`can_pin`, `can_moderate`, `can_add_people`, `can_join`, plus a `reason` when something is refused.

- `apps/api` calls it before every conversation write: send, schedule, dispatch, edit, react, pin,
  delete and join. It must, because it writes with the service role, which skips row-level
  security. Live sessions keep their own checks for now.
- Row-level security for posting calls it. Reading keeps its smaller helper functions, because they
  run once per message row; a database test checks that both give the same answer.
- `GET /channels/:id/access` returns the result when a conversation opens. Web and mobile show or
  hide controls from it and make no decision of their own.
- Suspended, invited and deleted accounts get no access.
- A tutor who joins a class's channel is marked as its manager by a database trigger, so every way
  of adding tutors gives the same result.

There is one implementation, in SQL, rather than a TypeScript copy with parity tests.

### 4. Browsers and phones stop writing conversation tables

`authenticated` loses insert, update and delete on `channels`, `channel_members`,
`channel_capabilities`, `messages`, message payload tables, `message_reactions`, `threads` and
`channel_files`/`channel_media`. All of those go through `apps/api`, as ADR-004 already requires.
People still write directly what is only theirs: saved messages, read state and scheduled messages.

The same rule covers a person's own account row: `primary_role`, `role_status`, `status` and
ownership can only be changed by the API.

### 5. Auditing direct and group messages

- A new permission, `messages.audit` (**Audit messages**), covers direct and group messages.
  `messages.view` keeps covering channels. Owner and Staff hold the new one by default, because they
  can read direct messages today. Admin does not. It is an ordinary permission: any role that
  holds it can audit, and an organization can give it or take it away.
- **An audit view is read only without exception**: no posting, replying, reacting, pinning,
  deleting, marking read, typing indicator or presence. To speak, the auditor starts their own
  conversation or is added openly.
- **Every audit is recorded.** Auditors read through an API endpoint that asks for a reason and
  writes `conversation.audited` to `org_audit_events`, at most once per auditor and conversation
  every 30 minutes. The reason travels in a `POST` body so it stays out of URLs and logs. Direct database reads by observers are
  removed for these two types, because a direct read cannot be logged.
- **The record can't be erased.** Edits keep the earlier text in an append-only
  `message_revisions` table, written by a trigger. A deleted message keeps its content where it is,
  hidden by row-level security, until the retention job erases it
  ([deleted-message-retention.md](../operations/deleted-message-retention.md)). Members see "Message deleted"; auditors see the original. Each
  organization chooses how long it is kept, 30 days unless it changes it. Anything in an open
  report is kept until the report closes.
- **People are told.** Direct and group messages show "Academy staff can review this conversation
  for safety". The audit itself does not alert the people in it.
- Holders of `messages.moderate` can remove a message from a direct or group message only when
  someone has reported it.

**As built (2026-12-30).** Audits open from a conversation's row under **Admin → Channels** instead of
their own menu page, so they also need `channels.view`. An auditor can flag a message, which reports
it like anyone else's report ([message-reports.md](../operations/message-reports.md)).

`messages.audit` now opens every conversation, not only private ones: classrooms and all other
channels, with their threads and messages limited to some people. The rules above apply to each. A
support channel leaves out confidential questions and topics kept to a team, unless the auditor may
answer them. `messages.view` still reads channels directly, without a record. The "Academy staff can
review" notice stays on direct and group messages only.

### 6. A direct message is never turned into a group; a new group is started from it

Adding someone to a direct or group message creates a **new** group message with everyone in it. The
original stays as it was, with its history private to the people who wrote it. The new group shows
"Started from a conversation between …" to those who were in the original.

Who can be added:

1. Only someone the person adding could message directly.
2. A group holds **one family**, unless staff create it. "Family" includes separated guardians
   linked to the same child.
3. If a student is in the group, one of their linked guardians must be too, and is added
   automatically.
4. A tutor needs an active class with that family, as for direct messages.
5. When the class that connects them ends, the group is archived like a direct message.

Beyond nine people, staff convert it to a private channel.

How it is kept whole:

- `start_group_message()` keys a group by its sorted members (`gdm:<sha256>`), so the same people
  always open the same group, and a group the class lifecycle archived opens again. One archived
  by hand stays closed.
- `leave_group_message()` refuses the last guardian of a student who is still there, gives the
  group a fresh key so the same people can start again, and closes a group left with one person.
- `channels.continued_from_channel_id` records the origin. The API names it only to people who
  were in the original conversation.
- A trigger on `learning_spaces` archives a group when a tutor in it no longer teaches anyone
  in it, and reopens it with the class. Groups of colleagues are never touched.
- Leaving works while `enable-group-messages` is off; only starting a group needs the flag.
  **As built (2026-12-26).** The flag was removed before release, because nothing here was live yet. Starting and leaving a group are both always available.

### 7. Direct messages follow the same reachability everywhere

`ensure-dm` checks the same set of people that `dm-contacts` lists, for every role. Today a parent
can open a direct message with any parent whose id they know. The web's own copy of this code, which
skips the messaging rules, is removed. A student needs a linked guardian before they can have a
direct message with an adult. Students are limited to their tutors and family in every
organization, new and existing, unless it chooses otherwise in Settings → Messaging.

### 8. Announcement membership is filled in, not implied

An automatic channel adds and removes `channel_members` rows as people join, leave or change role.
Unread counts, notifications and mentions already depend on those rows.

### 9. Support is a queue on top of messages

A `support_requests` row belongs to each question thread and holds status (`new`, `open`, `waiting`,
`resolved`), assignee, category, priority and response times.

- The requester keeps a normal chat. Staff get a queue.
- A follow-up message sent before anyone answers joins the open request.
- A reply within 14 days of resolving reopens it. After that, a new linked request is created.
- Internal notes live in their own table, never as messages, so they can't be shown to the requester
  by a wrong audience.
- Who can see and answer follows `support.answer` at the time of reading, not the list of staff
  saved on the message.
- A **confidential** category, for concerns about a member of staff or a child's safety, is visible
  only to holders of `support.confidential` (Owner by default).

### 10. Community channels are a gated pilot, for adults

The proposal was channels anyone can read and verified people can write in. We will try it with
limits:

- **Members are adults**: parents, tutors and staff. Students can't see or join.
- **"Verified"** means a confirmed email, finished onboarding, an active account, and agreement to
  the community rules.
- **Signed-out visitors read selected answers, not the live chat.** Staff publish a thread to a
  public page, with first names only and with files and contact details removed. Nothing in the
  database is opened to anonymous users.
- A member's first three posts wait for approval. Links and contact details are held. Slow mode,
  reporting and blocking exist before launch.
- It starts with one or two staff-seeded topics and continues only if it meets the measures in the
  plan.

- **Moderating is a permission**, `community.moderate`, held by Owner and Admin by default. An
  organization gives it to anyone else through a role, and a ready-made Moderator role holds only
  that and `messages.moderate`. No person is named on the channel, so cover for a moderator is a
  role change, and the access rule needs no special case.

Reporting a message, and the moderation queue behind it, comes first and works in every type.

## Alternatives considered

| Option                                                 | Why rejected                                                                                                                                           |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Keep free combinations and make each setting work      | Allows harmful mixes, such as a public direct message, and leaves staff to work out safe ones.                                                         |
| Add a `type` column beside `kind` and `purpose`        | A third overlapping value that can disagree with the other two.                                                                                        |
| Access rules in TypeScript, with a SQL copy for reads  | ADR-015 accepted this for role permissions. Conversation access has more inputs, and drift here exposes private messages.                              |
| Convert a direct message in place, with its history    | Shows a private conversation to someone its authors didn't choose. Slack also moves chosen history into a new group rather than changing the original. |
| Let `messages.view` keep covering direct messages      | Someone who needs to watch class channels would also have to be trusted with every private conversation.                                               |
| Treat announcement members as "everyone", with no rows | Unread counts, notifications and mentions all read `channel_members`.                                                                                  |
| A third-party help desk for support                    | Moves children's and families' conversations to another processor, and splits the family's history in two. Worth revisiting if volume grows.           |
| Fully public, live community channels                  | Strangers would read children's families in real time, and spam and moderation costs start before any benefit.                                         |
| Threads as separate tickets outside messages           | Families would have to learn a second place to talk to the academy.                                                                                    |

## Consequences

### Positive

- Every setting shown in the admin form does what it says.
- One function to test and to read when asking "who can see this?".
- Tutors can no longer enter private conversations, and nobody can erase another person's words.
- Audits are possible, and are themselves accountable.

### Negative / trade-offs

- Turning on posting policies changes behaviour in existing channels whose setting was never
  enforced. The plan lists those channels for staff first.
- Adding someone to a direct message starts with no history, so people may need to repeat context.
- Auditors lose live updates in direct messages, because they read through the API.
- Deleted text is kept for a time (30 days by default), which is a privacy duty.
- Moving rules into SQL makes them harder to change than TypeScript.

### Risks

- The access function runs on every message read. It needs measuring on large channels before it
  replaces the current policies, and it must not add to the disk load the project has already had.
- Older mobile builds don't read the access result. They keep showing controls the API refuses, so
  refusals need clear messages.
- Community channels may attract spam or tutors taking families off the platform. That is why they
  come last and can be stopped.
- Rules on children's data and message retention need legal review. The amended US children's
  privacy rule (COPPA) has required full compliance since 22 April 2026.

## References

- [Implementation plan](../../plan/feature-conversation-standardization-1.md)
- `supabase/migrations/20261113000000_learning_space_archive_cascade.sql` (`can_post_to_channel_as_profile`)
- `supabase/migrations/20261212130000_message_permissions_in_database.sql`
- `apps/api/src/modules/channels/channels.service.ts`, `apps/api/src/modules/messages/messages.service.ts`
- Slack: [Add people to a direct message](https://slack.com/help/articles/1500002969782-Add-people-to-a-direct-message),
  [Convert a group direct message to a private channel](https://slack.com/help/articles/217555437-Convert-a-group-direct-message-to-a-private-channel),
  [Manage channel posting permissions](https://slack.com/help/articles/360004635551-Manage-channel-posting-permissions)
- [COPPA rule amendments, Federal Register, 22 April 2025](https://www.federalregister.gov/documents/2025/04/22/2025-05904/childrens-online-privacy-protection-rule)

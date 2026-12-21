---
goal: Standardize direct messages, group messages, announcements, general, classroom, support and community channels, and make every setting work
version: '1.0'
date_created: 2026-12-20
last_updated: 2026-12-21
owner: ICONIC Academy Engineering
status: 'In progress'
tags: [feature, messaging, security, safeguarding, web, mobile, api]
---

# Introduction

![Status: In progress](https://img.shields.io/badge/status-In_progress-yellow)

The design and its reasons are in [ADR-028](../docs/decisions/028-conversation-types-and-one-access-rule.md).
This plan records what works today, tests the design against real situations, and lists the work.

Phase 0 fixes security problems that exist now. It does not depend on the rest and should ship first.

**Progress**

| Phase                          | State                                                                                                                                                                                                                                                             |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0. Security                    | Built and tested locally on 2026-12-20. TASK-001 still has to be run against production by someone with access; the query is in §4.                                                                                                                               |
| 1. One access rule             | Built and tested locally on 2026-12-20, including the SQL, database and live suites. TASK-017's query still has to be run on production before release.                                                                                                           |
| 2. Audit and groups            | Built and tested locally on 2026-12-20, including the SQL, database and live suites. Both flags stay off until release; see the retention note before the first purge runs on production.                                                                         |
| 3. Audiences and announcements | Built and tested locally on 2026-12-20, including the SQL, database and live suites. `enable-announcement-tools` and `enable-channel-directory` stay off until release; automatic membership and the Announcements bootstrap run without them.                    |
| 4. Support queue               | Built and tested locally on 2026-12-20, including the SQL, database and live suites. `enable-support-queue` stays off until release; tracking, access and notifications run without it. Tell owners that Admin no longer reads support by default.                |
| 5. Reports and moderation      | Built and tested locally on 2026-12-21, including the SQL, database and live suites. `enable-message-reports` stays off until release; moderation and sending limits run without it. Check that two people per organization can handle each kind of report first. |
| 6. Community pilot             | Built and tested locally on 2026-12-21, including the SQL, database and live suites. `enable-community-channels` stays off. The 8-week pilot itself (TASK-042) has not started: it needs an organization, moderators and agreed measures.                         |

## 1. What works today

Checked on 2026-12-20 on `feat/tutoring-enrollment-billing` by reading the code and by running queries
as real roles against a local database built from the repository's migrations. Every test write was
rolled back. Production was not checked.

### 1.1 Settings on the channel form

| Setting                          | Works?     | What happens                                                                                                                                |
| -------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Name, icon, description, theme   | Yes        |                                                                                                                                             |
| Status: archived                 | Mostly     | Blocks sending, editing and adding reactions. Scheduled sending and pins don't check it.                                                    |
| Members                          | Yes        | Each save deletes and re-adds every member, so join dates are lost.                                                                         |
| Default panel, hidden tabs       | Yes        | Web reads both. Mobile reads hidden tabs.                                                                                                   |
| Feature: schedule                | Partly     | Shows the Schedule tab on web.                                                                                                              |
| Features: homework, summaries    | **No**     | Saved, never read.                                                                                                                          |
| Visibility: public               | Partly     | Everyone in the organization can see and post in the channel, but the database hides its messages until they join. There is no Join button. |
| Posting policy (all five values) | **No**     | Saved and shown in the info panel. A parent posted in an owners-only and in a read-only channel.                                            |
| Allow threads, allow reactions   | **No**     | Saved, never read.                                                                                                                          |
| Kind: DM or Group DM             | **No**     | Creating one always fails: the form doesn't set `dm_key`, which the database requires.                                                      |
| Purpose: announcements, general  | Label only | No behaviour differs. New people are not added to announcements.                                                                            |
| Role in channel                  | **No**     | Always saved empty.                                                                                                                         |

### 1.2 By conversation type

| Type          | Works                                                                                                | Missing                                                                                                         |
| ------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| DM            | Creation, class-based tutor rule, archive with the class, guardians reading a child's DMs            | Read-only audit screen, audit record, edit and delete history, one consistent rule for who can message whom     |
| Group DM      | Lists and icons know about it                                                                        | Any way to create one, add people, or leave                                                                     |
| Announcements | An ordinary channel with an icon                                                                     | Restricted posting, automatic members                                                                           |
| General       | Private channels with chosen members                                                                 | Browse, join, leave, audience by role                                                                           |
| Classroom     | Provisioning, member sync, schedule, homework, live sessions, whiteboard, private audiences, archive | A quiet mode, tutors as managers                                                                                |
| Support       | Private question threads, staff replying in the thread, a saved list of staff per thread             | Status, assignee, category, queue, reopening, notes. Every staff member is marked "required" on every question. |
| Community     | Nothing                                                                                              | Everything, including reporting, blocking, rate limits and approval. None of these exist anywhere in messaging. |

### 1.3 Security problems

All were reproduced locally except SEC-05 and SEC-06, which come from reading the code.

| ID     | Problem                                                                                                                                                                                                                                | Cause                                                                                                                                            |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| SEC-01 | A tutor can add themselves to **any** conversation, including a private DM between a parent and another tutor, and is then a member                                                                                                    | `channel members all by manager` uses `can_manage_channel`, which is true for every tutor                                                        |
| SEC-02 | A tutor can rename any channel or make it public                                                                                                                                                                                       | `channels update by manager`, same function                                                                                                      |
| SEC-03 | A parent can delete the text of a tutor's message in their DM. The same rule lets any reader change or delete another person's images, files, links, homework and other message content (read from the policies; only text was tested) | `message text delete by access` and the `… write by access` policies on the other payload tables check only that the person can read the message |
| SEC-04 | A sender can permanently delete their own message row, leaving nothing to audit                                                                                                                                                        | `messages delete by sender or moderator`, plus the delete grant                                                                                  |
| SEC-05 | Opening `/dm/<profile id>` on web creates a DM without the messaging rules or the class rule                                                                                                                                           | `apps/web/lib/channels/actions/ensure-direct-message-channel.ts`, called from two pages                                                          |
| SEC-06 | The API lets a parent start a DM with any parent whose id they know                                                                                                                                                                    | `mayStartDirectMessage` returns true for guardians                                                                                               |
| SEC-07 | Any member can create a DM directly in the database with anyone, by marking it public                                                                                                                                                  | `channels insert dm by org member` doesn't check visibility or the other person                                                                  |
| SEC-08 | Staff observers can create and delete threads in DMs they aren't in                                                                                                                                                                    | `threads insert/delete by parent audience` include observers                                                                                     |
| SEC-09 | A suspended account can still post                                                                                                                                                                                                     | `is_org_member`, `can_post_to_channel_as_profile` and `resolveWritableProfile` don't check status                                                |
| SEC-10 | Found while building: anyone could set `primary_role` to `owner` on their own account row, which opened every family's support questions, or undo their own suspension.                                                                | High                                                                                                                                             |
| SEC-11 | Found while building: the API sends with the service role and never checked the archive, so an archived conversation still accepted messages.                                                                                          | Medium                                                                                                                                           |
| SEC-12 | Found while building: a scheduled message in a support channel was sent visible to everyone, and scheduled messages and pins skipped the archive and posting checks. A pin could also name a message from another channel.             | Medium                                                                                                                                           |

Reactions by staff observers are correctly refused by the database.

### 1.4 Interface problems

- `isStaffObserverReadOnlyChannel` (`apps/web/lib/channels/read-only.ts`) always returns `false`
  since commit `0467a61b`, which let staff post in classrooms. Staff who open someone else's DM see
  a full composer, and sending then fails.
- Deciding what is read only is spread across web pages, mobile screens and the API.

## 2. Does the design hold up in real situations?

| Situation                                                                   | Result with ADR-028                                                                                 | What it changed in the plan                                                                           |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| A parent wants the other parent in their chat with the tutor                | New group with both guardians and the tutor. The first chat stays private.                          | Separated guardians may not want earlier messages shared, so history is never copied.                 |
| A tutor hands a student over to a new tutor                                 | Allowed once the new tutor has an active class with the family. Until then, staff create the group. | Staff are exempt from the class rule.                                                                 |
| A parent in a group class wants to chat with another child's parent         | Refused in a group message. Staff can create a cohort channel.                                      | One-family rule. No parent gets another family's contact without staff.                               |
| A tutor messages a 10-year-old directly                                     | Allowed only with an active class and a linked guardian, who can read it                            | New guardian requirement (TASK-018).                                                                  |
| A tutor and parent complain about each other, and one deletes messages      | An auditor sees the originals and the deletion time                                                 | Revisions ship with auditing, not after it.                                                           |
| A staff member browses a colleague's private DMs out of curiosity           | Possible with the permission, but a reason and name are recorded                                    | Owners review audits in the audit log. Auditing someone never uses a silent path.                     |
| The complaint is about the staff member who answers support                 | The confidential category goes to owners only                                                       | Added `support.confidential`.                                                                         |
| A parent sends "Hi", "I have a problem", "with billing" as three messages   | One request, not three                                                                              | Follow-ups join the open request.                                                                     |
| A parent replies "thanks!" to a resolved request                            | It reopens, which staff would find annoying                                                         | Staff get one-click **Resolve again**, and a message with only thanks or an emoji does not reopen it. |
| Snow day: every family needs to know now                                    | Announcement with push to everyone                                                                  | An **urgent** option that ignores mute, limited to `channels.announce`.                               |
| 200 parents answer an announcement                                          | Threads are off. A **Contact support** link is shown instead.                                       | Added to TASK-025.                                                                                    |
| A tutor leaves the academy                                                  | Account suspended: no access anywhere at once, and removed from automatic channels                  | Status check moved to Phase 0.                                                                        |
| A tutor posts a phone number in a community channel to win private students | Held for approval                                                                                   | Contact details are held for everyone in community channels, not just new members.                    |
| A 12-year-old signs in with a parent's account                              | They act as the parent. The app can't tell.                                                         | Known limit. Community rules name the account holder as responsible.                                  |
| A parent asks for their data to be deleted during a dispute                 | Conflicts with keeping revisions                                                                    | Needs a retention decision and legal hold (DEC-05).                                                   |

**Is a DM turning into a group odd for a school?** No. Parent, tutor and coordinator talking about
one child is one of the most useful conversations here. It becomes a risk only when it crosses
families or includes a child with no guardian, and the rules above prevent both.

**Are public channels a good way to win new parents?** Possibly, but not as live chat. Prospects
arrive through search with one question, and an empty or noisy room puts them off. Published answers
can be found by search engines, show the tutors' knowledge, and lead to sign-up. They also avoid
showing strangers a live feed of families. So the pilot measures published answers first.

### Other things worth adding

| Idea                                                       | When    |
| ---------------------------------------------------------- | ------- |
| **Report a message** in every conversation                 | Phase 5 |
| Staff-only channel and tutors' lounge presets              | Phase 3 |
| Announcements that ask people to confirm they've read them | Phase 3 |
| Quiet hours, so tutors aren't messaged late at night       | Later   |
| Saved replies and satisfaction rating in support           | Later   |
| Cohort channels created with a group class                 | Later   |
| Translation for families who read another language         | Later   |

## 3. Requirements and constraints

- **REQ-001**: Every setting shown to staff is enforced by the API and the database, or removed.
- **REQ-002**: A refused action returns a reason that web and mobile can show.
- **REQ-003**: Audits are read only, recorded, and include edited and deleted text.
- **REQ-004**: Enforcement is never behind a flag. Only new screens are.
- **SEC-010**: `apps/api` checks access before every write, since the service role skips row-level security.
- **CON-001**: New forward migrations only. The latest today is `20261225100000`, so new ones need later versions.
- **CON-002**: Released mobile builds keep working. Fields are added, not renamed.
- **CON-003**: Work order is contract, API, web, mobile, tests, docs.
- **CON-004**: Row-level security changes are measured on a large channel before release.

**New permissions**

| Key                    | Label                       | Owner | Admin | Staff |
| ---------------------- | --------------------------- | ----- | ----- | ----- |
| `messages.audit`       | Audit direct messages       | Yes   | No    | Yes   |
| `channels.announce`    | Post announcements          | Yes   | Yes   | Yes   |
| `support.confidential` | Answer confidential support | Yes   | No    | No    |
| `community.moderate`   | Moderate community          | Yes   | Yes   | No    |

Any saved custom role or edited Staff set that has `messages.view` also gets `messages.audit`, so
nobody loses access without someone deciding it.

**New flags, all off by default:** `enable-conversation-audit`, `enable-group-messages`,
`enable-channel-directory`, `enable-support-queue`, `enable-message-reports`,
`enable-community-channels`.

## 4. Implementation

### Phase 0: close the security problems

GOAL: nobody can enter, change or erase a conversation they shouldn't. No flag, no new screens.

| Task     | Work                                                                                                                                                                                                                                                                               | Fixes      |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| TASK-001 | Query production for signs of SEC-01, 03, 04 and 07: tutors who added themselves to DMs, `text` messages with no text row, DMs marked public. Hard-deleted rows leave nothing to find, so say so in the result.                                                                    | Evidence   |
| TASK-002 | Migration: replace the manager policies on `channels`, `channel_members` and `channel_capabilities` with `has_org_permission` checks for `channels.create`, `channels.update` and `channels.archive`. Add those keys to `DATABASE_CHECKED_PERMISSION_KEYS` and the SQL defaults.   | SEC-01, 02 |
| TASK-003 | Confirm the callers that write with a user's session still work: `channel-create.ts`, `channel-update.ts`, `channel-delete.ts`, `class-request.ts`, `ensure-support-channel.ts` in `apps/web/lib`, and `learning-space-write.service.ts` and `reactions.service.ts` in `apps/api`. | SEC-01, 02 |
| TASK-004 | Migration: drop `message text delete by access` and the matching policies on other payload tables, `channel_files` and `channel_media`. Revoke delete on `messages` and its payload tables from `authenticated`. Move the web's failed-send clean-up to the service client.        | SEC-03, 04 |
| TASK-005 | Remove the web's `ensureDirectMessageChannel`. `dm/page.tsx` and `dm/[channelId]/page.tsx` call `POST /channels/ensure-dm` and show a "You can't message this person" page when refused.                                                                                           | SEC-05     |
| TASK-006 | `ensure-dm` accepts only people `dm-contacts` would list, for every role. Drop the `channels insert dm by org member` and `channel members insert dm by creator` policies.                                                                                                         | SEC-06, 07 |
| TASK-007 | Threads: writing needs membership or a support role. Remove observers and supervising guardians.                                                                                                                                                                                   | SEC-08     |
| TASK-008 | Require an active account in `can_post_to_channel_as_profile` and `resolveWritableProfile`. First list which statuses exist in production, and whether parents waiting for approval use `invited`.                                                                                 | SEC-09     |
| TASK-009 | Make the web read only for staff who aren't members, except in support, and in classrooms when they hold `messages.post`.                                                                                                                                                          | §1.4       |
| TASK-010 | `supabase/tests/conversation_write_boundaries.test.sql`, with one test per SEC item, run as a parent, tutor, student and staff member.                                                                                                                                             | All        |

**How it was built.** Rather than replacing loose policies with narrower ones, all direct writes to
conversation tables were removed (`20261226100000_conversation_write_boundaries.sql`), which is
where ADR-028 §4 ends up anyway. That pulled TASK-015's API endpoints and TASK-018 forward.
People still write what is only theirs: saved messages, read state and scheduled messages.

**TASK-001, to run on production before release** (read only):

```sql
-- Tutors who added themselves to a direct message.
select cm.channel_id, cm.profile_id, cm.created_at
  from channel_members cm
  join channels c on c.id = cm.channel_id and c.kind = 'dm'
  join profiles p on p.id = cm.profile_id and p.kind = 'educator'
 where c.dm_key not like '%' || cm.profile_id || '%';
-- Text messages whose words are gone. Rows that were hard-deleted leave nothing to find.
select m.id, m.channel_id, m.sender_profile_id, m.created_at
  from messages m left join message_text t on t.message_id = m.id
 where m.type = 'text' and t.message_id is null;
-- Direct messages made public.
select id, topic, created_by_profile_id from channels where kind = 'dm' and visibility = 'public';
-- Accounts whose primary role is not one they were given.
select a.id, a.org_id, a.primary_role from accounts a
 where a.primary_role in ('owner', 'admin', 'staff') and a.deleted_at is null
   and not exists (select 1 from user_roles r where r.account_id = a.id and r.role_key = a.primary_role and r.deleted_at is null);
```

**Done when** every SEC test fails before the migration and passes after it, and creating classes,
channels and class requests still works on web and mobile.

### Phase 1: one access function, and settings that work

GOAL: posting policy, threads, reactions, visibility and archive mean one thing everywhere.

| Task     | Work                                                                                                                                                                                                                                         |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TASK-011 | In `packages/shared-types`, add `ConversationType`, its presets, `conversationTypeOf(kind, purpose)`, and `ConversationAccessVM`.                                                                                                            |
| TASK-012 | Migration: `resolve_conversation_access` as in ADR-028 §3. `can_post_to_channel_as_profile` calls it. Set `role_in_channel = 'manager'` for class tutors, in provisioning and as a backfill.                                                 |
| TASK-013 | `apps/api/src/lib/conversations/assert-access.ts` replaces `assertChannelWritable` and `resolveChannelWriteAccessForMessage`. Use it in messages, scheduled messages (when saving **and** when sending), reactions, pins, edits and deletes. |
| TASK-014 | Return `access` with `GET /channels/list`, `/channels/:id/meta`, `/channels/:id/dm-meta` and `/spaces/channels`. Web and mobile read it. Delete `read-only.ts`. Replace the composer with the reason when posting is off.                    |
| TASK-015 | Move channel create, update and delete to `apps/api` (`AdminChannelsController`). Update members by difference, so join dates survive. Record member and setting changes in the audit log.                                                   |
| TASK-016 | Admin form: choose a type first, then show only what that type allows. Remove Kind, Purpose and the two unused features. Say in plain words who can see and post.                                                                            |
| TASK-017 | Before release, list every channel whose saved policy differs from how it behaves now, and have staff confirm each one.                                                                                                                      |
| TASK-018 | Require a linked guardian for a student's DM with an adult outside the family. Start new organizations with students limited to tutors and family.                                                                                           |

**How it was built.** Access is one endpoint, `GET /channels/:id/access`, asked when a conversation
opens, instead of a field on every list: lists don't need it, and it would run once per row.
`apps/api/src/lib/conversations/conversation-access.ts` is the only place the API asks. The admin
form reads `GET /admin/channels/:orgId/:channelId`, and the API refuses settings a type doesn't
offer. Settings saved before that stay until someone changes them.

**TASK-017, to run on production before release** (read only). Until now any member could post,
whatever the setting said:

```sql
select o.name as organization, c.id, c.topic, c.purpose, c.visibility, c.posting_policy_kind,
       concat_ws('; ',
         case c.posting_policy_kind
           when 'staff-only' then 'only staff and managers will be able to post'
           when 'owners_only' then 'only owners will be able to post'
           when 'read-only' then 'nobody will be able to post'
         end,
         case when c.visibility = 'public' and c.posting_policy_kind = 'members-only'
           then 'people will have to join before posting' end,
         case when c.allow_threads is false then 'replies will be off' end,
         case when c.allow_reactions is false then 'reactions will be off' end
       ) as what_changes,
       (select count(*) from channel_members m
         where m.channel_id = c.id and m.deleted_at is null
           and m.role_in_channel is distinct from 'manager') as members_affected
  from channels c join orgs o on o.id = c.org_id
 where c.kind = 'channel' and c.purpose <> 'support'
   and c.status = 'active' and c.deleted_at is null
   and (c.posting_policy_kind in ('staff-only', 'owners_only', 'read-only')
     or (c.visibility = 'public' and c.posting_policy_kind = 'members-only')
     or c.allow_threads is false or c.allow_reactions is false)
 order by o.name, c.topic;
```

**Done when** a table-driven test covers every type, posting level and role, and the same cases pass
through the database and the API.

### Phase 2: direct message auditing, then group messages

GOAL: private conversations are accountable, and can grow safely.

| Task     | Work                                                                                                                                                                                                                                                                                                |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TASK-019 | Migration: `message_revisions` (append only, written by a trigger on edit and delete, no access for `authenticated`). Add `messages.audit` and copy it to saved roles that have `messages.view`.                                                                                                    |
| TASK-020 | `GET /conversation-audit/:orgId` (find by person) and `GET /conversation-audit/:orgId/:channelId/messages` (needs a reason). Write `conversation.audited`, at most once per auditor and conversation every 30 minutes. Include revisions and deleted messages.                                      |
| TASK-021 | Remove observer policies for DMs and group DMs, including files, reactions and threads. Direct reads by auditors stop here.                                                                                                                                                                         |
| TASK-022 | Web audit screen: a "Read-only audit" banner, no composer or message menu, no read state, typing or presence. Add the staff-review notice to DMs on web and mobile.                                                                                                                                 |
| TASK-023 | `POST /channels/groups` and `POST /channels/:id/add-people`, both applying ADR-028 §6, and `POST /channels/:id/leave`. Key groups by their sorted members (`gdm:<hash>`), and give the group a fresh key when someone leaves so the same people can start again. Store `continued_from_channel_id`. |
| TASK-024 | Group screens on web and mobile: add people, explain who can't be added and why, member list, leave. Extend the class archive lifecycle and supervised DMs to groups.                                                                                                                               |

**How it was built.** TASK-020 reads with `POST /conversation-audit/:orgId/:channelId/messages`, so the reason is never in a URL. Deleted messages keep their content in place until `purge_deleted_message_content()` erases it ([deleted-message-retention.md](../docs/operations/deleted-message-retention.md)); `message_revisions` holds edits only. TASK-023 added `GET /channels/group-options` (who can be added and why not) and `GET /channels/:id/origin`; the database side is `20261226150000_group_messages.sql`. TASK-024 names groups after their people, shows a group icon in lists, and offers Add people and Leave group from the conversation menu on web and the info sheet on mobile.

**Done when** an audit leaves no trace in the conversation and exactly one record in the audit log,
and no group can be made that crosses families or leaves a student without a guardian.

### Phase 3: announcements and general channels

GOAL: staff can reach everyone, and people can find channels meant for them.

| Task     | Work                                                                                                                                                                                                                        |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TASK-025 | Migration: `channels.join_mode` (`invite`, `open`, `automatic`) and `channels.audience_kinds`. A job keeps automatic members in step with sign-up, role and status changes, with a nightly repair. Add `channels.announce`. |
| TASK-026 | Announcements: posting for holders only, urgent option, scheduled posts, optional "I've read this", and a **Contact support** link in place of the composer.                                                                |
| TASK-027 | Channel directory: browse, preview, join and leave open channels. General channels leave students out unless staff include them.                                                                                            |
| TASK-028 | Create an Announcements channel for each organization that has none, and staff-only and tutors' lounge presets in the form.                                                                                                 |

**How it was built.** `channels.announce` came in Phase 1 (`20261226120000_audit_and_announce_permissions.sql`), so TASK-025 added only the join mode and audience (`20261226160000_channel_audiences.sql`). Triggers on profiles, accounts and channels keep automatic members in step, and the `automatic-channel-members` job repairs them nightly ([channel-audiences.md](../docs/operations/channel-audiences.md)). Existing announcements became automatic for the kinds of people already in them, so nobody new is reached by surprise. TASK-026 stores `is_urgent` and `asks_acknowledgement` on messages and scheduled messages, and `message_acknowledgements` holds the read confirmations (`20261226180000_announcement_notices.sql`); an urgent post gets past mute and mentions-only. Contact support opens `/[orgSlug]/support` on web and the support channel on mobile. TASK-027 added `GET /channels/directory`, the `/[orgSlug]/channels` page, a Browse channels item in the web sidebar and a `channels-browse` screen on mobile; leaving an open channel goes through `POST /channels/:id/leave` (`20261226190000_channel_directory.sql`). General channels default to parents, tutors and staff. TASK-028 is `20261226170000_org_announcements.sql`, with Staff room and Tutors' lounge templates in the create form.

**Done when** a new parent sees announcements on first login, and a suspended tutor loses them.

### Phase 4: support queue

GOAL: every question has an owner and an end.

| Task     | Work                                                                                                                                                                                                                                                 |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TASK-029 | Migration: `support_requests`, `support_request_events` and `support_request_notes`, readable only through the API. Create a request for each existing thread: `resolved` when quiet for 14 days, otherwise `open`.                                  |
| TASK-030 | Create or continue a request when a message is sent. Set `waiting` when staff reply and `open` when the requester does. Reopen within 14 days.                                                                                                       |
| TASK-031 | `GET /support/requests` with filters, and actions to assign, categorize, prioritize, resolve, reopen and add a note. Check `support.answer`, and `support.confidential` for that category. Change the support part of `can_access_message` to match. |
| TASK-032 | Staff queue on web: Unassigned, Mine, Waiting, Resolved, with age and first-response time. Mobile gets the same list with assign and resolve.                                                                                                        |
| TASK-033 | Requester view: "My requests" with status, **Still need help**, and a category picker that includes confidential.                                                                                                                                    |
| TASK-034 | Notify the assignee and followers instead of every staff member. Unassigned requests notify everyone once, and again if they pass the response target. Stop marking all staff "required".                                                            |
| TASK-035 | Send class requests to the queue as a category, keeping their current screen for older mobile builds.                                                                                                                                                |

**Done when** no request can be left without a status, and an internal note never appears in any
response to the requester.

**How it was built.** `20261226200000_support_requests.sql` adds the five support tables, and the `messages_track_support` trigger, which runs `support_track_message()`, so every client tracks requests the same way (TASK-029, TASK-030). The backfill replays every existing question and resolves those quiet for 14 days. `support.confidential` is a new permission held by Owner; Admin holds neither support permission by default. The support part of `can_access_message()` is now `can_access_support_message()`, and observer access no longer covers support. The API's message visibility filter trusts row-level security for support channels, so staff who join late can read earlier questions (TASK-031). The routes are `/support/requests`, `/support/staff` and `/support/my-requests` in `apps/api/src/modules/support`. Web has `/[orgSlug]/admin/support` and `/[orgSlug]/support/requests`. Mobile has a `support` screen that shows the queue to people with `support.answer` and their own requests to everyone else (TASK-032, TASK-033). The topic is chosen on My requests after asking, not in the composer. `publishSupportMessageActivity()` notifies the owner and followers, and `notifyOverdueSupportRequests()` runs in the scheduled-message dispatcher. `support_thread_assignments` is no longer written (TASK-034). Class requests become `class_request` requests through the trigger, and their screens are unchanged (TASK-035). Operations: [support-queue.md](../docs/operations/support-queue.md).

### Phase 5: reports and moderation

GOAL: anyone can raise a concern, and staff can act on it.

| Task     | Work                                                                                                                                                                                                                                          |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TASK-036 | `message_reports`, **Report** in the message menu on web and mobile, and a review queue for `messages.moderate`. A report keeps a copy of the message and those around it. Child-safety reports go to `support.confidential` holders at once. |
| TASK-037 | Actions: dismiss, remove message, restrict posting for a set time, suspend. Each is recorded in the audit log.                                                                                                                                |
| TASK-038 | Allow removal in DMs only through an open report (ADR-028 §5).                                                                                                                                                                                |
| TASK-039 | Limits on sending and on starting DMs, per account, stored in the database so they hold across API instances.                                                                                                                                 |

**How it was built.** `20261226210000_message_reports.sql` adds `message_reports`, `message_report_events`, `posting_restrictions` and `rate_limit_windows`, all closed to clients. The API reads a reported message as the reporter, so row-level security decides what can be reported and which nearby messages are copied (TASK-036). `act_on_message_report()` removes, pauses, suspends or closes, and writes the history and audit log in the same transaction. A pause is the reason `restricted` in `resolve_conversation_access()`, so every client already obeys it, and support stays open. Suspending did not exist before, so restoring an account was built as well (TASK-037). Removing a direct or group message is possible only through that function, which needs an open report (TASK-038). `take_rate_limit()` counts in the database (TASK-039). The retention job holds reported messages until their reports close. The queue is web only, at `/[orgSlug]/admin/moderation`. Operations: [message-reports.md](../docs/operations/message-reports.md).

### Phase 6: community pilot

Start the pilot only when Phase 5 is live and at least two people hold `community.moderate`.

| Task     | Work                                                                                                                                                             |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TASK-040 | `community` purpose; adults only; held posts; contact-detail and link checks; slow mode; blocking.                                                               |
| TASK-041 | Publish a thread to a public page from a reviewed copy, not from live messages. First names only, no files. Each published author agrees first and can withdraw. |
| TASK-042 | Two staff-seeded topics for one organization, for 8 weeks.                                                                                                       |

**How it was built.** `20261226220000_community_purpose.sql` and `20261226230000_community_channels.sql` add the type, its settings and five tables closed to clients. `resolve_conversation_access()` gives the reasons `verify_first`, `agree_first` and `blocked`, and a trigger on `channel_members` refuses anyone who isn't a verified adult who agreed. A post that needs a look is kept in `held_posts` and becomes a message only through `approve_held_post()`, so nothing unapproved can reach a feed, notification or live update. Blocking hides posts in one direction and closes direct messages in both (TASK-040). Publishing saves a reviewed copy with a consent for each author; `community_pages()` returns only agreed items whose message and author are still there, and the API serves them without opening any table to `anon` (TASK-041). For TASK-042, `community_measures()` and the **How it's going** tab report the pilot's numbers; moderation hours are written down by hand. The admin pages are web only. Operations and the pilot checklist: [community-channels.md](../docs/operations/community-channels.md).

**Continue if** at least half of questions get a useful answer within a day, moderation stays under
three hours a week, no child-safety incident occurs, and published pages lead to sign-ups. **Stop
if** any of the first three fails. These numbers are proposals to agree before the pilot.

## 5. Dependencies

- Phase 0 has none.
- Phase 1 needs Phase 0. Phases 2, 3 and 4 need Phase 1 and can run in any order after it.
- Phase 5 needs Phase 2's revisions. Phase 6 needs Phase 5 and Phase 3's directory.
- Issue #248 (frontend table access) overlaps with TASK-005 and TASK-015.
- ADR-006 still governs private messages inside channels.

## 6. Decisions needed

| ID     | Question                                                                          | Recommendation                                                                                                                                                                   | Blocks  |
| ------ | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| DEC-01 | Should all Staff audit DMs by default?                                            | **Decided 2026-12-20:** it follows the permission. Any role that holds `messages.audit` can audit; Owner and Staff hold it by default and an organization can change that.       | Phase 2 |
| DEC-02 | Should **existing** organizations' students also be limited to tutors and family? | **Decided 2026-12-20:** yes, with the setting kept in Settings → Messaging. Done in `20261226110000_limit_student_direct_messages.sql`.                                          | Phase 1 |
| DEC-03 | Must an auditor give a reason?                                                    | Yes, from a short list with an optional note.                                                                                                                                    | Phase 2 |
| DEC-04 | Can people react to announcements?                                                | Built as recommended: off by default, with a switch per channel.                                                                                                                 | Phase 3 |
| DEC-05 | How long are deleted messages and revisions kept?                                 | **Decided 2026-12-20:** 30 days by default, set per organization. A message in an open report is kept until the report closes.                                                   | Phase 2 |
| DEC-06 | Run the community pilot at all?                                                   | **Decided 2026-12-21:** build it. Moderating is the permission `community.moderate`, given through roles, with a ready-made Moderator role. When the pilot starts is still open. | Phase 6 |

## 7. Testing

- **Database:** one pgTAP file per phase, run as each role, including suspended accounts and people
  from another organization.
- **API:** every write path refuses each disallowed case, with scheduled messages checked at send time.
- **Web and mobile:** controls follow `access`, and refusals show the reason.
- **End to end:** audit a DM; add a co-parent to a DM; post an announcement as a parent and be
  refused; take a support request from question to resolved to reopened.
- **Performance:** compare message loading before and after TASK-012 with the largest channel in
  production, using `explain (analyze, buffers)`.

## 8. Risks

- **Phase 0 could block a legitimate write** that relied on a loose policy. TASK-003 checks each
  known caller, and it should run in preview before production.
- **Posting rules that suddenly apply** could surprise staff. TASK-017 covers this.
- **Automatic members** in a large organization create many rows and unread updates for each
  announcement. Load-test TASK-025 before release.
- **Keeping deleted text** raises privacy duties. The period is 30 days unless an organization changes it (DEC-05).

## 9. Files most affected

- `supabase/migrations/` (new files) and `supabase/tests/`
- `packages/shared-types/src/vm/channel.ts`, `payloads/channel.ts`, `payloads/org-access.ts`, `payloads/org-member-policies.ts`
- `apps/api/src/modules/channels/`, `messages/`, `scheduled-messages/`, `reactions/`, `message-pins/`, `org-governance/`
- `apps/web/lib/channels/`, `apps/web/lib/admin/channel-*.ts`, `apps/web/app/actions/messages.ts`, the `c/`, `dm/` and `s/` pages, and `admin/channels/`
- `apps/mobile/app/(app)/channel/`, `dm/`, `spaces/` and `(tabs)/messages.tsx`
- `docs/codebase/ARCHITECTURE.md` and `docs/codebase/FEATURE_FLAGS.md`, updated in each phase

# Support Queue

**Last Updated:** 2026-12-21

How questions in support channels become requests that someone owns and closes, who can read
them, and who is notified (ADR-028 §9). Migration: `20261226200000_support_requests.sql`. API:
`apps/api/src/modules/support` and `apps/api/src/lib/support/support-notifications.ts`.

## Requests Follow Messages

The requester keeps a normal chat. The database creates and updates requests from the messages, so
every surface (web, mobile, older builds, the API) tracks them the same way. The
`messages_track_support` trigger runs `support_track_message()` after each message in a `support`
or `chass-requests` channel. Other channels are never touched.

| Message                                                          | What happens to the request                                                      |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| A new question                                                   | A new request, status `new`                                                      |
| Another top-level message before anyone answers                  | Joins that unanswered request                                                    |
| A thread reply                                                   | Joins the request of its thread, following any continuation                      |
| Someone other than the requester replies                         | `new` or `open` → `waiting`; the first such reply sets `first_response_at`       |
| The requester replies                                            | `waiting` → `open`                                                               |
| The requester replies within 14 days of the request being solved | Reopens it (`open`)                                                              |
| The requester replies after 14 days                              | A new request linked to the old one (`continued_from_request_id`), status `open` |

The 14 days are `SUPPORT_REOPEN_DAYS` in `@iconicedu/shared-types`; the SQL functions use the same
number. **Still need help** (`reopen_support_request()`) follows the same rule: within 14 days it
reopens the request, after that it starts a linked request with no thread of its own.

A message in a class-request channel creates a request with the `class_request` category, and the
channel's creator is the requester. The class-request screens are unchanged, so older mobile builds
keep working. Staff cannot move a request into or out of `class_request`.

Every change of status, owner, topic or priority is written to `support_request_events`. Internal
notes are kept in `support_request_notes`, never as messages, so they cannot reach the requester.
All five support tables are read and written by the API only (service role); row-level security
gives `anon` and `authenticated` nothing.

## Who Can Read A Support Message

`can_access_message()` uses only `can_access_support_message()` for support channels:

- the requester, through any of their own profiles; or
- anyone holding `support.answer`, unless the request is **confidential**, when
  `support.confidential` is needed as well.

Being a member of the channel, or being in the staff list saved on the message, no longer matters.
Staff who join after a question was asked can read it. A staff member who loses `support.answer`
loses access at once. Observer access (`can_staff_observe_message`) never covers support channels.

Default roles: Owner holds `support.answer` and `support.confidential`. Staff hold
`support.answer`. **Admin holds neither.** An organization that wants admins to answer support
must give the permission to that role in Settings → Roles. Tell owners before release, because
admins who could read support channels before this change cannot read them after it.

The confidential category is for concerns about a member of staff or a child's safety. The
requester can choose it before sending, or later on **My requests**. Staff without `support.confidential` cannot see the
request, cannot move one there, and are removed as its owner if it becomes confidential.

### Asking In Confidence

People who don't hold `support.answer` see **Ask in confidence** above the message box in the support
channel, on web and mobile. It covers text and files, and is kept if a failed message is sent again.

- The request is confidential from the moment it is saved. It gets no owner, and only holders of
  `support.confidential` are notified, can be mentioned, or get an unread count.
- It never joins an ordinary question that is still waiting; it opens its own request.
- What the person sends next, before anyone answers, joins the confidential request **even if they
  don't tick the box again**. Keeping a message too private is the safer mistake.
- The API refuses the choice on a reply or outside a support channel, rather than sending the message
  as an ordinary one.
- Marking a question confidential afterwards can't take back notices already sent.

## Notifications

`publishSupportMessageActivity()` replaces the general message notification in support channels:

- A new question from a family with [dedicated staff](dedicated-staff.md#who-hears-first) notifies its
  lead, who owns it, and the team.
- Any other new question that nobody owns notifies everyone who can handle it. So does each later
  message from the requester, until someone owns or follows it.
- Later messages from the requester notify the owner and followers. While the owner is
  [away](dedicated-staff.md#time-away) or suspended, others are told instead.
- Replies from staff notify the requester, the owner and the followers.
- A new question from a tutor notifies their [home team](dedicated-staff.md#home-teams), and nobody
  owns it.
- A question in a category [routed to a team](dedicated-staff.md#support-routing) has no owner; the
  team follows it, so it hears every later message and nobody else is told everything. Moving a
  question into such a category tells its new followers (`support.request.routed`).
- Confidential requests notify holders of `support.confidential` only.
- The sender is never notified.

Messages are no longer marked as required for every staff member (`support_thread_assignments` is
not written any more).

The scheduled-message dispatcher, which runs every minute, also calls
`notifyOverdueSupportRequests()`. A request still unanswered after
`SUPPORT_FIRST_RESPONSE_TARGET_HOURS` (24) notifies every handler once more. The claim on
`overdue_notified_at` makes sure that happens once, even if two dispatchers overlap. Continued
requests with no thread of their own are not reminded. A failure is logged and does not stop the
dispatcher.

## Screens

- **Web staff**: **Admin → Channels → Support queue** (`/[orgSlug]/admin/support`), which needs
  `support.answer`. A table with Unassigned,
  Mine, My families (for people who look after some), All open, Waiting and Resolved views, showing
  status, priority, owner, age and first-response time. Search and the Topic, Priority and Owner
  filters narrow the view's rows in the browser. A row opens the request on its own page,
  `/[orgSlug]/admin/support/[requestId]?from=<view>`, laid out like the other admin editors: Take it,
  Resolve or Reopen and Follow in the heading, then **Request** (the question, owner, topic and
  priority), **Notes** and **History** tabs. Changes save at once, and Back returns to the view.
  The owner picker (`GET /support/staff?orgId=&requestId=`) lists exactly the people who may
  answer that request: those whose role answers support, and members of a team it is routed to
  or that looks after the requester ([ADR-037](../decisions/037-teams-grant-permissions-on-what-they-look-after.md)),
  and only the team and owners for a category kept to its team. Without `requestId` it lists
  everyone who answers support, from their role or a team. The picker is asked again when the
  topic changes. Moving a request to a new topic checks a chosen owner against that topic, and an
  owner who couldn't answer it there lets it go. Someone who moves a request into a topic kept to
  a team they are not on sees it once more, with a note that it is the team's now
  (`openToYou: false`), and nothing on the page can be changed.
- **Web requester**: `/[orgSlug]/support/requests` (**My requests**). It shows status, lets the
  requester choose a topic, and has **Still need help**.
- **Conversation menu**: a support channel shows **Support queue** to staff and **My requests** to
  everyone else.
- **Mobile**: the `support` screen, from **Support requests** in the Messages tab footer. People
  with `support.answer` see the staff queue (with Take it, Resolve and Reopen). Everyone else sees
  their own requests.

None of these has a feature flag. Tracking, access and notifications run as soon as the migration is
applied, and the screens as soon as web and mobile are deployed.

## Rollout

Release the API before web and mobile. An API without **Ask in confidence** ignores the choice, and the
question would go out as an ordinary one.

The migration's backfill replays every existing support and class-request message in order. It then
resolves each request that has been quiet for 14 days. Check the counts afterwards:

```sql
select status, category, count(*) from support_requests group by 1, 2 order by 1, 2;
```

Requests left `new` or `open` with an old `created_at` are real unanswered questions. They will
produce one overdue reminder each within a minute of deployment.

# ADR-038 — Finish moving frontend table access to apps/api, in phases

**Date:** 2026-12-25
**Status:** Accepted; done 2026-12-26 (every phase built, the baseline deleted)

Carries out [ADR-004](004-api-first-frontend-boundary.md), which made `apps/api` the only owner of
table reads and writes and left the frontends' existing direct table access as "migration debt".
It changes none of ADR-004's rules; it decides the order the debt is paid off in, and when it is
done.

---

## Context

`pnpm guard:frontend-table-access` stops new direct table access in `apps/web` and `apps/mobile`,
and lists the existing access per file in `scripts/frontend-table-access-baseline.json`. The list
only shrinks, but nothing has been planned to empty it, so it has shrunk only when a feature
happened to touch a file.

An inventory of the list on 2026-12-25 found 54 files and 148 file-and-table pairs (49 web files,
5 mobile). Despite its name the list holds writes as well as reads: 25 of the files write. It
also found:

- **Dead code.** Six web files were imported only by their own tests. Three of them were stale
  copies of activity-feed code that runs in `apps/api`.
- **Copies of existing endpoints.** Several web routes and mobile queries do what an `apps/api`
  endpoint already does (`POST /presence`, `GET /presence`, `POST /activity-feed/read`,
  `GET /spaces/:id/channels`, `GET /spaces/:id/participants`, `POST /onboarding/class-request`,
  `GET /onboarding/status`).
- **Service-role use in web.** Eleven files on the list read or write with the service role,
  which ADR-004 keeps in `apps/api`. They bypass row-level security, so they are the riskiest.
- **Many small helpers behind one screen.** About a dozen web query helpers (accounts, profiles,
  roles, orgs, and each kind of profile's details) exist mainly to build the signed-in user for
  the sidebar. `accounts.query.ts` has 30 importers and `profiles.query.ts` 25.
- **Messages are the largest surface.** `lib/messages/queries/messages.query.ts` alone reads 25
  tables, one per kind of message.

## Decision

### 1. Pay the debt in phases, riskiest and cheapest first

Each phase removes its files from the baseline. A phase is done when none of its files remain.

| Phase | What                                                              | Files (approx.) |
| ----- | ----------------------------------------------------------------- | --------------- |
| 0     | Delete dead code                                                  | 6 (built)       |
| 1     | Switch to endpoints `apps/api` has, or nearly has                 | 6 (built)       |
| 2     | Remove service-role table access from web                         | 10 (built)      |
| 3     | Move the remaining writes                                         | 9               |
| 4     | One endpoint for the signed-in user; then the shared read helpers | 10              |
| 5     | Messages, channels and classrooms                                 | 11              |

**Phase 0, delete dead code (built).** These were removed with their tests:

- `lib/activity-feed/projector/recipient-resolution.ts`
- `lib/activity-feed/suppression/active-conversation-suppression.ts`
- `lib/activity-feed/suppression/activity-verb-suppression.ts`
- `lib/messages/queries/support-thread-operations.query.ts`
- `lib/sidebar/direct-message-unread-persistence.ts`
- `lib/org/has-orgs.ts`

The two activity-feed folders are now API-only paths in the guard, so the code can't return to
web. The baseline went from 54 files and 148 pairs to 48 and 135.

**Phase 1, switch to existing endpoints (built).** Checking each endpoint against what its
caller uses showed that three needed more than a switch:

- Web `app/api/presence` → `POST /presence`. The endpoint now also takes the custom status (text,
  emoji, expiry, or clear). The web route stays as a pass-through because the page-close beacon
  (`navigator.sendBeacon`) can't send a token.
- Web `app/api/activity-feed/read` → `POST /activity-feed/read`. It also stays as a
  pass-through, since the inbox in `ui-web` posts to it by default.
- Web `lib/activity-feed/queries/activity-feed.query.ts` → `GET /activity-feed`. The endpoint's
  actors now carry what the web built: account, signed avatar, bio, presence and the public part
  of their location. An item with no leading, or only an icon, leads with its actor's avatar.
  The web query, its column list and its mapper are gone.
- Mobile `hooks/use-online-profile-ids.ts` → `GET /presence`.
- Mobile `lib/api/spaces/queries.ts` → new `GET /spaces/channel-meta?channelId=`. The
  `/spaces/:id/…` routes lacked the live-session config and the people, so the header moved
  into one endpoint read with the caller's session.
- Web `lib/onboarding/queries/status.query.ts` → new `GET` and `PUT /onboarding/profile-status`.
  `GET /onboarding/status` is about the account, not one profile's saved step.

Two helpers moved to `@iconicedu/utils` so web and the API share them: deriving presence status
and mapping a presence row. Mobile's API client now reads an empty body (a handler that returned
`null`) as `null`.

`lib/dashboard/class-request.ts` moved to phase 3. `POST /onboarding/class-request` behaves
differently: it opens a new channel each time and writes the message itself, while the web reuses
the channel, checks subjects against the catalog, uses the profile for the workspace, and posts
through the message action. Joining the two is a change in behaviour, not a switch.

The phase 1 folders are API-only paths in the guard. The baseline went from 48 files to 42.

**Phase 2, remove service-role table access from web (built).** Before any code moved, tests
pinned what the web code wrote, using an in-memory Supabase fake (`apps/web/lib/testing`, copied
to `apps/api/test`). The same assertions were then ported to API specs, which failed until the
endpoints existed and pass now.

- The live-session provider webhook → `POST /live-session-webhooks/:provider` in the
  `live-sessions` module, with the processor and the attendance evaluator. The web route
  `app/api/webhooks/live-sessions/[provider]` now relays the raw body and headers, so providers
  keep their webhook URL and the API checks the signature. The API already had both webhook
  secrets, so no environment changed.
- The admin activity suppression screen → `GET`, `POST` and `DELETE /admin/activity/suppression`
  (`settings.activity`). This also removed the web route's import from `apps/api`. The
  failed-events route had no callers and was deleted.
- The subject catalog → `GET`, `POST` and `PATCH /admin/settings/subjects`
  (`settings.subjects`) and `GET /subject-catalog/options`, read with the caller's session. The
  subject helpers moved to `@iconicedu/utils`. The dashboard class request now checks subjects
  against the same list the form shows (the catalog's names, or the standard list when it is
  empty). Before, it read the stored names with the service role and had no fallback.
- Messages: deleting a message in the API now also withdraws its activity events and feed items.
  New `PUT /messages/:id/saved` and `POST /reactions/toggle`. The saved write keeps using the
  caller's session.
- Family invites → `POST /family-invites`, `DELETE /family-invites/:id` and
  `POST /family-invites/auto-accept` (the sidebar). A child invite now goes through the
  hardened `/family-child-invites` flow mobile uses: rate limits, revoking when the email fails,
  team set-up and family currency. A co-guardian invite keeps the web's behaviour. The family
  and the invite are written with the caller's session, so row-level security still applies,
  and today that lets only org admins create them. Opening co-guardian invites to guardians
  needs a hardened function like the child one, and is a separate decision. The four phase 3
  files that borrowed the invite module's service client now use `createSupabaseServiceClient`.

Changes to the original list:

- `families.query.ts` and `family-link-invites.query.ts` read with the session, for the sidebar
  and the admin screens, so they moved to phase 4. `invite.query.ts` keeps only two session
  helpers (finding the invite for an account, and its mapper), which phase 4 also takes.
- Step 2b: the sign-in flow used the service role through helpers the baseline could not see,
  because the table call sat in a shared query file. That covered
  `app/api/accounts/login-eligibility` and `…/activate`, the `[orgSlug]/login` and
  `get-started` pages, and the organization and account lookups in
  `lib/auth/requireAuthedUser.ts`. `lib/admin/participants.ts` also defaulted to the service
  client. Phase 4 moved all of it (see 4e): those routes and pages now call the API, and
  `requireAuthedUser.ts` only asks `supabase.auth` who is signed in.

The phase 2 paths are API-only paths in the guard. The baseline went from 42 files to 33.

**Phase 3, move the remaining writes.** Built in steps, each committed on its own.

**3a, inviting and removing people (built).** As in phase 2, outcome tests pinned the web code
first and were ported to the API unchanged.

- The admin invite dialog → `POST /admin/users/:orgId/invites`. The directory's resend-invite and
  login-link actions → `POST /admin/users/:orgId/accounts/:accountId/invite`. Removing someone →
  `DELETE /admin/users/:orgId/accounts/:accountId`. All three check the role permission
  (`users.invite` or `users.remove`), as the web did. The org now comes from the route.
  Before, the row invite checked the account's org but created the invite in the caller's current
  workspace. Removing an account now reports a failed delete instead of ignoring it.
- A guardian removing a family member → `DELETE /profiles/:id/family-child`, the hardened
  database function mobile already used. The web action deleted the account with the service role
  without checking that a family link existed, so a guardian could delete any account that had
  never signed in. Removal is now a soft delete, it needs the `manage_children` scope, and a child
  with classes or another guardian is referred to support.
- `lib/auth/admin-actions.ts` and `lib/auth/admin.ts` (service-role auth administration) had no
  callers left and were deleted, together with the query helpers that only they used.

The baseline went from 33 files to 29.

**3b, the settings people change about themselves (built).** The sidebar's saves wrote with the
browser's session, so the API endpoints write with the caller's session too and row-level security
still decides. The tests were written first against the web handlers' writes, as API specs: the
sidebar is too large to render in a unit test, and a web test that read the tables would have
needed new baseline entries.

- Name and bio → `PUT /profiles/:id/basics`. Timezone, language, locale and theme (a guardian
  setting a child's theme too) → `PUT /profiles/:id/preferences`. The photo still uploads straight
  to storage; the profile then points at it with `PUT /profiles/:id/avatar`, which only accepts a
  file in that profile's own avatar folder. Removing the photo sends `null`.
- Staff, student and tutor details → `PUT /profiles/:id/staff-details`, `/child-details` and
  `/educator-details`. Lists are replaced as before. A tutor's pay request still goes to
  `tutorPayRequestsApi`.
- Phone, WhatsApp and contact channels → `PUT /accounts/:id/contacts`. It never sets the verified
  flags, which the web handler would have written if asked.
- Finding the person's direct messages after a reconnect → `GET /channels/dms`.
- These endpoints are separate from `PUT /profiles/:id/settings` on purpose: that one validates
  more strictly (a display name is required, for one), and this step changes no behaviour.

Questions this step found, left open:

- `accounts.phone_verified` and `whatsapp_verified` are not protected by
  `guard_account_authority_columns`, so anyone can mark their own number verified through the Data
  API. No screen does, but the database allows it. It needs a forward migration.
- Changing a phone number does not reset its verification.
- Row-level security lets a tutor set their own `educator_profile_badges`, while the admin save
  leaves badges out. Who awards badges should be decided.

The baseline went from 29 files to 28.

**3c, mobile onboarding (built).** The steps that wrote tables with the app's session now call the
API, which writes with the same session. Tests in the app pin which call each step makes, and API
specs pin the rows each endpoint writes.

- The phone step → `PUT /accounts/:id/contacts` (from 3b). The last step →
  `POST /accounts/:id/onboarding-complete`, which keeps the first completion date.
- The student step → `PUT /profiles/:id/onboarding/student`: the birth year, and the grade when one
  is chosen. The tutor's subjects and grades → `PUT /profiles/:id/onboarding/teaching`, which
  changes nothing else on the tutor profile. Availability → `PUT /profiles/:id/educator-availability`.
- These are narrower than the sidebar's `/child-details` and `/educator-details`, which replace
  every field and would clear details entered elsewhere.
- Two small changes: a failed delete before a list is rewritten is now reported instead of
  ignored, and subjects are trimmed and deduplicated as the sidebar already did.

The baseline went from 28 files to 27.

**3d, one class request for web and mobile (built).** The web's request (its route and
`lib/dashboard/class-request.ts`, which wrote the channel with the service role) and the mobile one
are now both `POST /onboarding/class-request`. The web sends the workspace and the profile the
person is acting as, because only the web knows the family-view choice; the API checks that the
profile is the caller's own or a linked child's. Without them the caller's account and profile
decide, as mobile did. Specs ported both sets of tests, and a live test runs it against the
database.

Where the two differed, the joined request takes the better of each, so behaviour changes:

- Mobile now reuses the family's open request channel instead of opening a new one each time, and
  the channel hides its members tab as the web's did.
- Staff are found by staff profile, by role and by primary role (the web's rule; mobile used only
  the last two).
- Subjects are checked against the org's catalog plus the standard list and "Other" (mobile
  allowed only the standard list).
- The request is posted through the messages service, so it notifies like any message. Mobile
  wrote the message rows itself.
- The message names the requested tutor, or asks staff to suggest one, on both apps. A custom
  subject replaces "Other" in the subject list.
- The person's account must be active, as for any message.
- Booking's class request now sends its workspace too, so a person in two workspaces gets the
  request in the one they are booking in.

The baseline went from 27 files to 26.

**3e, a tutor's availability (built).** A tutor saving their availability in the sidebar now
calls `PUT /profiles/:id/educator-availability` (from 3c), which returns what was saved. The web
action checked the org against the person's first account; the endpoint uses the caller's session
instead, so row-level security decides, as it did for mobile.

Phase 3 ends here. The writes left were the ones made while signing in and choosing a profile, and
the helpers phase 4 replaces rather than ports, so they moved to phase 4: porting them now would
mean changing the riskiest path twice.

**Phase 4, one endpoint for the signed-in user.**

- A single endpoint returns what the sidebar builds for the signed-in user in a workspace:
  - account, profiles and roles;
  - the active profile with its kind's details;
  - presence, children and pending family invites.
- It replaces the helpers behind `lib/sidebar/user/buildSidebarUser.ts`, so they are not ported
  one by one: `accounts.query.ts`, `profiles.query.ts`, `active-profile.query.ts`,
  `child.query.ts`, `guardian.query.ts`, `staff.query.ts`, `presence.query.ts` and
  `org.query.ts`, with `roles.query.ts` (`getUserRoles`, also read by the admin guards and the
  home page) and the reads left in `educator.query.ts`.
- The writes made while signing in and choosing a profile move with it: `getOrCreateAccount` and
  `api/accounts/activate` (create and link the account, set its status), `add-persona` and
  `switch-active-persona` (create a profile, set the active one), and the profile and avatar
  repairs `buildSidebarUser` makes while it renders. These become API calls made once, at sign-in
  or on the person's choice, not side effects of rendering the sidebar.
- The family reads moved from phase 2 go with it: `families.query.ts`,
  `family-link-invites.query.ts` and what is left of `invite.query.ts`.
- The remaining importers of `accounts.query.ts` and `profiles.query.ts` then move to existing
  endpoints, followed by the admin classroom pages' profile reads.

Phase 4 is built in steps, each committed on its own.

**4a, entering a workspace (built).** Every dashboard request calls `POST /accounts/enter`
(idempotent, the person's session): it finds their account in the workspace, links one made for
their email, or creates one, and returns it with their family invite. It also gives the person's own
active profile their Google photo while it still has the seed photo. This replaces
`getOrCreateAccount` and the writes `buildSidebarUser` made while it rendered, so building the
sidebar now only reads. Specs ported the web behaviour, and a live test runs against the database.

- The profile creation, default notification seeding and active-profile update in
  `buildSidebarUser` never ran: the layout always passed the family-view profile, and an account
  with no profile already fails earlier, in the active-profile lookup. They were removed, not
  ported.
- The photo was adopted onto the profile being shown. A parent viewing as their child could put
  their own Google photo on a child who had never set one. It now goes only to the person's own
  active profile.
- Row-level security lets only org admins insert accounts or read someone else's, so linking an
  account by email and creating one fail for everyone else, as they did on the web. Accounts are
  made by onboarding and invites with the service role; whether this path should stay is open.

The baseline went from 26 files to 25 (`invite.query.ts` keeps only its mapper).

**4b, the signed-in person's sidebar view (built).** The layout calls
`GET /accounts/:id/sidebar-user?profileId=`, which returns the account, the profile being shown
with its kind's details (a parent's children and pending invites, a tutor's teaching details, a
staff member's role), and the profiles the person can switch to or add. It replaces
`buildSidebarUser`. The API reads with the person's session, so row-level security still decides,
and it builds only the caller's own account, as one of their profiles or a child linked to them,
which the web never checked. The mappers moved to `@iconicedu/utils` (`profile-view.ts`) so the web
and the API share one copy, and the response is `SignedInSidebarUserVM` in shared-types.

The web profile builders stay for the other pages that use them, so the baseline is unchanged at
25 files; they move in 4d. The unused `roles.builder.ts` was deleted.

**4c, anyone's profile as the app shows it (built).** `POST /profiles/views` takes up to 200
profile ids (and optionally the workspace) and returns each visible profile with its kind's
details, in the order asked, read with the caller's session. The web's `user-profile.builder.ts`
now calls it, and the channel builders ask once for all participants instead of once per person.
The sidebar view and this endpoint share one builder in the API (`ProfileViewsService`); only the
signed-in person's own view adds family invites and city and postal code.

The per-kind builders, `load-child-profiles.ts` and the queries only they used were deleted:
`child`, `educator`, `staff`, `presence`, `family-link-invites`, both notification-default queries,
`private-details`, `avatar` and `avatar-url`, the account, family and role mappers, and the unused
`account.builder.ts` and `family.builder.ts`. The baseline went from 25 files to 20.

**4d, who the person is in a workspace (built).**

- `GET /accounts/mine` returns the person's accounts, oldest first, each with its workspace and
  roles. It replaces the web's account lookups by auth user, `getUserRoles` and the organisation
  switcher's org reads.
- `POST /accounts/:id/family-view` returns the account's profiles, its guardian profile and
  linked children. When the stored active profile is gone it repairs it, so it is a POST. The
  family-view cookie stays in the web.
- `GET /org-directory/slug/:slug`, `/id/:id` and `/default` are public and return a workspace's
  id, name and address only. Only members can read `orgs`, so the sign-in pages read it with the
  service role. The sign-in page already shows these to anyone with the address.

The activation route now looks up the person's own accounts and roles with their session; the
rest of it moves in 4e. `active-profile.query.ts` and `guardian.query.ts` were deleted. The
baseline went from 20 files to 16.

**4e, signing in and choosing a persona (built).**

- `POST /accounts/sign-in` does what the web's `/api/accounts/activate` did: it finds the
  person's account in the workspace asked for (or the one whose page they came from), and on
  sign-up claims the account invited for their email or makes one, with a starter parent profile.
  It accepts an invitation and never lifts a suspension. Only org admins may insert accounts or
  read unclaimed ones, so it uses the service role, as the route did, and acts only for the
  signed-in person's own auth user and email. The web route now only chooses where to go next.
- An invited account is claimed only while nobody has claimed it. The web route linked any
  account with a matching email, so it could move an account already in use to whoever signed up
  with that address; a live test now proves it can't.
- `POST /accounts/login-eligibility` is public, like the web route it replaces. It still says
  whether an email has an account in a workspace, so it can be used to find out who is a member;
  whether to keep that is open.
- `POST /accounts/:id/personas` and `PUT /accounts/:id/active-profile` replace `add-persona` and
  `switch-active-persona`, with the person's session. A persona needs its role; owners and
  admins may always add a staff one.

The sign-in pages had passed the service role to the 4d account lookup, which reads with a
session, so a signed-in member visiting them was sent to sign-up instead of their workspace. They
now use the person's session. The account and profile queries only the moved code used were
deleted. The baseline is unchanged at 16 files: what is left of `accounts.query.ts` and
`profiles.query.ts` moves in 4f.

**4f, the admin pages' people and families (built).**

- `GET /admin/users/:orgId/participants` returns the people an admin may add to a classroom or
  a channel: every profile of an active account, a child with their guardians' names. It needs
  `classrooms.view` or `channels.view` from the role or a team. The web read them with the
  service role and checked nothing itself, so the new-classroom and new-channel pages now ask
  apps/api, which checks; someone who may pick nobody is offered nobody.
- `GET /admin/users/:orgId/families` returns the admin Families list with the person's session,
  as the web did, so a team member still sees only the families their teams look after.
- `GET /admin/learning-spaces` now returns each classroom's participants' names and photos and
  who last changed it, so the Classrooms list reads no profiles.
- The DM pages look up the person to message with `POST /profiles/views`; the classroom pages
  take the person's timezone from their family view. The class-schedule actions no longer check
  that the person has a profile: nothing used it, and apps/api finds the actor itself.

`families.query.ts` was deleted, and `accounts.query.ts` now only asks apps/api. The baseline went
from 16 files to 12. Two reads in `profiles.query.ts` remain, used by the message reactions and the
live-session attendance; they move with those in phase 5.

Phase 5 is built in steps too, each committed on its own.

**5a, a channel's files, and the last reads in mobile (built).**

- `GET /channels/:channelId/files` returns the channel's files and pictures with signed links,
  and the pictures alone for the media panel. The person's session reads them, so the database
  already shows a file only to those who may read its message; the API then applies the message
  list's own rule for messages meant for named people, so files and messages agree. The web
  channel builder, the web files route and the mobile info sheet all use it. The web route's own
  copy of the visibility rule was removed.
- The web download route asks `GET /channels/:channelId/membership` before signing a link.
- `GET /channels/:channelId/meta` now returns the channel's stored display settings, so the mobile
  info sheet knows which tabs to hide without reading `channels`.
- `GET /accounts/:id/family-links` returns the children linked to the person's own account, for
  the mobile family view.

Mobile no longer reads any table directly, so all of `apps/mobile/` is now API-only in the
guard. The baseline went from 12 files to 8.

**5b, saving the classroom editor (built).**

- Saving a classroom read the classroom and its primary channel from the tables, then asked the
  API for the edit snapshot. It now makes one call, `GET /admin/learning-spaces/:id`, which the
  classroom page already used: it checks `classrooms.view` on that classroom and returns the
  classroom, its primary channel and the snapshot together.
- Web's own client for `GET /schedules/learning-space/context` had no other caller and was
  removed.

The baseline went from 8 files to 7.

**5c, a live session's attendance (built).**

- The admin attendance page for one session reads `GET /live-sessions/:sessionId/attendance`.
  The API checks `classrooms.attendance`, from the role or from a team that looks after the
  session's classroom, the same check as the session's quality events, which now share it. Web
  read the six tables with the person's session before, so row-level security alone decided:
  any member of the class's channel could read them, and staff whose team looks after the class
  but who were not in the channel could not. Both now follow the permission.
- The view is built in the API from the same builder, moved with its tests. It returns only the
  profile fields the page shows.
- Web's list of sessions and two other attendance reads had no callers and were removed, as
  was `getProfilesByIds`.

The baseline went from 7 files to 6.

**5d, classrooms in the sidebar and on the classroom page (built).**

- The sidebar's classrooms come from `GET /spaces/relations`: the classrooms the person can see,
  with their channel links and participants. The classroom page finds its classroom with
  `GET /spaces/by-channel/:channelId`, which also returns the next class still to come.
- Both read with the person's session, as web did, so row-level security still decides and
  nothing changes for anyone. They return the rows web already built its view from, so the
  view code is unchanged.
- The `lib/spaces/` queries and two unused builders were removed, and `lib/spaces/` is now
  API-only in the guard.

The baseline went from 6 files to 3.

**5e, channels, their members and read states (built).**

- Web's channel builders and the sidebar get a channel's row, members, capabilities and the
  person's read states from one call, `GET /channels/rows` (all the channels the person can
  see, or one by id or by direct-message key). The sidebar made five table reads before.
- A guardian's sidebar asks `GET /channels/read-states` for the children's read states, and
  the thread builder asks it for the person's own.
- Both read with the person's session, as web did, so nothing changes for anyone. Row-level
  security lets a person read only their own accounts' read states. So the guardian sidebar's
  read of the children's read states returned nothing before this change, and still does. Any
  fix is a behaviour change for its own issue.
- `lib/channels/queries`, its selects and an unused capabilities builder were removed, and
  `lib/channels/` and `lib/sidebar/` are now API-only in the guard.

The baseline went from 3 files to 2.

**5f, messages and threads (built).**

- Web's message builders get a channel's messages (all, or a page), some by id, or a thread's
  from `GET /messages/rows`. It returns each message's typed payload, its reactions with the
  profile id of each person who reacted, and which of them the profile saved. That is one call
  where there were up to nineteen table reads. Threads and their participants come from
  `GET /messages/thread-rows`.
- Both read with the person's session, as web did, so nothing changes for anyone. They return
  the rows web already built its views from, so storage paths, reactions and session feedback
  are still worked out in web as before.
- Every id the endpoint takes is checked as a UUID before use, because the thread read builds
  a filter from the parent message's id.
- `lib/messages/queries/messages.query.ts`, `lib/profile/queries/profiles.query.ts` and their
  selects were removed.

The baseline went from 2 files to none.

**Where 5d to 5f depart from the plan.** The plan below moved web's messages onto `GET /messages`,
`/messages/thread` and `/messages/by-ids`, which mobile uses. Those endpoints apply the API's own
rule for messages meant for named people and lack some kinds of message. Switching to them would
change what people see in web, and the move was meant to change nothing. So 5d, 5e and 5f added
endpoints that return the rows web already built its views from, one call per screen need, and
read with the person's session as web did.

That is close to the "one endpoint per table" option rejected below. The table shape is now part
of these six endpoints' contracts (`GET /spaces/relations`, `/spaces/by-channel/:channelId`,
`/channels/rows`, `/channels/read-states`, `/messages/rows` and `/messages/thread-rows`), and web
still turns rows into views. The boundary rule holds:
web reads no table, and every read passes through the API. Moving the view building into the API
and putting web on the same message endpoints as mobile is follow-up work. It should go to a
GitHub issue, not be done silently. Until then, a change to those tables' columns also changes
`ChannelRowsVM`, `MessageRowsVM`, `ThreadRowsVM` and `LearningSpaceRelationsVM`.

**Phase 5, messages, channels and classrooms.**

- Messages:
  - `lib/messages/queries/messages.query.ts` moves onto `GET /messages`, `/messages/thread` and
    `/messages/by-ids`, which mobile already uses. Missing kinds of message are added there.
  - The `app/api/messages/channel-files` and `…/file-download` routes; `ui-web` builds both
    URLs.
- Channels and classrooms:
  - `lib/channels/queries/channels.query.ts`;
  - `lib/admin/live-session-attendance.query.ts`, `lib/admin/learning-space-update.ts`;
  - the `lib/spaces/` queries and `learning-space.builder.ts`'s class schedules.
- Mobile: `channel-info-sheet.tsx` and `lib/api/channel/queries.ts`.

### 2. How each move is made

- **Contract, then API, then frontend**, as ADR-004 says. The endpoint returns the shape the
  screen already uses, so the screen doesn't change.
- **Shape endpoints around what a screen uses, not around tables.** List the fields the caller
  reads, then build the endpoint for that list. A broad builder is not ported just because the
  old code called it.
- **Let row-level security decide where it already does.** The API reads with the caller's
  session when the old frontend read did. It uses the service role only after its own check of
  that record, and the check sits inside the function that reads.
- **Find every caller before removing code.** Search for the file's name and for its route as a
  string. `ui-web` builds some route URLs at run time, and an import search misses those.
- **Close the door behind you.** Regenerate the baseline (`pnpm guard:frontend-table-access:update`)
  in the same change. When a folder has no direct access left, add it to the guard's
  `API_ONLY_PATHS`.
- **Test where the rule lives.** Use API tests for the check, live database tests where row-level
  security decides, and frontend unit tests with the API client mocked.
- **No feature flag.** A move is meant to change no behaviour, so it uses the maintenance
  exemption to the flag rule. A phase that does change behaviour says so and is reviewed as a
  feature.

### 3. Done when the baseline is empty

Once the last entry is gone:

- the baseline file is deleted;
- the guard rejects every direct table call in `apps/web` and `apps/mobile`;
- ADR-004's Compliance section is updated to say so.

Done on 2026-12-26. The baseline file and `pnpm guard:frontend-table-access:update` are gone.
The guard has no exception list and fails on any table call in either frontend; the guard's
tests show that it does and that the tree has none. A planted read made it fail. ADR-004's
Compliance section and `AGENTS.md` say so.

### 4. The service-role key in web is a separate decision

Web uses the service role in 17 files, some of them for auth administration and storage rather
than tables. Phase 2 removes it from table access only. Taking `SUPABASE_SERVICE_ROLE_KEY` out of
web's environment needs those other uses moved too. That is decided separately once phase 2 is
done.

On 2026-12-26 no web code calls the service-role client any more: `lib/supabase/service.ts` is
referenced only by three tests that still mock it. The key is still listed for web, though: in
the `vercel` target of `ops/env/production.env.json`, as a placeholder in the build jobs' env in
`ci.yml`, and in `apps/web/.env.local.example`. Removing it is the separate decision this section
names.

## Alternatives considered

| Option                                                     | Why rejected                                                                                                     |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Keep shrinking the list only when a feature touches a file | Untouched files never move, and the riskiest ones (service role) are not the ones features touch most.           |
| Move file by file, in list order                           | Ports helpers that one composite endpoint would replace, and leaves service-role access until its turn comes up. |
| One endpoint per table, mirroring the old queries          | Moves the database shape into the API's contract and keeps the business rules in the frontend.                   |
| Move everything in one change                              | Too large to review or roll back, and touches every screen at once.                                              |

## Consequences

### Positive

- Every phase removes a known set of files, so progress can be measured on the baseline.
- Service-role access leaves web early, which removes the largest bypass of row-level security.
- Web and mobile end up on the same endpoints, so their behaviour can't drift.

### Negative / trade-offs

- More round trips for screens that read several tables. The composite endpoints in phases 4
  and 5 are there to absorb this.
- Phase 2's webhook move needs a configuration change with the live-session provider in each
  environment.
- Phase 5 touches the busiest screen (messages). It goes last so the patterns are settled first.

### Risks

- An endpoint that returns less than the old query leaves a screen silently missing data.
  Before a move, list the fields the caller uses, and test the endpoint for each one.
- A read moved from the user's session to the service role loses row-level security. The rule in
  §2 (session first; otherwise an explicit check of the record before reading) and live tests
  guard this.
- A route removed while still called breaks a screen at run time, not at build time. §2 requires
  searching for route strings, not only imports.

## References

- [ADR-004](004-api-first-frontend-boundary.md): the boundary this completes
- Guard: `scripts/check-frontend-table-access.mjs`, baseline `scripts/frontend-table-access-baseline.json`
- [`AGENTS.md`](../../AGENTS.md), architecture boundaries
- Issue #248: the guard

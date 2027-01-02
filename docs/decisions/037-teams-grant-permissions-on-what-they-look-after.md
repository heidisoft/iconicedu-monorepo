# ADR-037 — Teams grant permissions on what they look after

**Date:** 2026-12-25
**Status:** Accepted (all four steps of §8 built 2026-12-25)

Amends [ADR-012](012-granular-permissions-and-editable-builtin-roles.md) (access comes from roles
alone) and supersedes §4 and the team-creating part of §5 of
[ADR-036](036-staff-teams-for-classrooms.md) (being on a team gives no access). Keeps
[ADR-029](029-dedicated-staff-for-families-and-classrooms.md) §1: a direct assignment (a lead, or
someone added by hand) still gives no access. Keeps [ADR-010](010-org-roles-and-permissions.md)'s
rule that billing is an owner's grant.

---

## Context

Roles are the only source of access, and every permission applies to the whole organization. A
Staff member with `classrooms.view` sees every classroom; one with `billing.view` sees every
family's invoices. Teams (ADR-036) say who looks after which classrooms, families and tutors, but
give nobody access to them.

Academies want access to follow the teams:

- A pod's staff should see only the classrooms and families their team looks after, not the whole
  academy.
- What someone may do in a classroom should depend on the team's job. A scheduling team moves
  lessons; a classroom-support team takes attendance and reads the classroom's messages; neither
  needs the other's tools.
- Payment questions and records should reach only people trusted with payments.
- Creating teams is gated today by `staff.assign`, a permission about choosing a lead. Once teams
  grant access, creating and staffing one is a way to hand out access, and needs its own control.

The risks of changing this are why ADR-029 and ADR-036 rejected it: every read path has to learn
about scope, and anyone who can edit a team could give themselves access.

## Decision

### 1. Access is "role, everywhere" or "team, only there"

A person may do something to a record if either:

- their **role** grants the permission, which applies to the whole organization (today's rule,
  unchanged); or
- a **team** they are an active member of grants the permission, and the record is one the team
  **looks after**.

Nothing narrows a role. To keep Staff to their own classrooms, an owner takes `classrooms.view` off
the Staff role and puts it on the teams. One rule for each source keeps access explainable: "you can
see this classroom because you are on North pod, which may view the classrooms it looks after".

On release no team grants anything, so nobody's access changes.

### 2. What a team looks after is its scope, and nothing is worked out

A team's scope is exactly its rows in `staff_team_classrooms`, `staff_team_families` and
`staff_team_tutors`. Records belong to the scope through those:

| Record                                 | In scope when                                                                                  |
| -------------------------------------- | ---------------------------------------------------------------------------------------------- |
| A classroom, its sessions and messages | The classroom is on the team                                                                   |
| A family, its people and its billing   | The family is on the team                                                                      |
| A tutor, their profile and their pay   | The tutor is on the team                                                                       |
| A support request                      | Its family, tutor or classroom is in scope, or its category is routed to the team (ADR-036 §9) |

A family's classrooms are not in scope because the family is: a classroom is in scope only when it
is on the team. Bookings already add classrooms to both home teams (ADR-036 §8), so this is the
normal case, and a classroom a child shares with another family doesn't leak to that family's team.

### 3. A team holds a set of permissions, from a list that can be scoped

A team stores the permissions it gives its members on its scope. Only permissions that make sense
on one record can go on a team:

| Area        | Team-grantable                                                                         |
| ----------- | -------------------------------------------------------------------------------------- |
| Classrooms  | `classrooms.view`, `classrooms.update`, `classrooms.schedule`, `classrooms.attendance` |
| Messages    | `messages.view`, `messages.post`, `messages.moderate`                                  |
| Support     | `support.answer`                                                                       |
| Users       | `users.view`, `users.update`                                                           |
| Assessments | `assessments.view`, `assessments.assign`, `assessments.grade`                          |
| Sessions    | `sessions.host`                                                                        |
| Billing     | `billing.view`, `billing.operate`, `billing.refund` (owner-only, §5)                   |

Never on a team: anything that creates or affects the whole organization (`classrooms.create`,
`classrooms.archive`, `users.invite`, `users.remove`, `channels.*`, `settings.*`, `reports.*`,
`audit.view`, `roles.manage`, `billing.close`, `billing.settings`, `support.confidential`,
`staff.assign`, `teams.manage`). Each action still needs its area's `view` (ADR-012), on the same
team.

### 4. A team's kind is a starting point, not a hard-coded behaviour

Choosing a kind when making a team fills in its permissions; they can be changed after. The kind is
also shown as a label.

| Kind              | Starts with                                                                  | Looks after      |
| ----------------- | ---------------------------------------------------------------------------- | ---------------- |
| Home pod          | `classrooms.view`, `messages.view`, `support.answer`, `users.view`           | Families, tutors |
| Classroom support | `classrooms.view`, `classrooms.attendance`, `messages.view`, `messages.post` | Classrooms       |
| Scheduling        | `classrooms.view`, `classrooms.schedule`                                     | Classrooms       |
| Billing           | `users.view`, `billing.view`, `billing.operate`                              | Families         |
| Payouts           | `users.view`, `billing.view`                                                 | Tutors           |
| Custom            | Nothing                                                                      | Anything         |

So "classroom functionality based on the type of team" comes from the permissions the kind gave
the team. A new kind of team needs no code, and what a team can do is always visible on its page.

### 5. Who may make teams and give them access

- A new permission, **`teams.manage`** (**Manage teams**), creates, edits and archives teams and
  changes their members and permissions. Owner and Admin hold it by default. The migration adds it
  to every role that holds `staff.assign` today, so nobody loses what they can do now; an owner can
  take it off.
- `staff.assign` keeps choosing leads and what a team looks after (its classrooms, families and
  tutors), as now.
- **Nobody can hand out what they don't hold.** Changing a team's permissions, adding someone to a
  team that grants permissions, or giving such a team a classroom, family or tutor is refused unless
  the person making the change holds every permission the team grants through their role. So a
  member of staff with `teams.manage` can't put themselves on the Billing team.
- **Billing stays an owner's grant (ADR-010).** Only owners may give a team a billing permission,
  change a billing team's members, or give it families or tutors.
- Every change to a team's permissions or to the members of a team that grants any is written to
  the audit log (`staff_team.permissions_changed`, `staff_team.updated` with the access gained),
  and the person who gains or loses access is told what changed (`staff_team.access_changed`).
- The Teams page and a person's profile show **where each permission comes from**: the role, or the
  team and how many records.

### 6. Payment questions stay with the people trusted with payments

A support category routed to a team (ADR-036 §9) can be **kept to its team**. A request in such a
category is visible only to the team's members, owners and the requester; the family's home team
is no longer a follower and sees that a request exists but not what it says. Billing and Tutor pay
start kept to their team when routed. Confidential requests keep their own rule (ADR-029 §6).

### 7. One check, used by the API and the database

- A database function, `has_permission_on(org, auth_user, permission, target_kind, target_id)`,
  answers "role grants it, or a team the person is on grants it and looks after the target". RLS
  policies that read permissions today (`has_org_permission_for_user`) call it where they act on
  one record, so Realtime and storage follow the same rule.
- A second function, `team_scope(org, auth_user, permission, target_kind)`, returns the ids a
  person may act on through teams. Lists use it: "everything" when the role grants the permission,
  otherwise the ids it returns.
- The API's `requireOrgPermission` gains a target (`requireOrgPermission(user, org, key,
{ classroomId })`). A check without a target still means "everywhere", so a team grant never
  opens an organization-wide action by accident.
- Away (ADR-029) doesn't change access. Leaving a team, being removed from it, the team being
  archived, or the record leaving the team ends access at once. A handover (ADR-029) moves direct
  work only; access comes with joining the team.
- Direct assignments still give nothing. Choosing a lead who can't see the family or classrooms
  shows the existing warning, now naming the missing team access.

### 8. Rolled out in steps

There is no flag of its own: none of this is live yet, and the Teams pages and `/staff-teams` are
already behind `enable-dedicated-staff`. (Proposed with an `enable-team-permissions` flag; dropped
the day it was accepted for that reason.) **As built (2026-12-26).** `enable-dedicated-staff` was
removed before release too, for the same reason.

1. `teams.manage`, kinds, the permission editor and the escalation checks (§4–§5). Grants are
   stored but not yet used.
2. Classrooms, messages, attendance, scheduling and sessions read and act through
   `has_permission_on` and `team_scope` (classroom list, detail, schedule, attendance, Realtime).
3. Families, people, support and billing (§6), including the kept-to-team categories.
4. Assessments.

Each step's read paths are listed and tested for "sees only their team's" before its grants are
used, and the frontend table-access baseline is not extended.

**Step 1, as built.**

- `staff_teams` gains `kind` and `permissions`; a check constraint keeps any key outside §3 out,
  whoever writes the row (migration `20261229200000_team_permissions.sql`). Each action is stored
  with its area's `view`, as in roles.
- A team save needs `teams.manage` when it changes the name, description, members, kind or
  permissions, and `staff.assign` when it changes what the team looks after; someone with only
  `staff.assign` can open a team's page for that. Creating needs `teams.manage`, and `staff.assign`
  too if it is given anything to look after. Archiving needs `teams.manage`. Support routing and the
  teams for new families and tutors stay with `staff.assign`.
- "Nobody can hand out what they don't hold" runs everywhere a team's access could grow: changing
  its permissions, adding members, giving it a classroom, family or tutor on its page or from a
  classroom's, family's or tutor's own teams, and choosing it as the team for new families or
  tutors. For a billing team, taking people off and archiving it are owner-only too.
- Nothing reads the permissions yet, so step 1 sends no notice of access gained or lost and shows
  no "where this comes from". Both come with step 2, when a grant first means something.

**Step 2, the API's checks, as built.** Step 2 is built in three parts: the API's classroom checks;
moving the admin classroom list and detail into the API and tightening the classroom RLS helpers;
then messages, live sessions, the two mobile screens, the notice and "where this comes from".

- Migration `20261229210000_team_permission_checks.sql` adds `has_permission_on_for_user`,
  `team_scope_for_user` and `team_permissions_for_user` (service role) and `has_permission_on`
  (the signed-in person, for RLS). A team counts only while the person is an active member, the
  team isn't archived, the record's row hasn't ended and the person is active staff
  (`is_active_org_staff`), so a parent put on a team gains nothing.
- The API's helpers are in `apps/api/src/lib/auth/team-access.ts`: `requireOrgPermissionOn(user,
org, key, target)` (§7's target, kept apart from `requireOrgPermission`, which still never counts
  teams), `holdsPermissionOn`, `permissionScope` and `requireOrgPermissionScope` for lists. A target
  is a classroom, a schedule (its `source_learning_space_id`), a channel (its classroom's), a family
  or a tutor. A schedule or channel with no classroom is role-only.
- `loadOrgAccess` (and `GET /org-access/:orgId/me`) returns `teamPermissions`: the keys held only
  through teams. They open an area; the API decides record by record. They are skipped for anyone
  whose role already holds every key a team can give.
- Now per classroom: schedules (every edit, cancel, move, split and the edit contexts), attendance
  (confirm, dispute, undo and the staff overrides, by schedule), the completed sessions list and its
  tutor and parent pickers (scoped to the team's classrooms and the people in them), editing a
  classroom (and its schedules), meeting options, meeting quality, the staff session page, the
  classroom list in Spaces, and the classroom and reported-session counts on staff Home. Creating
  classrooms, booking settings and other organization-wide actions stay role-only.

**Step 2, the database and the admin Classrooms pages, as built.**

- Migration `20261229220000_classroom_access_by_permission.sql` closes a gap older than this ADR:
  `can_manage_learning_space()` and `can_manage_schedule()` said yes to anyone with a staff or tutor
  role, and `authenticated` could insert, update and delete classrooms, their people, channels links
  and schedules directly, so every staff member and tutor could read and change every classroom.
  Now the helpers say yes only with `classrooms.view` from the role or a team that looks after the
  classroom (`has_permission_on`); a schedule follows its classroom, and one without a classroom
  needs the role. People in a classroom or schedule read it as before. `authenticated` and `anon`
  can no longer write those eight tables: every change goes through the API (service role), which
  checks the permission on the classroom. Tutors now see the classrooms they teach, not all.
- The database checks `classrooms.view`, so the built-in role defaults carry it
  (`DATABASE_CHECKED_PERMISSION_KEYS`).
- The one API path that wrote with the person's session, adding a schedule exception
  (`POST /schedules/exceptions`), now checks the schedule's classroom and writes with the service
  role. It also passed the recurrence's id where the booked-lesson check expected the schedule's,
  so that check never matched; it now gets the schedule.
- The classroom edit context returned any channel it was given; it now returns only the classroom's
  own.
- The admin Classrooms list and page read through the API (`GET /admin/learning-spaces`,
  `GET /admin/learning-spaces/:id`), which return only what the person may see; the web app keeps
  the display shaping. The frontend table-access baseline loses both files.
- The web opens an area, menu entry or button with `openingPermissions(access)`: the role's
  permissions and the team permissions in use (`STAFF_TEAM_ACTIVE_PERMISSION_KEYS`, the four
  classroom keys so far). Admin route gates, layouts, classroom actions, the calendar, a classroom
  channel's controls, the schedule server actions and the attendance routes use it, as they hand the
  work to the API. A web route that writes itself keeps checking the role only.

**Step 2, messages, live sessions, notices and "where this comes from", as built.**

- Migration `20261229230000_team_permissions_in_channels.sql` restates
  `resolve_conversation_access`, `can_staff_observe_channel` and `live_session_can_host` so that in a
  classroom's channel `messages.view`, `messages.post`, `messages.moderate` and `sessions.host` count
  from a team that looks after the classroom (`channel_permission_for_user`, by the channel's
  classroom). Other channels, direct messages and the organization-wide moderation queue stay
  role-only, so the web's `openingPermissions` still opens no messages area from a team.
- Messages and session alerts that go to a classroom's dedicated staff count a member whose team
  gives the needed key on that classroom. A classroom's history (`GET /audit/.../classroom/:id`)
  needs `classrooms.view` on the classroom.
- Mobile: the Assignments screen and the completed sessions history open from a team permission
  (`useOrgPermissions().canSomewhere`); the API still decides per classroom.
- `staff_team.access_changed` tells each member, not the person saving, when a save changes what
  they may do through a team: joining or leaving one that gives something, its permissions changing,
  what it looks after changing (on its page or from a classroom's, family's or tutor's own teams) and
  archiving it. It names the team and the permissions added or taken away. A failed notice never
  undoes the save.
- People with `roles.manage` see an **Access** tab on a staff member's page
  (`GET /org-roles/:orgId/members/:accountId/access`): each permission they hold, from their role
  (everywhere) or from which teams, with what each team looks after. A permission the role gives is
  shown as the role's, even when a team gives it too. **Superseded in part (2026-12-26).** The
  page's tab became **Teams**, the teams the person is on
  ([ADR-040](040-admin-polish-no-extra-fees-and-org-add-ons.md) §5). The endpoint is kept.

**Step 3, families and people, as built.** Step 3 is built in three parts: families and the
people in them (`users.view`, `users.update`); support (`support.answer` and the kept-to-team
categories of §6); then billing.

- Migration `20261230000000_family_access_by_permission.sql` closes a gap like step 2's:
  `families` and `family_links` were readable by every member of the organization, so any parent,
  child or tutor could list every family and which children belong to whom. Now a family is read by
  its own members (and whoever made it), owners and admins, and anyone with `users.view` on it
  (`has_permission_on`), so the built-in role defaults carry `users.view`. Writes stay owners' and
  admins'.
- A person is a target too (`{ accountId }`): in scope through the families they are in and, for a
  tutor, their tutor profile. `accountScope` gives the people a reader may see.
- The admin Users directory reads through the API (`GET /admin/users/:orgId/directory`), which lists
  everyone for the role and, for a team member, the people in the team's families and its tutors.
  The web app's own service-role directory read is gone. The Families list reads with the person's
  session, so the database scopes it.
- A person's page loads from `GET /admin/users/:orgId/accounts/:accountId/editor`, which
  checks view first (the same answer as `.../access`: view, edit, change role), returns 404
  without it, and only then reads the account and profile. The web app no longer reads the
  person with the service role (moved into apps/api 2026-12-25).
  A team may edit its people's details; changing a role or approval still needs `users.update`
  from the role. Their family links, settings and
  profile sections check the same.
- Who looks after a family or classroom (`GET /staff-assignments`) and the leads shown in the
  Families and Classrooms lists (`GET /staff-assignments/summary`) now follow the same rule, for
  classrooms too, which step 2 had left to the role.
- `users.view` and `users.update` from a team open the Users pages
  (`STAFF_TEAM_ACTIVE_PERMISSION_KEYS`). The Teams page stays with `users.view` from the role:
  teams are not records a team looks after.

**Step 3, support, as built.**

- Migration `20261230010000_support_by_team_permission.sql` puts the decision in one database
  function, `support_request_permission_for_user`, used by the API, by the database's read of
  support messages (`can_access_support_message`) and by notices. A request is open to someone
  with the permission from their role, from a team its category is routed to, or from a team that
  looks after the requester's family or, for a tutor's question, the tutor. Confidential requests
  keep their rule (role plus `support.confidential`).
- `support_category_teams.kept_to_team` makes §6 a setting per route, a **Keep to this team** box
  under Support routing. Billing and Tutor pay start ticked when routed
  (`SUPPORT_KEPT_TO_TEAM_BY_DEFAULT`), and existing billing and tutor-pay routes were set kept. A
  kept request is open to owners and to members of its team (with the permission from the team or
  their role), and to nobody else: not the role and not the family's home team. As built, the home
  team does not see it in the queue at all, rather than seeing that one exists; whoever owned it
  before it moved may stay a follower but is no longer told about it.
- The queue, a request's page, assigning and replies follow the function. A team member's reply in
  a thread counts as staff's answer only where they may answer that request. Only someone who may
  answer the request can be assigned it. Choosing an owner when a question is asked
  (`dedicated_support_owner`) counts a team's `support.answer` on the family, and routing followers
  (`support_route_request`) count the routed team's own `support.answer`.
- `support.answer` from a team opens the Support queue on the web (`STAFF_TEAM_ACTIVE_PERMISSION_KEYS`).
  The owner picker (`GET /support/staff?requestId=`) lists exactly those who may answer the
  request, team members included (added 2026-12-25).
- Moving a request to another topic checks it against the topic it will have
  (`support_request_permission_in_category_for_user`, migration
  `20261230040000_support_permission_in_a_topic.sql`, which the one-request function now calls).
  A chosen owner must be able to answer it there, and the owner until now lets it go if they
  can't. The mover gets `openToYou: false` when the move put it beyond them, and the page says so
  and turns off its controls (added 2026-12-25).

**Step 3, billing, as built.** Billing has no database rules of its own (the API reads it with
the service role), so this part is the API and the web app only.

- `requireBillingStaff` takes an optional family or tutor. With one, `billing.view`,
  `billing.operate` and `billing.refund` count from a team that looks after it; `billing.close`
  and `billing.settings` never do. `billingScope` gives a list the families or tutors it may show.
- Per family: the Billing family search (only the team's families), a family's billing page and
  summary, a payment quote, recording a payment from outside Stripe, reconciling or retrying a
  payment, a document's PDF and resending it, the family's currency, starting a refund, approving or
  rejecting one, recording a manual payout, and the refunds list (only the team's families). The
  family is looked up from the document, payment or refund when the call names only that.
- Per tutor: the tutor’s rates (`GET .../tutors/:tutorProfileId/rates`), shown on their page,
  and their earnings (`GET .../tutor-earnings/tutors/:tutorProfileId`, the **Earnings** tab on
  their page, added 2026-12-25): pay, cover-ups owed and payouts. A team sees them without family
  prices, which give away the margin; only the role sees those.
- Organization-wide billing stays with the role: the overview, exception queue, past due, bills and
  top-ups, payments received, month end, payouts, reports, classroom activation and tools, rate
  approvals, tutor earnings and offers, and settings. The Tutor earnings section stays with the role
  because it also loads the organization's margins and cover-ups; a team uses the tutor's page.
- On the web, `billing.view`, `billing.operate` and `billing.refund` from a team open Billing
  (`STAFF_TEAM_ACTIVE_PERMISSION_KEYS`), but only its **Families** and **Refunds** sections (`team`
  in `billing-sections.ts`). Someone with billing only from a team starts on Families.

**Step 4, assessments, as built.**

- Migration `20261230020000_assessments_through_the_api.sql` closes the database's own access
  first, as step 2b did for classrooms. Every signed-in member could read every test and question
  (answer keys included) and every delivery (with its public link token), any staff member could
  read every learner's skill mastery, and any staff, admin or owner could write tests, questions
  and the curriculum without `assessments.author`. Neither app uses these tables directly, so the
  test library and deliveries are now the API's only, and learners keep reading their own
  sessions, answers and results.
- A delivery sent to a classroom's channel belongs to that classroom. A session is in scope
  through its delivery's classroom or the learner's family. `assessments.view`, `assessments.assign`
  and `assessments.grade` count from a team there: the deliveries list (only its classrooms'),
  opening a delivery, its results and skill breakdown, creating one in a team classroom's channel,
  changing, deleting or relinking it, adding participants (only the classroom's people or the
  team's families'), and opening and grading sessions.
- A delivery with no classroom channel (a public link, or chosen people) belongs to no classroom,
  so only the role counts for it.
- The test library stays with the role: writing tests, questions and the curriculum needs
  `assessments.author`, which is never on a team. Someone who may assign through a team may read
  the test list and a test, to choose one; a test belongs to no classroom or family.
- On the web, a team's `assessments.*` opens Assessments (`STAFF_TEAM_ACTIVE_PERMISSION_KEYS`) on
  **Deliveries** only; the overview, curriculum, item bank and tests pages need the role
  (`roleOnly` in `ADMIN_PATH_PERMISSIONS`, checked by the admin route gate).

**Checking it stays that way, as built.**

- `apps/api/src/lib/auth/team-permission-checks.spec.ts` finds every check of a permission in use
  on teams that names no record: `requireOrgPermission`, `requireBillingStaff` without a family or
  tutor, and `access.permissions.includes`. Each must be listed there with why it is role-only:
  academy-wide money (§6), booking changes that charge a family, academy-wide settings, or a role
  fast path that the team check follows. A new one fails the test until it checks the record or
  is listed with its reason.
- Writing the list found three places that refused a team on its own records, now fixed. A
  staff member's own **My work** lists the families and classrooms their teams look after, and
  counts the open support requests a team lets them answer. A tutor's **options** and **invite
  link** on their person page open to a team that looks after the tutor; the academy's defaults
  stay with the role.

## Alternatives considered

| Option                                               | Why rejected                                                                                                                                    |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Scope a role ("Staff: only their teams")             | Two ways to grant the same permission, with rules about which wins. Moving the permission from the role to the teams says the same thing once.  |
| Hard-coded team kinds with fixed behaviour           | Every new kind needs a release, and what a team can do is hidden in code. Kinds as starting permission sets keep it visible and editable.       |
| A whole role per team (attach a custom role)         | Roles hold organization-wide keys (settings, reports) that make no sense on a few records, and the escalation check would be harder to explain. |
| Access through direct assignments too                | ADR-029 keeps assignments as responsibility. A lead given access by being picked would make every lead change an access change, with no review. |
| Work out scope (a family's team sees its classrooms) | Leaks shared classrooms to other families' teams, and scope would change with no row saying why. Bookings already put classrooms on both teams. |
| Keep `staff.assign` for creating teams               | Creating and staffing a team now hands out access; that deserves its own permission and the "can't give what you don't hold" rule.              |

## Consequences

### Positive

- An academy can keep each pod to its own families and classrooms, and give each kind of team only
  the tools its job needs.
- Payment details reach only people an owner trusted with them.
- Joining or leaving a team updates access everywhere at once, which matches how staff move between
  pods.
- Every grant is visible (its source), audited and told to the person.

### Negative / trade-offs

- Every read path in the steps of §8 must call the new check, including RLS on legacy web reads and
  Realtime. Until a step is done, its area stays organization-wide.
- Lists for team-scoped people are a join through `team_scope`, slower than "everything".
- An owner who wants scoped staff has to move permissions off the Staff role, a deliberate step.

### Risks

- A read path that is missed keeps showing everything to a role holder. That is today's behaviour,
  not a leak, but a team-only person sees nothing there until it is fixed. Each step lists its read
  paths and tests them.
- A permission check with a target in one place and without it in another could give a team member
  an organization-wide action. `requireOrgPermission` without a target ignores teams, and a test
  checks that every team-grantable key is only checked with a target where teams apply
  (`apps/api/src/lib/auth/team-permission-checks.spec.ts`, below).
- Many permission-bearing teams make "why can I see this" harder. The source shown in §5 answers it.

## Settled questions

- **Who sees which team gives someone their access?** Only people with `roles.manage`, as built in
  step 2. A person's own profile and the parent-facing app don't show it. Decided 2026-12-25.
- **Who may create teams that grant permissions?** Anyone with `teams.manage`, under the rule that
  they can't give a team a permission they don't hold themselves (step 1). An owner who wants to
  stop this takes `teams.manage` off the role. Decided 2026-12-25.

## References

- [ADR-010](010-org-roles-and-permissions.md), [ADR-012](012-granular-permissions-and-editable-builtin-roles.md),
  [ADR-029](029-dedicated-staff-for-families-and-classrooms.md), [ADR-036](036-staff-teams-for-classrooms.md)
- Permission catalogue: `packages/shared-types/src/payloads/org-access.ts`
- Current check: `has_org_permission_for_user()`; API module `apps/api/src/modules/staff-teams`
- Step 1: migration `20261229200000_team_permissions.sql`
- Step 2: migrations `20261229210000_team_permission_checks.sql`,
  `20261229220000_classroom_access_by_permission.sql` and
  `20261229230000_team_permissions_in_channels.sql`; API `apps/api/src/lib/auth/team-access.ts`
- Step 3: migrations `20261230000000_family_access_by_permission.sql` and
  `20261230010000_support_by_team_permission.sql`; API
  `apps/api/src/modules/admin-users/admin-user-directory.service.ts`,
  `apps/api/src/modules/support/support.service.ts` and
  `apps/api/src/modules/billing/require-billing-staff.ts`
- Step 4: migration `20261230020000_assessments_through_the_api.sql`; API
  `apps/api/src/modules/assessments/assessment-access.ts`

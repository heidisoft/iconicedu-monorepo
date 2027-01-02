# Dedicated Staff

**Last Updated:** 2026-12-21

Who looks after each family and classroom ([ADR-029](../decisions/029-dedicated-staff-for-families-and-classrooms.md)).
Migrations: `20261227000000_staff_assignments.sql`,
`20261227010000_route_to_dedicated_staff.sql`, `20261227030000_staff_cover_and_handover.sql`,
`20261227040000_family_contacts.sql`, `20261227050000_new_family_leads.sql` and
`20261227100000_family_contact_shown_by_default.sql`. API: `apps/api/src/modules/staff-assignments`.
Staff teams ([ADR-036](../decisions/036-staff-teams-for-classrooms.md)): migrations
`20261229140000_staff_teams.sql`, `20261229150000_staff_team_homes.sql`,
`20261229160000_support_routed_followers.sql`, `20261229170000_new_family_team.sql`,
`20261229180000_new_family_lead_from_team.sql`, `20261229190000_new_tutor_team.sql`,
`20261229200000_team_permissions.sql`, `20261229210000_team_permission_checks.sql`,
`20261229220000_classroom_access_by_permission.sql`,
`20261229230000_team_permissions_in_channels.sql`,
`20261230000000_family_access_by_permission.sql`,
`20261230010000_support_by_team_permission.sql` and
`20261230020000_assessments_through_the_api.sql`
([ADR-037](../decisions/037-teams-grant-permissions-on-what-they-look-after.md)), API
`apps/api/src/modules/staff-teams` and `apps/api/src/lib/auth/team-access.ts`.

Dedicated staff and teams are the **Dedicated staff & teams** add-on: an organization without it
switched on assigns no leads or teams and shows none of these pages ([Organization Add-ons](org-add-ons.md)).

Phases 1 to 5 of the [plan](../../plan/feature-dedicated-staff-1.md) are built: staff can be assigned, can
see what is theirs, hear about it first, and are covered when they are away or leave. Families can see
their contact if the organization chooses.

## Assigning Someone

Each family and classroom can have one **lead** and a **team** of up to 20:

- **Family:** Admin → Families, then **Staff** on the family.
- **Classroom:** Admin → Classrooms, open the classroom, then the **Dedicated staff** tab. It saves
  on its own, separately from the classroom's **Save changes**.

Both choose the lead there. Their team comes from the [teams](#teams) ticked there (for a family,
its [home teams](#home-teams)), not from people picked one by one. Anyone added to one directly
before is listed under **Added directly**, so they can be removed.

Anyone active with an Owner, Admin or Staff role can be assigned. Someone who is suspended stays
assigned, marked as unable to act, because a suspension can end.

An assignment is a responsibility, **not access**. It gives no permission and hides nothing: staff
still see the families and classrooms their role allows. The screen warns when an assigned person's
role lacks a permission the work needs:

| Assigned to | Permissions the work needs               |
| ----------- | ---------------------------------------- |
| A family    | `support.answer`                         |
| A classroom | `messages.view`, `classrooms.attendance` |

Admins do not hold `support.answer` or `messages.view` by default, so an admin chosen as a lead shows
this warning until the organization adds them to the Admin role.

**A suggested lead.** On a family with no lead, the picker suggests someone: of the people who hold
`support.answer` and aren't away, whoever leads the fewest families, then by name. **Make them the
lead** fills in the choice; nothing is saved until **Save staff**. Nothing is assigned automatically,
as nobody's capacity or working hours are recorded. Classrooms get no suggestion.

## Teams

A **team** is a named group of staff who look after classrooms together, such as a maths support
group or a weekend desk ([ADR-036](../decisions/036-staff-teams-for-classrooms.md)). Manage them in
**Admin → Users → Teams**, a table of the teams with their members and what they look after. Two
sibling pages under Staffing in the side menu hold the organization-wide team settings:
**Support routing** (`…/users/teams/support-routing`) and **Newcomers** (`…/users/teams/newcomers`)
([ADR-040](../decisions/040-admin-polish-no-extra-fees-and-org-add-ons.md) §2). **New
team** and each team's name open the team's own page (`…/users/teams/new`, `…/users/teams/<id>`),
with tabs for **Details** (a name and an optional description), **Members** (anyone who can be
assigned) and **Looks after** (classrooms, families and tutors). A team is archived from its row's
menu or its page, after a confirmation.

- **A classroom can have several teams**, and someone can be on several teams.
- **The classroom keeps its own lead.** Everyone on its teams is also its team: they see it in Mine
  and on Home ("Through Maths support"), and hear about it after the lead and the classroom's own team.
  Nobody is listed twice.
- **Nothing is copied.** Adding someone to a team gives them every classroom it has at once; removing
  them, or archiving the team, takes them all away.
- **A classroom's team comes from its teams.** Its **Dedicated staff** tab has the lead and a tick
  box for each team, with how many people are on it. Ticking or unticking one saves with **Save
  staff** (`PUT /staff-teams/classrooms/:learningSpaceId`, `staff.assign` and `classrooms.view`),
  gives the team a new version and writes `staff_team.updated`. A save from an old view is refused
  (409). There is no picker for people on a classroom; anyone added directly before shows under
  **Added directly** and can be removed. **Manage teams** links to the Teams page.
- Being on a team gives access only through the team's permissions (below). When a save changes what
  someone may do through a team (joining or leaving it, its permissions, what it looks after, or
  archiving it), they get a `staff_team.access_changed` notice naming the team and what was added or
  taken away; the person saving gets none.
- **Kinds and permissions** ([ADR-037](../decisions/037-teams-grant-permissions-on-what-they-look-after.md)).
  A team's page has a **What it may do** tab: a **Kind** (Home pod,
  Classroom support, Scheduling, Billing, Payouts or Custom), which fills in the permissions it starts
  with, and the permissions its members are to have on what it looks after. Only per-record
  permissions can be chosen. The list shows each team's kind.
- **What a team's permissions open.** A member may use them on the team's classrooms only, alongside
  whatever their role gives everywhere: the classroom in Spaces, its schedule and sessions, its
  attendance (the completed sessions list shows only those classrooms), editing it, its meeting
  options and quality, staff Home's counts, and the classroom's history. In the classroom's channel,
  message and session permissions from the team count too: reading as an observer, posting,
  moderating and hosting the live session; message alerts for the classroom reach them. On mobile the
  Assignments screen and completed sessions open for them. **Admin → Classrooms** lists and opens only
  those classrooms, and the menus show the classroom areas. Anything organization-wide (creating classrooms,
  settings) still needs the role.
- **People and families from a team.** `users.view` and `users.update` from a team hold on the people
  in the team's families and on its tutors. **Users** lists only them, a person's page opens only for
  them, and **Families** shows only the team's families. A member may edit their details, but changing
  someone's role or approval still needs the role, and the **Teams** page stays with `users.view` from
  the role.
- **Support from a team.** `support.answer` from a team opens the Support queue for questions from
  the team's families and tutors, and in the categories routed to the team. Their replies count as
  staff's answer only there, and only someone who may answer a request can be assigned it.
- **Billing from a team.** `billing.view`, `billing.operate` and `billing.refund` from a team (only an
  owner can give them) open **Billing → Families** and **Refunds** for the team's families, and a
  tutor's **Rates** for its tutors. The rest of Billing (overview, queues, month end, reports, tutor
  earnings, settings) stays with the role.
- **Assessments from a team.** `assessments.view`, `assessments.assign` and `assessments.grade` from a
  team open **Assessments → Deliveries** for the deliveries sent to the team's classrooms: opening
  them and their results, sending new ones in those classrooms, and grading. The test library
  (curriculum, item bank, tests) stays with the role, though a team that sends may pick any test.
- **Nobody can hand out what they don't hold.** A permission someone doesn't hold through their role
  is greyed out for them. Adding people to a team, or giving it a classroom, family or tutor (on its
  page, from a classroom, family or tutor, or as the team for new families or tutors), needs every
  permission the team gives. Only owners can give billing permissions, or add people to, take people
  off or archive a team that has them. Changes are recorded as `staff_team.permissions_changed`.
- **Where access comes from.** A staff member's page has a **Teams** tab: the teams they are on,
  each with what it looks after, how many members it has and, for people who manage or assign
  teams, a link to it. What a role gives is set in **Settings → Roles**
  ([ADR-040](../decisions/040-admin-polish-no-extra-fees-and-org-add-ons.md) §5).

### Home teams

A team can also be given **families** and **tutors** to look after: their home team.

- A family's home team counts as the family's team, after its own lead and team. Its members hear
  about the family's questions, but **a home team never owns one**: only the family's lead, or
  someone on the family's own team, is picked as owner.
- A tutor's support question goes to the members of their home teams who answer support, with no
  owner. A tutor with no team, or none who can answer, goes to everyone as before.
- **A booking adds its classroom to both home teams** (the family's and the tutor's), and gives the
  classroom the family's lead if it has none, telling the lead. This happens once, when the
  classroom is made (`add_classroom_to_home_teams()`, called from classroom provisioning). A failure
  is logged by `HomeTeams` and the classroom is made anyway.
- **Where to choose them:** a family's **Staff** dialog on the Families page, a tutor's **Teams** in
  their row menu on the Tutors list (`GET`/`PUT /staff-teams/tutors/:profileId`), or **Looks after**
  on the team's own page. Choosing needs `staff.assign`; with only `users.view` the teams are shown
  read-only. A save made from an old view is refused (409).
- **Giving a team a family or tutor offers their existing classrooms too:** "Also look after their N
  classrooms", ticked by default. Use it for classrooms booked before home teams, or when a family
  moves to another team. Taking a family or tutor off keeps their classrooms on the team; untick them
  under **Looks after → Classrooms** if needed. Only a booking gives a classroom the family's lead.
  The family and tutor dialogs offer the same as **Also look after the classrooms they're in now**,
  without a count; it needs `classrooms.view` and is skipped without it.
- **New families can join a team from the start.** **New families** on the Newcomers page chooses a team
  that every family made from then on joins as its home team, in the same step that gives it the lead
  for new families (`PUT /staff-teams/new-families`, `staff.assign`; recorded as
  `staff_team.new_families`). The family is then on the team before its first booking, so that
  classroom joins the team too. Families made before the choice, and any family that has had a home
  team, are left alone, so taking one off by hand lasts. Archiving the team clears the choice. A
  failure is logged by `DefaultFamilyLead` and the family is made anyway.
- **A new family's lead can come from that team.** Unless a lead for new families is chosen (which
  comes first), the team's member who leads the fewest families becomes the new family's lead: only
  active staff who can answer support (`support.answer`) and aren't away, ties by name, as the Staff
  picker suggests. The lead and the parent are told. So a team alone gives every parent a named person,
  and new families are spread across the team. Nobody who fits: the family needs a lead
  (`assign_family_lead_from_team()`).
- **New tutors can join a team from the start.** **New tutors** on the Newcomers page chooses a team that
  every tutor joins as their home team when they finish signing up as a tutor
  (`PUT /staff-teams/new-tutors`; recorded as `staff_team.new_tutors`;
  `assign_default_tutor_team()`, called from onboarding). Their first question then reaches the
  team rather than everyone. The rules are those for new families: never a tutor who signed up
  before the choice or who has had a home team, cleared when the team is archived, and a failure is
  logged by `DefaultTutorTeam` and the sign-up goes ahead. Tutors get no lead.
- Families and tutors are never members and gain no access.

### Support routing

**Support routing**, its own page under Teams, sends a support category to a team, such as Payments and
invoices to a billing team, or **Tutor pay** to a payouts team. A request in a routed category:

- has **no automatic owner**; staff can still assign one;
- is followed by the team's members who answer support, when it is asked in that category or moves
  into it, and whoever owned it until then follows it too;
- is never routed when confidential, and Confidential can't be routed;
- stops being routed when its team is archived.

**Keep to this team** closes a routed category to everyone but the team's members and owners: not
the role, and not the family's home team, which no longer sees the request or hears about it.
Billing and Tutor pay start ticked when routed. Moving a request into a kept category hides it from
whoever moved it unless they are on the team or an owner.

Moving a request into a routed category tells each new follower that it moved
(`support.request.routed`, a push and inbox notice naming the team, topic and requester, never the
question). Asking in a routed category needs no such notice: the team already follows it.

**Tutor pay** is offered only to tutors. The API gives each requester their own topic list on **My
requests** and refuses a topic they aren't offered; staff can set any.

`GET /staff-teams?orgId=` needs `users.view`. `POST /staff-teams`, `PUT /staff-teams/:teamId` and
`DELETE /staff-teams/:teamId` (archive) need `staff.assign`, as does `PUT /staff-teams/routing`, and
changing a team's classrooms also needs
`classrooms.view`. A save carries the version the person opened, so a save from an old view is refused
(409). Changes write `staff_team.created`, `staff_team.updated` and `staff_team.archived` to the audit
log. Team names are unique among the organization's active teams; archiving frees the name.

## New Families

Signing up creates no family. One is created when a parent adds or invites their first child, and it
then needs a lead:

- **Staff Home** (web) counts **families that need a lead**, for people with `users.view` and
  `staff.assign`. It opens Admin → Users → Families → **Needs a lead**.
- **Lead for new families**, at the top of that page and on Users → Teams → **Newcomers**, gives every family created from then on a lead at
  once. It is **Nobody** until someone is chosen. The lead is told, and so is the parent if they can see
  their contact.
- Families that existed before the choice, or that have ever had staff, are left alone.
- If the chosen person is suspended or no longer staff, new families need a lead again and the setting
  says so. A handover does not change this setting.
- If the Newcomers page has a **team for new families** ([Home teams](#home-teams)), the family joins it
  at the same moment, and when no lead for new families is chosen, its lead comes from that team.
- If a child is invited by email, the lead is assigned at once, but the parent sees them only after the
  child accepts, and gets no notice then.

**Questions asked earlier** and still without an owner go to the family's staff when someone is
assigned, or when the person who asked joins the family. A resolved or confidential question does not
move, nor one that has an owner.

A parent without a child can't be given a lead. New classrooms get no lead by default and are not
counted on Home; see **Needs a lead** under Classrooms.

The routes are `GET` and `PUT /staff-assignments/default-lead`. Changes to the setting and automatic
assignments are in the audit log.

## Seeing What Is Yours

| Where                        | What it shows                                                                             |
| ---------------------------- | ----------------------------------------------------------------------------------------- |
| Families and Classrooms      | A **Lead** column, and the **Mine** and **Needs a lead** views in the side menu           |
| Staff Home (web)             | My families and classrooms, and my open support requests. Hidden with nothing assigned    |
| A staff member's page, Users | A **Looks after** table: each family and classroom, lead or team, searchable by kind      |
| Mobile Home, for staff       | **My families and classrooms**: a classroom opens its chat, a family its support requests |

- **Needs a lead** includes a family or classroom whose lead can't act now, such as someone suspended.
- Archived classrooms are left out of both views, Home and the mobile list.
- Everything follows the reader's role: families need `users.view`, classrooms `classrooms.view`. A
  classroom's chat opens only for its members and people with `messages.view`, and a family's requests
  need `support.answer`, `users.view` and the support queue. Without them the row is shown but doesn't
  open.

The API routes are `GET /staff-assignments/summary`, `/mine` and `/person`, and `familyId` on
`GET /support/requests`.

## Report

Admin → Reports → **Dedicated staff** needs `reports.people` (Staff, Admin and Owner have it by
default). It names staff and families, which `reports.view` alone promises not to.

- **Today:** families with a lead who can act, families that need a lead, and for each person the
  families and classrooms they lead or are on the team of, their open questions, and when they are
  back if away. Confidential questions are not counted.
- **Over the chosen period:** new questions from parents and students, the share answered within 24
  hours, and the median time to a first staff reply for families that had a lead when they asked and
  for those that didn't. Tutors' questions, confidential ones and continuations are left out.

The first-reply split uses who led the family at the moment of asking, from the assignment history, so
reassigning a family later doesn't move its old questions.

## Who Hears First

| What happened                    | Who is told                                                        | Permission needed       |
| -------------------------------- | ------------------------------------------------------------------ | ----------------------- |
| A parent or student asks support | Their family's lead and team, then its home team. The lead owns it | `support.answer`        |
| A lesson is disputed or reported | The classroom's lead and team; if none, the staff of its family    | `classrooms.attendance` |
| Nobody has opened a message      | The classroom's lead and team; if none, the staff of its families  | `messages.view`         |
| A tutor asks support             | Their home team; without one, everyone who answers support         | `support.answer`        |
| A question in a routed category  | The category's team, as followers, and its home staff; no owner    | `support.answer`        |
| A confidential question          | Holders of `support.confidential` only. Assignments are ignored    | `support.confidential`  |

- Someone who is suspended or [away](#time-away), or whose role lacks the permission, is skipped. If the lead can't answer
  support, the first team member who can owns the question.
- **If nobody assigned can act, everyone is told, as without assignments.** The same happens when any
  one of the families involved has nobody able to act, and when the lookup fails (logged by
  `DedicatedRecipients`).
- Separated parents have a family each. A parent's question or dispute goes to their own family's
  staff. A student's goes to both, and a question has an owner only if both would choose the same
  person. A dispute reported by a tutor or by staff goes to the families of the lesson's students.
- An unanswered question still reminds everyone who answers support after 24 hours.
- A parent can choose [**Ask in confidence**](support-queue.md#asking-in-confidence) before sending.
  The lead is then never told. If they mark the question confidential only afterwards, on **My
  requests**, the lead stops owning it and hears nothing more, but **has already had the first
  notice**.
- Class requests get an owner in the same way. Who is told about them is unchanged: every member of
  the request's channel.

The database chooses a question's owner (`dedicated_support_owner()`), so it is set however the
message was sent. `apps/api/src/lib/staff-assignments/dedicated-recipients.ts` chooses who is told,
because the database doesn't know every permission.

## Time Away

A first and last day, both included. Staff set their own on Home (web) or **My families and
classrooms** (mobile). Someone with `staff.assign` can set it for others, on the person's **Looks
after** tab.

- They keep their assignments and open requests. Being away is not **Needs a lead**; lists and the
  staff editor show **Away until**.
- New questions, disputes and unopened messages skip them, so the team hears, or everyone without one.
- When a parent writes again in a request whose owner is away or suspended, the family's other staff
  are told, or everyone. The owner doesn't change. A resolved request that is asked again goes to
  someone who is here.
- Days are whole days in the person's own timezone when they were saved. Changing the timezone later
  doesn't move them.

## Handover

Admin → Users, open the person, **Looks after**, then **Hand over**. It shows what will move first:
families, classrooms and open support requests. A family's requests go with it. It needs
`staff.assign`, and `users.view` or `classrooms.view` for what is moved.

- All of it moves, or none. If anything changed meanwhile, the save is refused and the list reloads.
- The new person gets one notice, and the audit log one entry.
- Someone already on the team who takes over as lead leaves the team.
- Requests need a receiver with `support.answer`. By default an Admin doesn't have it, so they can take
  the families and classrooms but not the requests.
- Confidential requests are only counted and moved by someone with `support.confidential`. Nobody else
  is told that any exist.

## When Someone Leaves

Deleting an account, or removing someone's last Owner, Admin or Staff role, ends their assignments
and their team memberships straight away (database triggers, so it holds however it is done). A
handover moves direct assignments only; whoever takes over joins the teams themselves if they should:

- Families and classrooms they led show under **Needs a lead**.
- Their open requests go to whoever covers the family, or back to **Unassigned**. Confidential ones
  always go back to Unassigned.
- When a parent writes again in a request that has no owner or followers, their staff or everyone is
  told, whether or not it was ever answered.

Users and Roles warn first, with a link to the handover. **To change someone's staff role, add the new
role before removing the old one**; the other way round ends their assignments. A suspension ends
nothing, because it can be lifted.

Release the migration, then the API, before web and mobile: the new screens read days away from it.

The API routes are `POST /staff-assignments/away`, `DELETE /staff-assignments/away/:id`, and `GET` and
`POST /staff-assignments/handover`.

## What Families See

A parent can see the lead of their family, and of each of their children's classrooms, as **Your
contact**:

- **Web:** in the sidebar above their name, on every page. It opens a card with who they are, what
  they look after and, while away, who covers. Also on Home and on their support requests.
- **Mobile:** at the top of the Messages tab, and on Home. On Home, a family with no lessons coming
  sees the **Your contact** card. Once lessons are coming, the card goes and the contact takes the
  **Support** button's place at the top right: their avatar and "Ask Marc", which opens the same
  ask-a-question sheet. Families without a contact keep **Support**
  ([ADR-040](../decisions/040-admin-polish-no-extra-fees-and-org-add-ons.md) §9).

**Ask a question** opens a small composer where the parent is. It says who will answer (their contact,
or who covers while they are away) and sends a new question to the support channel
(`POST /staff-assignments/my-contacts/ask`), where it goes to the family's staff first like any other.
After sending, **Open the conversation** goes to it in Support. With **direct messages** chosen, the
button is **Message** and opens a direct message instead.

Settings → Messaging → **Parents see** chooses for the organization:

| Setting                                      | Stored as | What a parent gets                                   |
| -------------------------------------------- | --------- | ---------------------------------------------------- |
| Nothing                                      | `hidden`  | No card, and no sign that a contact exists           |
| Their contact, with messages through support | `support` | The default. The card, with **Ask a question**       |
| Their contact, with direct messages          | `direct`  | The card, with **Message**, which opens a direct one |

A family or classroom can have its own choice, where its staff are assigned (**What this family sees**).
It needs `staff.assign`; the organization's needs `settings.messaging`.

- A family's own choice covers its lead, and the leads of its children's classrooms that have none.
- When the family and the classroom both have one, the **stricter** applies to that classroom's lead.
- Both parents of one family see the same. Separated parents with a family each see only their own
  family's lead. A classroom's lead is shown to every parent in it.
- Parents see a name, a photo if it is a public link (otherwise an initial), what the person looks
  after, and while they are away, until when and who covers. Never an email address, a phone number or
  the team.
- While the contact is away, **Message** becomes **Ask a question**.
- A question goes to the _family's_ staff, as any other does, even from a classroom lead's entry.
- An academy that would rather not show names yet chooses **Nothing** first: contacts are shown by
  default once dedicated staff is on.
- Turning `direct` off stops new direct messages. **Ones already started stay open**, as with the other
  messaging rules. Parents can always message staff who are participants in their child's class.
- A lead whose profile is a tutor's is never opened to direct messages here; parents reach tutors
  through an active class.
- Parents get one notice (`staff.contact.changed`) when someone becomes their visible contact, by an
  assignment or a handover. Changing the setting sends nothing.

`family_contacts()` in the database decides all of this, for the card and for who may be messaged. The
routes are `GET /staff-assignments/my-contacts` and `PUT /staff-assignments/contact-rule`; changes are
in the audit log.

## Who Can Assign

| Action                                                                                 | Permission                                                            |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| See who is assigned                                                                    | `users.view` for a family or tutor, `classrooms.view` for a classroom |
| Change who is assigned                                                                 | `staff.assign` (**Assign dedicated staff**), as well as the one above |
| Change what a team looks after, support routing, the teams for new families and tutors | `staff.assign`                                                        |
| Make, rename and archive teams, change their members, kind and permissions             | `teams.manage` (**Manage teams**)                                     |

The classroom editor itself opens only with `classrooms.update`.

Owner and Admin hold `staff.assign` and `teams.manage` by default. Both can be added to Staff or a
custom role in Settings → Roles. The migration adds `staff.assign` to an organization's own Admin set
if that set includes `users.update`, and `teams.manage` to every role set that holds `staff.assign`.
Seeing teams needs `users.view`.

## How It Is Saved

- `save_staff_assignments()` replaces the staff of one target in one transaction and writes
  `staff_assignments.updated` to the organization audit log.
- The save carries the assignments the person was looking at. If someone else changed them first it is
  refused (409), and the screen offers a reload.
- Changing someone's part ends their row (`ended_at`, `ended_by`) and adds another, so the table
  is also the history. Unique indexes allow one active lead for each target.
- Clients have no access to the table. The API reads it, and only the function writes it.
- `dedicated_staff()` returns who can act now: the classroom's staff (its lead, its own team, then
  the members of its teams), then each family's (its lead, its own team, then its home team), each
  person once. The support trigger and the API's notices both use it, so teams need no routing of
  their own.
- `support_route_request()` checks `support_category_teams` first: a routed category gets followers
  and no owner. The API calls `route_support_request_to_team()` when staff or the requester move a
  request into one.

Each person given a new part gets one notice (`staff.assignment.added`), except the person who made the
change. Removing someone sends nothing.

## No Flag

Dedicated staff has no feature flag: the screens (Teams included), `/staff-assignments` and
`/staff-teams` are available as soon as the API is deployed, under the permissions above. Routing
follows any assignments that exist.

# ADR-036 — Staff teams that look after classrooms

**Date:** 2026-12-25
**Status:** Accepted (built 2026-12-25; home teams and support routing added the same day, §7–§10; the team for new families and a lead from it added the same day, §11–§12; team pickers for families and tutors and the team for new tutors added the same day, §13)

Builds on [ADR-029](029-dedicated-staff-for-families-and-classrooms.md) (a lead and a team for each
family and classroom) and keeps its rule that an assignment gives no access.

---

## Context

ADR-029 lets each classroom have one lead and a team of staff, chosen person by person. Academies
organise staff in groups, such as a maths support group or a weekend desk, and the same group looks
after many classrooms. Today an admin has to add every person to every classroom, and has to visit
each classroom again when someone joins or leaves the group. Staff can't see which group a classroom
belongs to, so "who do I ask when something goes wrong here?" has no answer beyond the lead.

This is the common model in help desks and on-call tools: a named owner plus an assigned group
(Zendesk and ServiceNow assignment groups, PagerDuty escalation teams, GitHub CODEOWNERS teams). The
owner answers first; the group is who else is responsible and who covers.

## Decision

### 1. A team is a named group of staff

A team has a name (unique among the organization's active teams), an optional description, and
members. Members are people who can be assigned dedicated staff work (owners, admins and staff, the
same people as ADR-029's candidates). Someone can be on any number of teams. Teams are managed in
**Admin → Users → Teams**.

### 2. Teams look after classrooms, and a classroom can have several

A team is given any number of classrooms, and a classroom can belong to any number of teams. A
classroom keeps its own **lead** (ADR-029): one person who answers first. Its teams add the group
responsible when help is needed.

A classroom's team comes from its teams, not from people picked one by one. Its **Dedicated staff**
tab chooses the lead and the teams (`PUT /staff-teams/classrooms/:learningSpaceId`), with the same
permissions as giving a team classrooms (§5). It offers no picker for people. Anyone added to a
classroom's team directly before stays listed under **Added directly**, so they can be removed.
The API still keeps direct classroom team members, because a handover (ADR-029) moves them. Families
keep their own picker.

### 3. A team's members are the classroom's team, worked out when asked

Team members are never copied onto classrooms. `dedicated_staff()`, the one place that says who looks
after a target, adds the members of every team on a classroom with the role `team`, after the
classroom's lead and its directly assigned team, and leaves out anyone already listed. So:

- someone who joins a team looks after every classroom it has, at once, and someone who leaves stops;
- notices, the Mine lists, staff Home, cover while the lead is away and a parent's contacts all follow
  without their own changes; and
- the classroom's **Dedicated staff** tab lists its teams and lets someone with `staff.assign`
  choose them (§2).

Families keep their direct assignments, and can also have home teams (§7).

### 4. Still responsibility, never access

> Superseded by [ADR-037](037-teams-grant-permissions-on-what-they-look-after.md), with the
> team-creating part of §5: teams grant permissions on what they look after (stored from step 1,
> used from step 2), and creating and staffing teams needs `teams.manage`.

As in ADR-029 §1, being on a team gives no permission and shows nothing new. Someone without the
permission a piece of work needs is skipped, as before.

### 5. Permissions, history and leavers

- Seeing teams needs `users.view`. Creating, changing and archiving them needs `staff.assign`, and
  giving a team classrooms also needs `classrooms.view`.
- Teams are archived, not deleted. Leaving a team and taking a classroom off one end the row
  (`ended_at`), so there is a history. Changes are written to the audit log as `staff_team.created`,
  `staff_team.updated` and `staff_team.archived`.
- When someone stops being staff, `end_staff_work()` ends their team memberships along with their
  assignments. A handover (ADR-029) moves direct work only; the person taking over joins the teams
  themselves if they should.
- Like ADR-029, the screens sit behind `enable-dedicated-staff`, and the API refuses `/staff-teams`
  while it is off. **As built (2026-12-26).** The flag was removed before release, because nothing here was live yet. The screens and `/staff-teams` are always available, under
  their permissions.

### 6. Storage

Three tables, read and written only by the API (row-level security on, no client policies):
`staff_teams`, `staff_team_members` and `staff_team_classrooms`. Each row is checked against its
organization with composite foreign keys, as `staff_assignments` is. §7 and §9 add
`staff_team_families`, `staff_team_tutors` and `support_category_teams`, stored the same way.

### 7. Home teams: a team can also look after families and tutors

A family has several tutors, and a tutor teaches many families, so a team that should connect them
can't belong to only one side. A team can therefore also be given **families** and **tutors**. That
team is their **home team** (a "pod"): the people who know them.

- A family's home-team members count as the family's team in `dedicated_staff()`, after the
  family's own lead and directly assigned team, so they hear about the family's questions as
  directly assigned team members do.
- A home team never chooses an owner. `dedicated_support_owner()` still picks only from people
  assigned to the family directly; a team has no lead, so its members are told and nobody is picked
  for them.
- Tutors are not staff and get nothing to do here: being on a team's list of tutors only says
  which staff look after that tutor (§10).

### 8. A booking adds the new classroom to both home teams

When a booking becomes a classroom, the classroom is added to every active team that has the
booking's family or its tutor, so the staff who know either side look after the class. If the
classroom has no lead, the family's lead becomes its lead, so a classroom with teams still has one
person who answers first (§2). Both happen once, at booking: afterwards the classroom's teams and
lead are edited like any other. A failure here is logged and never stops the classroom being made.

Classrooms that already exist join when their family or tutor does. Giving a team a family or tutor
offers to bring along the classrooms they are in now ("Also look after their 4 classrooms", ticked
by default). This covers classrooms booked before home teams existed and a family moving to another
team, which booking alone never would. Taking a family or tutor off a team keeps those classrooms,
because something else may have put them there; the dialog says so, and they can be unticked. The
family's lead is given only at booking: changing the lead of a classroom that is already running is
left to someone deciding it.

### 9. Specialist teams answer some kinds of question

Some questions need a specialist rather than the people who know the family: payments, or a tutor's
pay. An academy can map a support category to a team in **Admin → Users → Teams → Support
routing**. Requests in a mapped category:

- have no automatic owner, as the specialist team decides who takes it; staff can still assign
  someone;
- get the team's members who answer support as followers when the request moves into the category,
  and the person who owned it until then stays on as a follower, so the home team is kept in the
  loop;
- are never routed this way when confidential: confidential requests keep their own trusted
  handlers (ADR-029), and Confidential can't be mapped;
- tell each new follower that the question moved to the team (`support.request.routed`), naming the
  team, the topic and who asked, never the question. A question asked in a mapped category needs no
  such notice: the team follows it from the start, so its first message reaches them.

A new category, **Tutor pay** (`tutor_pay`), is for tutors' pay and payout questions, so it can go
to a payouts team. Only tutors are offered it: each category says who may choose it, and the API
gives each requester their own list of topics and refuses any other. Staff can set any category; a
requester then sees the one staff chose at the top of their list.

### 10. A tutor's question goes to their home team

ADR-029 sends a tutor's support question to everyone who answers support, because a tutor has no
family. With home teams, it goes to the members of the tutor's teams who answer support, and to
everyone only when the tutor has no team or none of its members can answer. As with families (§7),
nobody is picked as owner.

### 11. New families join a chosen team

A booking adds its classroom only to the teams its family is on at that moment (§8), and a new family
was on none until someone added it by hand. A family that booked first never got that classroom on a
team. An organization can therefore choose a **team for new families**, beside its lead for new
families (ADR-029), on the Teams page.

- When a family is made (its parent's first child, or a child invite), it joins that team as its home
  team, in the same step that gives it the lead for new families. So it is on the team before its
  first booking.
- Once: never a family made before the choice, and never one that has had a home team, so taking a
  family off the team by hand lasts. The team gets a new version, so an editor opened before can't
  quietly drop the family, and its history says the family was added as new.
- Archiving the team clears the choice. A failure is logged and never stops the family being made.
- Choosing, changing or clearing it needs `staff.assign` and is recorded as
  `staff_team.new_families`. It sends no notice, as with any team change (§4).

### 12. A new family's lead can come from its team

Parents see only a family's lead, never its team (ADR-029). A team for new families with no lead for
new families therefore gave a parent nobody to see, and a family's questions reached the team with no
owner. A single lead for new families has the opposite problem: every new family goes to one person,
and none get a lead once that person leaves.

- When a new family joins the team for new families (§11) and the lead for new families gave it
  nobody, the team's member who leads the fewest families becomes its lead. Only people who can
  answer its questions (`support.answer`), are active staff and aren't away count; ties go by name.
  This is the same choice the Staff picker suggests (`suggestFamilyLead()`).
- The lead for new families, when chosen, still comes first: it is the override.
- The lead and the parent are told, as with any new lead, so the parent has a named person as soon as
  they add their first child. The family's history says the lead came from the team.
- Once, like the lead for new families: only a family that has never had staff. Nobody who fits
  leaves the family under **Needs a lead**, as before.
- New families joining one team take turns (the team row is locked), so two at once don't both go to
  the same person.

### 13. Families and tutors choose their teams, and new tutors join one

Home teams (§7) could be given only from the team's own page, while a family's Staff dialog still
offered to add people one by one. Adding a person to a family by hand is what teams replace, as the
classroom's Dedicated staff tab already does (§2), and a tutor had no place to see or change their
teams at all. A new tutor was on no team, so their first question went to everyone (§10).

- **A family's Staff dialog** (Families page) chooses the family's home teams with checkboxes, like
  a classroom's tab. There is no picker for people. Anyone added to the family directly before is
  listed under **Added directly**, so they can be removed. The lead is still chosen there.
- **A tutor's teams** open from **Teams** in the tutor's row menu on the Tutors list. The same
  checkboxes choose the tutor's home teams.
- Adding a team in either place offers **Also look after the classrooms they're in now**, ticked by
  default, as giving a team a family or tutor on the team's page does (§8). It needs
  `classrooms.view` and is quietly skipped without it. New bookings join the teams either way.
  Unlike the team's page, it doesn't show how many classrooms first.
- Choosing needs `staff.assign`, and a save made from an old view is refused, as with classrooms.
  People with only `users.view` see the teams read-only. Every changed team gets a new version and a
  `staff_team.updated` entry, and the family or tutor gains no access.
- **A team for new tutors**, beside the team for new families (§11) on the Teams page. A tutor joins
  it when they finish signing up as a tutor. The rules are those of §11: once, never a tutor who
  signed up before the choice, never one who has had a home team, cleared when the team is
  archived, recorded as `staff_team.new_tutors`, and a failure never stops the sign-up. No lead is
  given: tutors have none (§7).

## Alternatives considered

| Option                                       | Why rejected                                                                                                                         |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Copy team members into `staff_assignments`   | Every join, leave and classroom change would have to rewrite many rows, and a hand-made change would be lost on the next sync.       |
| One team per classroom                       | Academies want a subject team and a support desk on the same class.                                                                  |
| A team lead instead of the classroom's lead  | The lead belongs to the classroom (ADR-029): one person for that class, who may not lead the whole team.                             |
| Give team members access to their classrooms | Changes who can see what in every read path. It can come later in its own ADR.                                                       |
| Make tutors, parents or students members     | Teams say who runs the academy's side of a classroom. Tutors and families are what a team looks after (§7), never members.           |
| One shared team for a family and its tutors  | A family has several tutors and a tutor many families, so no one team fits both. Classrooms join both home teams (§8).               |
| Work out a classroom's home teams when asked | Neater, but a classroom's teams would change under it whenever a family moved, with nothing in its history saying why.               |
| Send money questions to the family's team    | The people who know a family usually can't issue a refund or fix a payout. A specialist team answers; the home team follows.         |
| A team member as owner of a routed request   | Picking someone because they were added first is arbitrary. The team is told and one of them takes it.                               |
| New families follow their lead's team        | Guesses when the lead is on several teams, and moves the family whenever its lead changes. A chosen team is one clear rule.          |
| Round-robin leads from the team              | Ignores how many families each person already has, so someone back from leave or newly added gets none. Fewest families evens out.   |
| Keep adding people to a family by hand       | Two ways to say who looks after a family, and the hand-made one never follows a team's changes. Teams replace it, as for classrooms. |
| A tutor's teams on the tutor's profile page  | The Tutors list is where staff look after tutors, and a row action needs no new page. The profile can link to it later.              |

## Consequences

### Positive

- One change to a team updates every classroom it looks after.
- Staff can see which group is responsible for a classroom, beyond its lead.
- No new routing: everything that already reads `dedicated_staff()` gains teams.
- A family's tutors and the staff who know the family meet in the classroom, because the booking adds
  it to both home teams.
- Payment and tutor-pay questions reach the people who can act on them, with the home team following.
- A tutor's question no longer goes to everyone.
- A new family is on a team from the start, so its first classroom has a team too (§11).
- Choosing a team alone gives every new family a named person, spread across the team (§12).
- A family's and a tutor's teams are chosen where staff look at them, and a new tutor's first
  question reaches their team rather than everyone (§13).

### Negative / trade-offs

- A large team on many classrooms means many people hear about each classroom question. The lead
  still owns it, and an academy can keep teams small.
- Requests in a mapped category have no owner until someone in the team takes them, so a team that
  ignores its queue leaves them waiting. The overdue reminder (ADR-028) still fires.

### Risks

- Someone added to a team isn't sent a notice, unlike a direct assignment. They see the classrooms in
  Mine and on Home.
- Bringing a family's classrooms along adds every classroom they are in now, including ones a
  child shares with other families. The team's page shows how many before saving; the family and
  tutor dialogs don't (§13), so the box can be unticked.

## References

- [ADR-029](029-dedicated-staff-for-families-and-classrooms.md)
- Migrations `20261229140000_staff_teams.sql`, `20261229150000_staff_team_homes.sql`,
  `20261229160000_support_routed_followers.sql`, `20261229170000_new_family_team.sql`,
  `20261229180000_new_family_lead_from_team.sql` and `20261229190000_new_tutor_team.sql`; API module
  `apps/api/src/modules/staff-teams`

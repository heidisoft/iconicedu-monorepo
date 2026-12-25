# ADR-036 — Staff teams that look after classrooms

**Date:** 2026-12-25
**Status:** Accepted (built 2026-12-25)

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

### 3. A team's members are the classroom's team, worked out when asked

Team members are never copied onto classrooms. `dedicated_staff()`, the one place that says who looks
after a target, adds the members of every team on a classroom with the role `team`, after the
classroom's lead and its directly assigned team, and leaves out anyone already listed. So:

- someone who joins a team looks after every classroom it has, at once, and someone who leaves stops;
- notices, the Mine lists, staff Home, cover while the lead is away and a parent's contacts all follow
  without their own changes; and
- the classroom's **Dedicated staff** tab lists its teams, with a link to edit them.

Families keep only direct assignments. Teams for families can follow in their own change if an
academy asks.

### 4. Still responsibility, never access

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
  while it is off.

### 6. Storage

Three tables, read and written only by the API (row-level security on, no client policies):
`staff_teams`, `staff_team_members` and `staff_team_classrooms`. Each row is checked against its
organization with composite foreign keys, as `staff_assignments` is.

## Alternatives considered

| Option                                       | Why rejected                                                                                                                   |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Copy team members into `staff_assignments`   | Every join, leave and classroom change would have to rewrite many rows, and a hand-made change would be lost on the next sync. |
| One team per classroom                       | Academies want a subject team and a support desk on the same class.                                                            |
| A team lead instead of the classroom's lead  | The lead belongs to the classroom (ADR-029): one person for that class, who may not lead the whole team.                       |
| Give team members access to their classrooms | Changes who can see what in every read path. It can come later in its own ADR.                                                 |
| Open teams to tutors, parents or students    | Teams say who runs the academy's side of a classroom. Tutors are already in their classes.                                     |

## Consequences

### Positive

- One change to a team updates every classroom it looks after.
- Staff can see which group is responsible for a classroom, beyond its lead.
- No new routing: everything that already reads `dedicated_staff()` gains teams.

### Negative / trade-offs

- A large team on many classrooms means many people hear about each classroom question. The lead
  still owns it, and an academy can keep teams small.
- Families don't have teams yet.

### Risks

- Someone added to a team isn't sent a notice, unlike a direct assignment. They see the classrooms in
  Mine and on Home.

## References

- [ADR-029](029-dedicated-staff-for-families-and-classrooms.md)
- Migration `20261229140000_staff_teams.sql`; API module `apps/api/src/modules/staff-teams`

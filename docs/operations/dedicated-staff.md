# Dedicated Staff

**Last Updated:** 2026-12-21

Who looks after each family and classroom ([ADR-029](../decisions/029-dedicated-staff-for-families-and-classrooms.md)).
Migration: `20261227000000_staff_assignments.sql`. API: `apps/api/src/modules/staff-assignments`.

Phases 1 and 2 of the [plan](../../plan/feature-dedicated-staff-1.md) are built: staff can be assigned,
are told about it, and can see what is theirs. **Questions, disputes and alerts do not follow assignments yet** (Phase 3), and families
do not see who is assigned (Phase 5).

## Assigning Someone

Each family and classroom can have one **lead** and a **team** of up to 20:

- **Family:** Admin → Families, then **Staff** on the family.
- **Classroom:** Admin → Classrooms, open the classroom, then the **Dedicated staff** tab. It saves
  on its own, separately from the classroom's **Save changes**.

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

## Seeing What Is Yours

| Where                        | What it shows                                                                             |
| ---------------------------- | ----------------------------------------------------------------------------------------- |
| Families and Classrooms      | A **Lead** column, and the **Mine** and **Needs a lead** views in the side menu           |
| Staff Home (web)             | My families and classrooms, and my open support requests. Hidden with nothing assigned    |
| A staff member's page, Users | A **Looks after** tab, with how many families and classrooms they lead                    |
| Mobile Home, for staff       | **My families and classrooms**: a classroom opens its chat, a family its support requests |

- **Needs a lead** includes a family or classroom whose lead can't act now, such as someone suspended.
- Archived classrooms are left out of both views, Home and the mobile list.
- Everything follows the reader's role: families need `users.view`, classrooms `classrooms.view`. A
  classroom's chat opens only for its members and people with `messages.view`, and a family's requests
  need `support.answer`, `users.view` and the support queue. Without them the row is shown but doesn't
  open.

The API routes are `GET /staff-assignments/summary`, `/mine` and `/person`, and `familyId` on
`GET /support/requests`.

## Who Can Assign

| Action                 | Permission                                                            |
| ---------------------- | --------------------------------------------------------------------- |
| See who is assigned    | `users.view` for a family, `classrooms.view` for a classroom          |
| Change who is assigned | `staff.assign` (**Assign dedicated staff**), as well as the one above |

The classroom editor itself opens only with `classrooms.update`.

Owner and Admin hold `staff.assign` by default. It can be added to Staff or a custom role in
Settings → Roles. The migration adds it to an organization's own Admin set if that set includes
`users.update`.

## How It Is Saved

- `save_staff_assignments()` replaces the staff of one target in one transaction and writes
  `staff_assignments.updated` to the organization audit log.
- The save carries the assignments the person was looking at. If someone else changed them first it is
  refused (409), and the screen offers a reload.
- Changing someone's part ends their row (`ended_at`, `ended_by`) and adds another, so the table
  is also the history. Unique indexes allow one active lead for each target.
- Clients have no access to the table. The API reads it, and only the function writes it.
- `dedicated_staff()` returns who can act now: the classroom's staff, then each family's, the lead
  first. Nothing calls it until Phase 3.

Each person given a new part gets one notice (`staff.assignment.added`), except the person who made the
change. Removing someone sends nothing.

## Flag

`enable-dedicated-staff`, off by default. While it is off the screens are hidden and the API refuses
`/staff-assignments`. The table and permission exist either way.

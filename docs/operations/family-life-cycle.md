# Family Life Cycle

How staff rename, archive and restore families from Users → Families
([ADR-040](../decisions/040-admin-polish-no-extra-fees-and-org-add-ons.md) §1).

Migration: `20261231010000_family_archive.sql`. API: `apps/api/src/modules/admin-users/admin-families.service.ts`.

## Views

- **Manage families**, **My families** and **Needs a lead** list active families.
- **Archived** lists archived families, newest first, with the day each was archived.

## Actions

Each row offers what the reader may do, from their role or from a team that looks after the
family ([ADR-037](../decisions/037-teams-grant-permissions-on-what-they-look-after.md)):

| Action               | Needs          | What happens                                                                                    |
| -------------------- | -------------- | ----------------------------------------------------------------------------------------------- |
| Rename (Edit button) | `users.update` | Changes the family's name everywhere admin shows it. Spaces are trimmed; up to 80 characters.   |
| Change lead and team | `staff.assign` | Opens the dedicated staff editor ([Dedicated Staff](dedicated-staff.md)). Active families only. |
| Archive              | `users.remove` | Asks first, then moves the family to Archived.                                                  |
| Restore              | `users.remove` | Moves an archived family back to the active lists at once.                                      |

## What archiving does and does not do

Archiving sets `families.archived_at` and `archived_by`. It keeps the family's links, its
people's accounts, their sign-in and its billing history exactly as they were, so restoring
needs nothing else.

The API refuses to archive a family that still has:

- a class enrollment that is active or paused (`tutoring_enrollments.billing_family_id`); or
- an issued bill that isn't paid (`billing_documents` with status `issued`, credit notes aside).

The refusal says which one, so staff can withdraw the classes or settle the bill first.

## Audit

Every change is recorded in the audit log as `family.renamed`, `family.archived` or
`family.restored`, with the family as its target. The family's guardians and children are the
subjects, so they see it in their own activity ([Audit Log](audit-log.md)).

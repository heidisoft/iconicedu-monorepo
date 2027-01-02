# Family Life Cycle

How staff open, rename, archive and restore families from Users → Families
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

## The family page

A family's name in the list opens its page, `/[org]/admin/users/families/[familyId]`. The
back link returns to the list it was opened from (`?from=`). The API answers it at
`GET /admin/users/:orgId/families/:familyId`, read with the person's session, so a family the
reader's teams don't look after is not found. Archived families open too.

The page has three tabs:

- **Family:** the guardians, the children and how each is linked to a guardian, the children's
  classes with how each is billed, the invites
  sent to join the family, and, for readers with `billing.view` on the family, a billing
  summary: active and paused classes, unpaid bills and the next due date. **Open billing**
  goes to Billing → Families with that family open (`?family=`).
- **Lead and team:** the dedicated staff editor, as in the row menu. Active families only.
- **History:** the family's audit history. A team member who looks after the family can read
  it, as with a classroom's history.

Rename, Archive and Restore sit beside the heading and follow the same rules as the row
actions below.

## Editing the people (ADR-042 §8)

With `users.update` on an active family, its page also changes who is in it. API:
`apps/api/src/modules/admin-users/admin-family-people.service.ts`, under
`/admin/users/:orgId/families/:familyId`.

| Action       | Endpoint                   | Rules                                                                                                      |
| ------------ | -------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Edit details | `PATCH people/:accountId`  | Names, email, phone and a child's grade. Only what changed is sent. Someone who signs in keeps an email.   |
| Add          | `POST people`              | Someone already in the academy. Needs `users.update` on them too. Linked to everyone of the other role.    |
| Remove       | `DELETE people/:accountId` | Keeps their account. Refused for the last guardian or child, or a child whose classes the family pays for. |
| Relationship | `PUT links`                | Per guardian and child. **Not linked** ends one link while both stay in the family.                        |

Someone new to the academy is invited from Users first. Classroom membership follows the links, as
for any change to a family's guardians.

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

Changes to its people are `family.person_updated`, `family.person_added`, `family.person_removed`
and `family.relation_changed`, about the people involved (migration
`20261231090000_family_people_audit.sql`). The family's **History** also lists changes to those
people's profiles made elsewhere. It says that an email or phone changed but never shows it, because
a team that looks after the family may read the history.

# ADR-012 — Granular classroom permissions and editable built-in roles

**Date:** 2026-12-12
**Status:** Proposed

---

## Context

ADR-010 gave each admin area one permission (`classrooms.manage`, `users.manage` and so
on), with fixed Owner, Admin and Staff sets. Organizations want finer control. For example,
some staff may view classrooms but only certain roles may change schedules. They also want
to change what the built-in Admin and Staff roles can do without making a custom role for
everyone.

Two gaps also showed up:

- Schedule changes (`SchedulesService.requireOrgActor`) checked only for an owner, admin or
  staff role. A staff member whose custom role left out Classrooms could still reschedule,
  cancel or replace schedules.
- Creating and editing classrooms writes tables directly from `apps/web`
  (`lib/admin/learning-space-create.ts`, `learning-space-update.ts`). This is legacy access,
  listed in the frontend table-access baseline. RLS there does not know about custom roles.

## Decision

- **Permissions are per action, grouped by admin area.** The catalogue in
  `packages/shared-types/src/payloads/org-access.ts` adds `ORG_PERMISSION_AREAS`. Classrooms
  is the first area to split:

  | Permission              | Allows                                                    |
  | ----------------------- | --------------------------------------------------------- |
  | `classrooms.view`       | Classrooms list and detail                                |
  | `classrooms.create`     | New classrooms, tutor booking codes, provisioning retries |
  | `classrooms.update`     | Details, participants, settings                           |
  | `classrooms.archive`    | Archive, restore, delete                                  |
  | `classrooms.schedule`   | Recurring schedules, reschedule/cancel/split, closures    |
  | `classrooms.attendance` | Attendance and session quality                            |

  Every action needs `view`, and `normalizeCustomRolePermissions` adds it. In the matrix,
  `setPermission` ticks `view` with any action and clears the area when `view` is unticked.
  Other areas keep one key until they are split the same way.

- **`classrooms.manage` is retired.** Migration `20261212090000` rewrites custom roles that
  held it to all six keys. `LEGACY_PERMISSION_ALIASES` expands it at read time, so nothing
  written during the deploy window loses access. Built-in Staff holds all six, so nobody's
  access changes on release.

- **Admin and Staff are editable per organization; Owner is not.**
  `org_builtin_role_permissions (org_id, role_key, permissions)` stores an organization's own
  set, which replaces the default. `builtinRolePermissions` applies it.
  - Only owners may change or reset them: `PUT` and `DELETE /org-roles/:orgId/builtin-roles/:roleKey`.
  - `roles.manage` and `billing.manage` are not switchable. Admin always keeps Roles &
    permissions, and billing stays a per-person owner grant (ADR-010), so no change can
    lock owners out.
  - A custom role still replaces the Staff set for the staff member who holds it.

- **Schedule changes need `classrooms.schedule`.** `requireOrgActor` now calls
  `requireOrgPermission`. Tutors are not given schedule control of their own classrooms.
  That would need per-classroom checks and was left out of scope.

- **Classroom create and edit go through the API.** `POST /admin/learning-spaces` needs
  `classrooms.create`, and creating includes the first schedule. `PUT
/admin/learning-spaces/:id` needs `classrooms.update`, and also `classrooms.schedule`
  when the request carries `schedules`. The web sends `schedules: null` when only details
  changed, so roles that cannot change schedules can still edit a classroom. The API
  writes with the service role, so it checks that every participant belongs to the
  organization. The classroom edit form's read (`schedules/learning-space/context`) needs
  `classrooms.view`.

- **The classroom pages hide what the caller cannot do.** `getClassroomActions` reads the
  caller's permissions once per request. The list hides Add new, Edit and the
  archive/delete menu, the New and Edit pages send people without `create` or `update`
  back to the list, and the editor shows the schedule read-only without `schedule`. This
  is only for display: the API still refuses each action.

- **No feature flag** (`flag-exempt: extends the unflagged ADR-010 roles model`; built-in
  sets are unchanged until an owner edits them).

## Alternatives considered

| Option                                             | Why rejected                                                                                                |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Keep `classrooms.manage` and add actions beside it | Two ways to grant the same thing; the matrix would need rules for which one wins.                           |
| Per-record (ownership) scoping for tutors          | Needs checks per classroom across RLS and the API; organizations asked for role-level control first.        |
| Built-in roles fixed, custom roles only            | The product owner wants organizations to adjust Staff and Admin directly.                                   |
| Let Admin lose Roles & permissions                 | An owner could remove every non-owner's access to the roles page by mistake; owners already hold it anyway. |

## Consequences

### Positive

- Owners can give, for example, a "Scheduler" view and schedule only, or remove archiving
  from Staff.
- Closes the schedule-change gap for staff with narrow custom roles.

### Negative / trade-offs

- Access resolution reads one more table per request.
- The edit form still works out locally which parts changed (schedule diffing and change
  detection in `lib/admin/learning-space-update.ts`) and reads the classroom row to do it.
  Only the writes moved to the API, so the diffing is logic that could also move later.

### Risks

- An organization can set Staff to nothing; staff then see no admin areas until an owner
  restores it. The matrix shows "Customized" and offers "Reset to default".

## References

- ADR-010 — roles, custom staff roles and primary owner.
- Migration `20261212090000_granular_classroom_permissions.sql`.

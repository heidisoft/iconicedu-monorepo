# ADR-012 — Granular admin permissions and editable built-in roles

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
- The same is true of users (invite, edit, delete) and channels (create, edit, archive,
  delete): web server routes write them after checking only for an owner, admin or staff
  role (`requireAdminOrgContext`, `requireAdminAuthContext`). Saving classroom meeting
  settings in the API made the same role-only check.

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

  ADR-044 adds `classrooms.approve_attendance`, which only owners give.

  Every action needs `view`, and `normalizeCustomRolePermissions` adds it. In the matrix,
  `setPermission` ticks `view` with any action and clears the area when `view` is unticked.

  The other areas are split the same way (migration `20261212100000`):

  | Area        | Permissions                                                                                                                        |
  | ----------- | ---------------------------------------------------------------------------------------------------------------------------------- |
  | Users       | `users.view`, `users.invite`, `users.update`, `users.remove`                                                                       |
  | Channels    | `channels.view`, `channels.create`, `channels.update`, `channels.archive`                                                          |
  | Assessments | `assessments.view`, `assessments.author` (tests, items, curriculum), `assessments.assign` (deliveries, links), `assessments.grade` |
  | Settings    | `settings.general`, `settings.subjects`, `settings.messaging`, `settings.activity`, `settings.tools`                               |

  Settings has no `view`: each page stands alone, and Settings opens on the first page the
  caller may use. Job activity, Roles & permissions and Billing keep one key each.
  ADR-013 adds `settings.signup`, `messages.moderate` and `audit.view`.

- **The single-key permissions are retired.** Migration `20261212090000` rewrites custom
  roles that held `classrooms.manage` to all six classroom keys; `20261212100000` does the
  same for `users.manage`, `channels.manage`, `assessments.manage` and `settings.manage`,
  in custom roles and in stored Admin and Staff sets. `LEGACY_PERMISSION_ALIASES` expands
  each old key at read time, so nothing written during the deploy window loses access.
  Built-in sets hold every key their old ones stood for, so nobody's access changes on
  release.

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

- **Assessments check the action, not the area.** Each `requireAssessment*Manager` helper
  takes the permission: reads need `view`, test/item/curriculum writes `author`, delivery
  writes `assign`, and grading `grade`. Learners and guardians keep their own session
  access.

- **Web routes that still write check the permission through the API.** Until user and
  channel writes move into `apps/api`, `requireAdminOrgContext(orgId, { permission })` and
  `requireAdminAuthContext(permission)` ask `GET /org-access/:orgId/me` and refuse with 403,
  or 503 when the API cannot answer (they never guess). Each route asks for its action:
  invite and sign-in links `users.invite`, edits `users.update`, deletes `users.remove`,
  channel create/edit/archive/delete their channel keys, session completions
  `classrooms.attendance`, the subjects and activity-control routes their settings keys.
  Classroom meeting settings in the API now need `classrooms.view` to read and
  `classrooms.update` to save.

- **The member app follows the same keys.** Session-completion admin actions in the API
  need `classrooms.attendance`, not just an admin role. The class-schedule page shows
  edit and cancel, and its actions allow them, from `classrooms.schedule` rather than
  `primary_role` (which had left Admins out). The classroom list shows every classroom to
  roles with `classrooms.view`, and the activity-feed audit needs `activity.view`. The mobile
  app loads the same permissions (`useOrgPermissions`) to show these controls; see
  [ADR-016](016-review-support-and-hosting-follow-roles.md).

- **Admin pages hide what the caller cannot do.** `getAdminActions` reads the caller's
  permissions once per request and pages pass each area's part to client components. Lists
  hide create, edit and archive/delete; New and Edit pages send people without the action
  back to the list. Where viewing is still useful (a person's profile, a test, an item, the
  curriculum, a delivery, a result) the editor is shown read-only inside
  `PermissionFieldset`, a disabled fieldset with a note. This is only for display: the
  server still refuses each action.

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

- Owners can give, for example, a "Scheduler" view and schedule only, an assessment
  reviewer view and grade only, or remove deleting people from Staff.
- Closes the schedule-change and meeting-settings gaps for staff with narrow custom roles,
  and makes the legacy user and channel routes respect custom roles.

### Negative / trade-offs

- Access resolution reads one more table per request.
- The edit form still works out locally which parts changed (schedule diffing and change
  detection in `lib/admin/learning-space-update.ts`) and reads the classroom row to do it.
  Only the writes moved to the API, so the diffing is logic that could also move later.
- User and channel writes still run in web server routes. Their permission check asks the
  API on each write (one extra request), and moving the writes into `apps/api` remains to
  do.

### Risks

- An organization can set Staff to nothing; staff then see no admin areas until an owner
  restores it. The matrix shows "Customized" and offers "Reset to default".

## References

- ADR-010 — roles, custom staff roles and primary owner.
- Migration `20261212090000_granular_classroom_permissions.sql`.
- Migration `20261212100000_granular_area_permissions.sql`.

# ADR-015 — Messaging access follows roles, checked in the database too

**Date:** 2026-12-12
**Status:** Proposed
**Changed by:** [ADR-028](028-conversation-types-and-one-access-rule.md). Reading direct messages needs `messages.audit` instead of `messages.view`, and `messages.moderate` no longer reaches into direct messages.

Builds on [ADR-012](012-granular-permissions-and-editable-builtin-roles.md) and
[ADR-013](013-member-rules-and-org-audit-log.md).

---

## Context

Who could read, post in and moderate conversations was decided by role or profile type in
SQL, not by the roles matrix:

| Action                                                  | Who could                                                                                  |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Read any channel or direct message without joining it   | Anyone with the Staff role or a staff profile                                              |
| Post in a classroom channel without joining it          | Owner, Admin, Staff, or a staff profile                                                    |
| Change or delete someone else's message in the database | Anyone who manages the channel: every owner, admin, staff member and tutor, in any channel |
| Remove someone else's reaction                          | Owner or Admin                                                                             |

An organization could not stop a staff member reading every conversation, or give that to
someone else. A tutor could change or delete any message in the organization with their own
token. The web's delete action checked staff by role and skipped `messages.moderate` and the
audit log.

Reads and live updates of messages are filtered by row-level security, not by apps/api. Role
permissions are resolved in TypeScript (`resolveOrgPermissions`), so the database could not
use them.

## Decision

1. **Two new permissions in the Messages area.** Each stands alone; the area has no view
   permission.
   - `messages.view`, **View all conversations**: read any channel or direct message without
     joining it, read only.
   - `messages.post`, **Post without joining**: post in classroom channels without being a
     member.
   - `messages.moderate` now also covers changing other people's messages and removing their
     reactions.

2. **Defaults keep what each role could already do.**

   | Role  | View all conversations | Post without joining | Moderate messages |
   | ----- | ---------------------- | -------------------- | ----------------- |
   | Owner | Yes                    | Yes                  | Yes               |
   | Admin | No                     | Yes                  | Yes               |
   | Staff | Yes                    | Yes                  | Yes               |

   Owners hold every permission, so they can now read every conversation. Admin keeps its
   old access to conversations; an organization can tick View all conversations for its Admin
   role. Tutors, parents and students hold none: what they see comes from their channels and
   the member rules.

3. **The database resolves these three permissions itself.** `public.has_org_permission`
   reads the same stored data as `resolveOrgPermissions`: the caller's roles, their custom
   role (which replaces the Staff set) and the organization's own Admin and Staff sets. Only
   the built-in defaults are copied, into `builtin_role_default_permissions`.
   - `can_staff_observe_channel` (every read-only observer policy) needs `messages.view`.
   - `can_operationally_post_to_classroom_channel` needs `messages.post`.
   - The message update and delete policies, and the reaction delete policy, need
     `messages.moderate` for anything that isn't the caller's own.
   - `DATABASE_CHECKED_PERMISSION_KEYS` in shared-types lists the permissions the database
     checks.

4. **Copies are tested.**
   - A unit test, which runs in CI, compares the defaults in the newest migration that sets
     them with `BUILTIN_ROLE_PERMISSIONS`.
   - A database test (`has-org-permission.db.spec.ts`, opt-in like the other database
     tests) compares `has_org_permission` with `resolveOrgPermissions` for each role
     combination, with default and changed role sets.

5. **The web's delete goes through apps/api.** `deleteMessageAction` calls
   `DELETE /messages/:id`, which checks sender or `messages.moderate` and records moderated
   deletions in the organization audit log.

## Alternatives considered

| Option                                                                | Why rejected                                                                                                                                                                                                                |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A table of each account's resolved permissions, refreshed by apps/api | About twenty code paths write roles, including database sign-up triggers; one missed refresh leaves someone reading conversations after losing the role. The resolver reads the role tables directly, so it can't go stale. |
| Rewrite all of `resolveOrgPermissions` in SQL                         | Billing grants and legacy aliases don't matter to the database; mirroring them would double what can drift. Only three keys are resolved in SQL.                                                                            |
| Move message reads into apps/api with the service role                | Live updates come through Realtime under row-level security; reads would still need the database check.                                                                                                                     |
| Put the database change behind the `enable-member-policies` flag      | Flags are evaluated per organization in PostHog, which the database can't read. The defaults keep current behaviour instead.                                                                                                |

## Consequences

### Positive

- An organization decides who may read every conversation, post without joining, and
  moderate, and the database enforces it.
- Tutors can no longer change or delete other people's messages directly.
- Every moderated deletion from the web is now in the audit log.

### Negative / trade-offs

- Built-in defaults for these three permissions exist twice, in TypeScript and in a
  migration. Changing a default needs a migration that restates the whole marked block; the
  unit test fails until it does.
- Owners can now read conversations they are not in.
- A staff profile without a Staff, Admin or Owner role no longer observes. It matches what
  apps/api already allowed; no such accounts exist in the local data.

### Risks

- `has_org_permission` runs inside row-level security on message reads. It reads small,
  indexed tables, but heavy message lists should be watched after release.
- Before this change, the web's legacy no-API send path updated a parent message's thread
  link with the sender's token. Tutors replying in a thread under someone else's message
  now need the API path, which uses the service role.

## References

- `supabase/migrations/20261212130000_message_permissions_in_database.sql`
- `apps/api/src/lib/auth/database-permission-defaults.spec.ts`
- `apps/api/src/lib/auth/has-org-permission.db.spec.ts`
- [ADR-013](013-member-rules-and-org-audit-log.md)

# ADR-016 — Reviewing private messages, answering support and hosting follow roles

**Date:** 2026-12-12
**Status:** Proposed

Builds on [ADR-015](015-messaging-access-follows-roles.md). Amends rule 3 of
[ADR-006](006-private-message-safeguarding.md): staff review now follows
`messages.review` rather than the Owner, Admin and Staff roles.

---

## Context

After ADR-015, three more actions were still decided by role or profile type rather than
by the roles matrix:

| Action                                                              | Who could                                                   | Where it was decided                                                |
| ------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------- |
| Read messages sent to only some people in a channel they can see    | Owner, Admin, Staff, a staff profile or such a primary role | `can_staff_review_message` (row-level security)                     |
| Answer support questions: reply in anyone's thread, never top-level | The Staff role or a staff profile                           | `isStaffActorInOrg` in apps/api and the web's message actions       |
| Host a live session                                                 | Tutors, plus Owner, Admin, Staff or a staff profile         | `hasOrgStaffRole` in apps/api, and `live_session_can_host` for Zoom |

Separately, apps/api still let Owner, Admin and Staff post in classroom channels without
joining by role, while the database already checked `messages.post` (ADR-015).

## Decision

1. **Three new permissions.**
   - `messages.review`, **Review private messages** (Messages area): read messages sent to
     only some people, in channels the person can already see. Read only. Support channels
     keep their own audience rules.
   - `support.answer`, **Answer support questions** (Messages area): replies go in the
     asker's thread, and the person may reply in anyone's.
   - `sessions.host`, **Host live sessions** (its own Live sessions area, shown under Classrooms): join any live
     session they can see as a host. Tutors still host their own classes, and whoever
     started a session still hosts it, without the permission.

2. **Defaults keep what each role could already do.**

   | Role  | Review private messages | Answer support questions | Host live sessions |
   | ----- | ----------------------- | ------------------------ | ------------------ |
   | Owner | Yes                     | Yes                      | Yes                |
   | Admin | Yes                     | No                       | Yes                |
   | Staff | Yes                     | Yes                      | Yes                |

   Owners hold every permission, so they now answer support questions: their support
   posts go in threads, as Staff's do. Organizations' own Admin and Staff sets, and custom
   roles, got the permissions their role already had (none of these sets exist in
   production yet).

3. **The database checks `messages.review` and `sessions.host`.**
   - `can_staff_review_message` needs `messages.review`.
   - `live_session_can_host` needs `sessions.host` in place of the role list.
   - `live_session_can_host` is asked about a user other than the signed-in one (apps/api
     passes the meeting link's user), so the resolver now takes a user:
     `has_org_permission_for_user(org, user, permission)`, callable only by the service
     role. `has_org_permission` calls it with `auth.uid()`.
   - Both keys join `DATABASE_CHECKED_PERMISSION_KEYS`, so the existing unit and database
     tests compare them with `resolveOrgPermissions`.

4. **apps/api and the web check the permissions.**
   - Support: `canAnswerSupport` in apps/api and `hasOrgPermission(org, 'support.answer')`
     in the web's message actions, asked only in support channels. If the web can't reach
     apps/api, the sender is treated as a member.
   - Hosting: `LiveSessionsService.canHostLiveSessions`.
   - Posting in classroom channels without joining: apps/api now checks `messages.post`, as
     the database does.

5. **Mobile shows controls by permission.** The app loads `GET /org-access/:orgId/me`
   (`useOrgPermissions`) and uses it for the completed-sessions admin list
   (`classrooms.attendance`), archiving conversations (`channels.archive`), and pinning and
   deleting other people's messages (`messages.moderate`; tutors may still pin).

6. **The web's unused live-session join path is removed.** `resolveLiveSessionJoinAccess`
   had no callers: members join through apps/api.

7. **The roles screen groups permissions in sections, separately from areas.**
   `ORG_PERMISSION_SECTIONS` decides only where a permission is shown: Roles & permissions
   under Users & families, Host live sessions under Classrooms, and Job activity with Audit
   log under Activity & audit. Areas still decide what a permission needs and what Staff
   and the legacy keys include. Putting `roles.manage` in the Users area itself would
   have given it to Staff, whose defaults include that whole area.

## Alternatives considered

| Option                                          | Why rejected                                                                                                                        |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Make `has_org_permission` take an optional user | An authenticated caller could then ask about anyone's permissions. A separate function granted only to the service role can't leak. |
| Give Admin `support.answer` by default          | Admins never answered support questions; their support posts would suddenly be forced into threads.                                 |
| Put `sessions.host` in the Classrooms area      | That area's permissions need `classrooms.view`; hosting doesn't, and live sessions also run in direct messages.                     |

## Consequences

### Positive

- An organization decides who may review private messages, answer support questions and
  host live sessions; apps/api and the database enforce it.
- apps/api and the database agree on who may post in classroom channels without joining.
- Mobile no longer shows controls the API will refuse, or hides ones it would allow.

### Negative / trade-offs

- A staff profile without a Staff, Admin or Owner role no longer reviews, answers support
  or hosts, as ADR-015 already did for reading every conversation.
- Owners' top-level posts in support channels are refused; they reply in threads.
- Who receives support questions is still Owner, Admin and Staff profiles
  (`listSupportPrivilegedProfileIds`), whatever their permissions.
- Joining any live session without being in the channel still follows the role
  (`verifyChannelMembership`); only hosting follows the permission.

## References

- `supabase/migrations/20261212140000_review_and_host_permissions_in_database.sql`
- `packages/shared-types/src/payloads/org-access.ts`
- `apps/api/src/modules/messages/messages.service.ts`
- `apps/api/src/modules/live-sessions/live-sessions.service.ts`
- `apps/mobile/src/hooks/use-org-permissions.ts`

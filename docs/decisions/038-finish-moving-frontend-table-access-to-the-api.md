# ADR-038 — Finish moving frontend table access to apps/api, in phases

**Date:** 2026-12-25
**Status:** Proposed (phase 0 built 2026-12-25)

Carries out [ADR-004](004-api-first-frontend-boundary.md), which made `apps/api` the only owner of
table reads and writes and left the frontends' existing direct table access as "migration debt".
It changes none of ADR-004's rules; it decides the order the debt is paid off in, and when it is
done.

---

## Context

`pnpm guard:frontend-table-access` stops new direct table access in `apps/web` and `apps/mobile`,
and lists the existing access per file in `scripts/frontend-table-access-baseline.json`. The list
only shrinks, but nothing has been planned to empty it, so it has shrunk only when a feature
happened to touch a file.

An inventory of the list on 2026-12-25 found 54 files and 148 file-and-table pairs (49 web files,
5 mobile). Despite its name the list holds writes as well as reads: 25 of the files write. It
also found:

- **Dead code.** Six web files were imported only by their own tests. Three of them were stale
  copies of activity-feed code that runs in `apps/api`.
- **Copies of existing endpoints.** Several web routes and mobile queries do what an `apps/api`
  endpoint already does (`POST /presence`, `GET /presence`, `POST /activity-feed/read`,
  `GET /spaces/:id/channels`, `GET /spaces/:id/participants`, `POST /onboarding/class-request`,
  `GET /onboarding/status`).
- **Service-role use in web.** Eleven files on the list read or write with the service role,
  which ADR-004 keeps in `apps/api`. They bypass row-level security, so they are the riskiest.
- **Many small helpers behind one screen.** About a dozen web query helpers (accounts, profiles,
  roles, orgs, and each kind of profile's details) exist mainly to build the signed-in user for
  the sidebar. `accounts.query.ts` has 30 importers and `profiles.query.ts` 25.
- **Messages are the largest surface.** `lib/messages/queries/messages.query.ts` alone reads 25
  tables, one per kind of message.

## Decision

### 1. Pay the debt in phases, riskiest and cheapest first

Each phase removes its files from the baseline. A phase is done when none of its files remain.

| Phase | What                                                              | Files (approx.) |
| ----- | ----------------------------------------------------------------- | --------------- |
| 0     | Delete dead code                                                  | 6 (built)       |
| 1     | Switch to endpoints `apps/api` already has                        | 7               |
| 2     | Remove service-role table access from web                         | 12              |
| 3     | Move the remaining writes                                         | 8               |
| 4     | One endpoint for the signed-in user; then the shared read helpers | 10              |
| 5     | Messages, channels and classrooms                                 | 11              |

**Phase 0, delete dead code (built).** These were removed with their tests:

- `lib/activity-feed/projector/recipient-resolution.ts`
- `lib/activity-feed/suppression/active-conversation-suppression.ts`
- `lib/activity-feed/suppression/activity-verb-suppression.ts`
- `lib/messages/queries/support-thread-operations.query.ts`
- `lib/sidebar/direct-message-unread-persistence.ts`
- `lib/org/has-orgs.ts`

The two activity-feed folders are now API-only paths in the guard, so the code can't return to
web. The baseline went from 54 files and 148 pairs to 48 and 135.

**Phase 1, switch to existing endpoints.** Check each endpoint returns what the caller uses
before switching, and add what it lacks to the endpoint rather than keeping the direct access.

- Web `app/api/presence` → `POST /presence`.
- Web `app/api/activity-feed/read` → `POST /activity-feed/read`. The inbox in `ui-web` posts to
  this route by default.
- Mobile `hooks/use-online-profile-ids.ts` → `GET /presence`.
- Mobile `lib/api/spaces/queries.ts` → `GET /spaces/:id/channels` and `/participants`.
- Web `lib/dashboard/class-request.ts` → `POST /onboarding/class-request`.
- Web `lib/activity-feed/queries/activity-feed.query.ts` → `GET /activity-feed`.
- Web `lib/onboarding/queries/status.query.ts` → `GET /onboarding/status`, plus an endpoint for
  the step it saves.

**Phase 2, remove service-role table access from web.** One area at a time:

- Family invites:
  - `lib/family/queries/invite.query.ts`, `families.query.ts`;
  - `lib/profile/queries/family-link-invites.query.ts`;
  - `app/actions/family-invite.ts`;
  - the invite read in `lib/sidebar/loadSidebarContext.ts`.
- The subject catalog: `app/api/admin/settings/subjects`,
  `lib/subjects/queries/org-subject-catalog.query.ts`.
- Saved messages and activity marks in `app/actions/messages.ts`.
- The admin activity screens: `app/api/admin/activity/events/failed`, `…/suppression`.
- The live-session provider webhook: `lib/live-sessions/service.ts`, `attendance-evaluator.ts`.
  It moves into the `live-sessions` module, which needs the provider's webhook URL changed in
  each environment.

**Phase 3, move the remaining writes.**

- The tutor and staff profile details the sidebar saves (`sidebar-shell.tsx`: subjects, grades,
  badges, tags, specialties).
- Inviting, deleting and removing people:
  - `admin/users/actions/invite-user.ts`;
  - `app/api/admin/users/delete-user`, `…/invite-row`;
  - `app/actions/remove-family-member.ts`.
- Mobile onboarding's child and tutor details (`lib/api/onboarding/queries.ts`).
- `lib/profile/queries/roles.query.ts` and `educator.query.ts`, reads and writes together, and
  the write half of `profiles.query.ts` and `accounts.query.ts`.

**Phase 4, one endpoint for the signed-in user.**

- A single endpoint returns what the sidebar builds for the signed-in user in a workspace:
  - account, profiles and roles;
  - the active profile with its kind's details;
  - presence, children and pending family invites.
- It replaces the helpers behind `lib/sidebar/user/buildSidebarUser.ts`, so they are not ported
  one by one: `accounts.query.ts`, `profiles.query.ts`, `active-profile.query.ts`,
  `child.query.ts`, `guardian.query.ts`, `staff.query.ts`, `presence.query.ts` and
  `org.query.ts` (the role and tutor helpers go in phase 3, with their writes).
- The remaining importers of `accounts.query.ts` and `profiles.query.ts` then move to existing
  endpoints, followed by the admin classroom pages' profile reads.

**Phase 5, messages, channels and classrooms.**

- Messages:
  - `lib/messages/queries/messages.query.ts` moves onto `GET /messages`, `/messages/thread` and
    `/messages/by-ids`, which mobile already uses. Missing kinds of message are added there.
  - The `app/api/messages/channel-files` and `…/file-download` routes; `ui-web` builds both
    URLs.
- Channels and classrooms:
  - `lib/channels/queries/channels.query.ts`;
  - `lib/admin/live-session-attendance.query.ts`, `lib/admin/learning-space-update.ts`;
  - the `lib/spaces/` queries and `learning-space.builder.ts`'s class schedules.
- Mobile: `channel-info-sheet.tsx` and `lib/api/channel/queries.ts`.

### 2. How each move is made

- **Contract, then API, then frontend**, as ADR-004 says. The endpoint returns the shape the
  screen already uses, so the screen doesn't change.
- **Shape endpoints around what a screen uses, not around tables.** List the fields the caller
  reads, then build the endpoint for that list. A broad builder is not ported just because the
  old code called it.
- **Let row-level security decide where it already does.** The API reads with the caller's
  session when the old frontend read did. It uses the service role only after its own check of
  that record, and the check sits inside the function that reads.
- **Find every caller before removing code.** Search for the file's name and for its route as a
  string. `ui-web` builds some route URLs at run time, and an import search misses those.
- **Close the door behind you.** Regenerate the baseline (`pnpm guard:frontend-table-access:update`)
  in the same change. When a folder has no direct access left, add it to the guard's
  `API_ONLY_PATHS`.
- **Test where the rule lives.** Use API tests for the check, live database tests where row-level
  security decides, and frontend unit tests with the API client mocked.
- **No feature flag.** A move is meant to change no behaviour, so it uses the maintenance
  exemption to the flag rule. A phase that does change behaviour says so and is reviewed as a
  feature.

### 3. Done when the baseline is empty

Once the last entry is gone:

- the baseline file is deleted;
- the guard rejects every direct table call in `apps/web` and `apps/mobile`;
- ADR-004's Compliance section is updated to say so.

### 4. The service-role key in web is a separate decision

Web uses the service role in 17 files, some of them for auth administration and storage rather
than tables. Phase 2 removes it from table access only. Taking `SUPABASE_SERVICE_ROLE_KEY` out of
web's environment needs those other uses moved too. That is decided separately once phase 2 is
done.

## Alternatives considered

| Option                                                     | Why rejected                                                                                                     |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Keep shrinking the list only when a feature touches a file | Untouched files never move, and the riskiest ones (service role) are not the ones features touch most.           |
| Move file by file, in list order                           | Ports helpers that one composite endpoint would replace, and leaves service-role access until its turn comes up. |
| One endpoint per table, mirroring the old queries          | Moves the database shape into the API's contract and keeps the business rules in the frontend.                   |
| Move everything in one change                              | Too large to review or roll back, and touches every screen at once.                                              |

## Consequences

### Positive

- Every phase removes a known set of files, so progress can be measured on the baseline.
- Service-role access leaves web early, which removes the largest bypass of row-level security.
- Web and mobile end up on the same endpoints, so their behaviour can't drift.

### Negative / trade-offs

- More round trips for screens that read several tables. The composite endpoints in phases 4
  and 5 are there to absorb this.
- Phase 2's webhook move needs a configuration change with the live-session provider in each
  environment.
- Phase 5 touches the busiest screen (messages). It goes last so the patterns are settled first.

### Risks

- An endpoint that returns less than the old query leaves a screen silently missing data.
  Before a move, list the fields the caller uses, and test the endpoint for each one.
- A read moved from the user's session to the service role loses row-level security. The rule in
  §2 (session first; otherwise an explicit check of the record before reading) and live tests
  guard this.
- A route removed while still called breaks a screen at run time, not at build time. §2 requires
  searching for route strings, not only imports.

## References

- [ADR-004](004-api-first-frontend-boundary.md): the boundary this completes
- Guard: `scripts/check-frontend-table-access.mjs`, baseline `scripts/frontend-table-access-baseline.json`
- [`AGENTS.md`](../../AGENTS.md), architecture boundaries
- Issue #248: the guard

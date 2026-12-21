---
goal: Give each family and classroom a lead and an optional team of staff, and send their questions to those people first
version: '1.0'
date_created: 2026-12-21
last_updated: 2026-12-21
owner: ICONIC Academy Engineering
status: 'In progress'
tags: [feature, staff, support, families, classrooms, web, mobile, api]
---

# Introduction

![Status: In progress](https://img.shields.io/badge/status-In%20progress-yellow)

The design and its reasons are in [ADR-029](../docs/decisions/029-dedicated-staff-for-families-and-classrooms.md).
This plan tests the design against real situations and lists the work.

**Depends on** the conversation work (ADR-028), which is on `feat/tutoring-enrollment-billing` and not
yet in `main`. Start the branch from there, or from `main` once it is merged.

**Progress**

| Phase                            | State                             |
| -------------------------------- | --------------------------------- |
| 1. Assignments                   | Built 2026-12-21, behind the flag |
| 2. My families and classrooms    | Built 2026-12-21, behind the flag |
| 3. Send work to the right people | Built 2026-12-21                  |
| 4. Cover and handover            | Built 2026-12-21, behind the flag |
| 5. Families see their contact    | Built 2026-12-21, behind the flag |
| 5b. New families                 | Built 2026-12-21                  |
| 6. Suggestions and report        | Built 2026-12-21, behind the flag |

## 1. What works today

| Area                           | Today                                                                  | Gap                                      |
| ------------------------------ | ---------------------------------------------------------------------- | ---------------------------------------- |
| Support requests               | One owner, chosen by hand for each request, plus followers             | The next question starts with no owner   |
| A new support question         | Everyone with `support.answer` is told                                 | Nobody is told first                     |
| A message nobody has opened    | Every owner, admin and staff member is told (`resolveStaffProfileIds`) | The same                                 |
| A disputed lesson              | Every staff profile is told                                            | The same, and permissions aren't checked |
| Families list, classrooms list | No staff shown                                                         | No "mine" view                           |
| A parent messaging staff       | Only staff who are in their child's class                              | No named contact                         |
| A staff member leaving         | Their support requests keep them as owner                              | No handover                              |

## 2. Real situations

| Situation                                             | What should happen                                                                                    |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| A parent with a lead asks a question                  | The request is the lead's at once. The team is told once. Nobody else is.                             |
| The lead is on holiday                                | The first available team member owns it. With no team, everyone is told, as today.                    |
| The lead's account is suspended or deleted            | Skipped at once. The family appears under **Needs a lead**.                                           |
| The lead's role loses `support.answer`                | Skipped for support, but still told about classroom matters they can act on. Admin shows a warning.   |
| A parent raises a concern about their own lead        | They choose the confidential topic. The lead isn't told and can't see it.                             |
| A normal question by a parent becomes confidential    | The lead stops being its owner, as already happens, and the team is no longer told.                   |
| Separated parents, each with their own family record  | Each parent's questions go to their own family's lead. Neither sees the other's contact.              |
| A group class with four families                      | The classroom's lead is told about a dispute. With none, only the staff of the family that raised it. |
| A tutor asks support a question                       | Tutors have no dedicated staff in this plan. Everyone who can answer is told, as today.               |
| A new family signs up                                 | It has no lead and appears under **Needs a lead**.                                                    |
| A staff member leaves with 40 families                | An admin moves all of them, and their open requests, to someone else in one step.                     |
| Two admins choose a different lead at the same moment | The database allows one active lead. The second save is refused with a message to reload.             |
| A classroom is archived                               | Its assignments stay for the record, and it leaves everyone's lists.                                  |

## 3. Design

### Data

`staff_assignments`: `id`, `org_id`, `staff_profile_id`, `role` (`lead`, `team`), `family_id`,
`learning_space_id`, `created_at`, `created_by`, `ended_at`, `ended_by`.

- Exactly one of `family_id` and `learning_space_id` is set, and each is tied to the same
  organization.
- One active lead per target, and one active row per person and target.
- Row-level security on, with nothing granted to `anon` or `authenticated`.

`dedicated_staff(_org_id, _learning_space_id, _family_ids)` returns the active, available people in
order: the lead, then the team by when they were added. The support trigger and the API both use it,
so they can't disagree. The caller then checks the permission each kind of work needs:

| Work                      | Permission needed       |
| ------------------------- | ----------------------- |
| Support question          | `support.answer`        |
| Message nobody has opened | `messages.view`         |
| Disputed lesson           | `classrooms.attendance` |

### API (`apps/api/src/modules/staff-assignments`)

| Route                                                         | Needs                                            |
| ------------------------------------------------------------- | ------------------------------------------------ |
| `GET /staff-assignments?orgId&familyId` or `&learningSpaceId` | `users.view` or `classrooms.view`                |
| `PUT /staff-assignments` (whole team for one target)          | `staff.assign`, and the target's view permission |
| `GET /staff-assignments/candidates?orgId`                     | `staff.assign`                                   |
| `GET /staff-assignments/mine?orgId`                           | An owner, admin or staff member, for themselves  |
| `GET /staff-assignments/summary?orgId&kind`                   | `users.view` or `classrooms.view`                |
| `GET /staff-assignments/person?orgId&accountId`               | `users.view`                                     |
| `GET` and `POST /staff-assignments/handover`                  | `staff.assign`                                   |
| `POST` and `DELETE /staff-assignments/away`                   | Oneself, or `staff.assign` for others            |
| `GET /staff-assignments/my-contacts?orgId`                    | A parent, for themselves                         |
| `PUT /staff-assignments/contact-rule`                         | `staff.assign`, and the target's view permission |

`PUT` sends the version it was loaded with, so a stale save is refused rather than undoing someone
else's change.

### Permission and flag

- `staff.assign`: Owner yes, Admin yes, Staff no.
- `enable-dedicated-staff`, off by default, with `EXPO_PUBLIC_ENABLE_DEDICATED_STAFF` on mobile.
  Routing needs no flag of its own: with no assignments, nothing changes.

### Not in this plan

- Limiting what staff can see to what they are assigned (ADR-029, alternatives).
- Dedicated staff for tutors. The table can gain a third target if it is needed.
- Working hours and calendars. "Away" is a date range.

## 4. Implementation

Each phase works by itself and can be released by itself. Finish its tests before starting the next.

### Phase 1: assignments (built 2026-12-21)

GOAL: an admin can record who looks after a family or classroom.

| Task     | Work                                                                                                                                                         |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| TASK-001 | Migration: `staff_assignments`, its indexes and `dedicated_staff()`, with pgTAP tests for one lead, one organization and no client access.                   |
| TASK-002 | `staff.assign` in shared-types and role defaults, and an update for organizations with their own Admin set, as `20261226230000_community_channels.sql` does. |
| TASK-003 | Contracts in `packages/shared-types/src/payloads/staff-assignments.ts`, then the `staff-assignments` module: read, save and candidates. Audit each change.   |
| TASK-004 | The flag, in the catalogue, web, mobile and `FEATURE_FLAGS.md`.                                                                                              |
| TASK-005 | Web: a **Dedicated staff** picker (lead and team) in the classroom editor, and in a dialog from the Families list. Warn when someone lacks a permission.     |
| TASK-006 | Tell people when they are given a family or classroom: activity event `staff.assignment.added`. A bulk change sends one notice, not one for each family.     |

**Done when** a saved lead survives a reload, a second lead is refused by the database, and someone
without `staff.assign` can look but not change.

### Phase 2: my families and classrooms (built 2026-12-21)

GOAL: staff can see what is theirs.

| Task     | Work                                                                                                                                           |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| TASK-007 | **Mine** and **Needs a lead** views in the classrooms and families lists, following `classroom-views.ts`, and a staff column showing the lead. |
| TASK-008 | On staff Home: my families, my classrooms, and my open support requests.                                                                       |
| TASK-009 | On a staff member's page: what they are assigned, and how many families and classrooms they lead.                                              |
| TASK-010 | Mobile: a **My families and classrooms** list for staff, opening the classroom or the family's requests.                                       |

**Done when** a staff member can reach any of their families in two steps on web and mobile, and
nobody sees a family their permissions don't already show them.

### Phase 3: send work to the right people (built 2026-12-21)

GOAL: the right person hears first, and nothing is ever left with nobody.

| Task     | Work                                                                                                                                                                                                              |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TASK-011 | New migration restating `support_track_message()`: give a new request to the first person from `dedicated_staff()` with `support.answer`. Never for confidential. Record it as an `assigned` event with no actor. |
| TASK-012 | `resolveSupportMessageRecipients()`: when a new question already has an owner, tell the owner and the team. Keep the 24-hour reminder to everyone.                                                                |
| TASK-013 | Send unopened-message alerts and disputed lessons to the classroom's staff, then the family's, then everyone as today. Check the permission each needs.                                                           |
| TASK-014 | Support queue: **My families** view, and a note on the request saying it was assigned automatically.                                                                                                              |
| TASK-015 | Tests for each notice: lead; lead without the permission; team only; nobody assigned; two families; confidential.                                                                                                 |

**Done when** every row of "Real situations" about questions, disputes and confidentiality has a
passing test, and an organization with no assignments behaves exactly as before.

### Phase 4: cover and handover (built 2026-12-21)

GOAL: holidays and leavers don't lose anything.

| Task     | Work                                                                                                                                                                    |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TASK-016 | `staff_away_periods` (from, to), set by the person or by someone with `staff.assign`. `dedicated_staff()` leaves out people who are away.                               |
| TASK-017 | Handover: move all or chosen assignments from one person to another, with their open support requests, in one transaction. Show what will move first.                   |
| TASK-018 | When an account is deleted or loses its staff role, end its assignments and show those targets under **Needs a lead**. Suspension only skips the person, as it can end. |
| TASK-019 | Before removing a staff member who has assignments, offer the handover.                                                                                                 |

**Done when** removing a lead with 40 families leaves none of them without an owner or outside
**Needs a lead**.

### Phase 5: families see their contact (built 2026-12-21)

GOAL: a parent knows who to ask.

| Task     | Work                                                                                                                                                        |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TASK-020 | `GET /staff-assignments/my-contacts`: the lead's display name and photo, and a cover name while they are away. No email address, phone number or team list. |
| TASK-021 | Web and mobile: a **Your contact** card on parent Home and in support. It opens support, or a direct message where that is allowed.                         |
| TASK-022 | Tell the family when their contact changes: one notice, naming the new person and not saying why.                                                           |
| TASK-023 | A setting in Settings → Messaging: hidden (default), through support, or with direct messages, which a family or classroom can override.                    |

**Done when** each of two separated parents sees only their own contact, and a family without a lead
sees normal support with no empty card.

### Phase 5b: new families (built 2026-12-21)

| Task     | Work                                                                                                                            |
| -------- | ------------------------------------------------------------------------------------------------------------------------------- |
| TASK-026 | Staff Home counts families that need a lead.                                                                                    |
| TASK-027 | Open questions without an owner go to the family's staff when someone is assigned or joins the family. Never confidential ones. |
| TASK-028 | Later messages in a question with no owner or followers are announced like the question.                                        |
| TASK-029 | An optional lead for new families, off until someone is chosen.                                                                 |

**Done when** a question a parent asked before adding a child belongs to their lead as soon as the family
has one.

### Phase 6: suggestions and report (built 2026-12-21)

| Task     | Work                                                                                                                                          |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| TASK-024 | When a family needs a lead, suggest the person with the fewest families who has `support.answer`. An admin confirms.                          |
| TASK-025 | Report under `reports.people`: families and classrooms for each person, unassigned families, and first-response time with and without a lead. |

The plan first put the report under `reports.view`, but that permission promises totals without
names, and this report names staff and families. It shares `reports.people` instead, as ADR-022's
students and families report does.

## 5. Dependencies

- Phase 1 needs ADR-028's support requests and permissions.
- Phases 2 and 3 need Phase 1 and can run in either order.
- Phase 4 needs Phase 3. **Phase 5 needs Phase 4**, so families never see the name of someone who has
  left.

## 6. Decisions needed

| ID     | Question                                                         | Recommendation                                                                               | Blocks  |
| ------ | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------- |
| DEC-01 | One lead with a team, or several equal people?                   | **Decided:** one lead with a team. A single name means nobody assumes someone else has it.   | Phase 1 |
| DEC-02 | May Staff assign people, or only Owner and Admin?                | **Decided:** Owner and Admin. An organization can add it to any role.                        | Phase 1 |
| DEC-03 | When a lead owns a question, should everyone else still be told? | **Decided:** no. The team is told, and everyone is told after 24 hours without an answer.    | Phase 3 |
| DEC-04 | Can parents send their contact a direct message?                 | **Decided:** the academy chooses, for everyone and for each family or classroom.             | Phase 5 |
| DEC-05 | Should staff see only the families they are assigned?            | Not in this plan. If it is wanted, it needs its own ADR, because it changes every read path. | None    |

## 7. Testing

- **Database:** pgTAP for the table's rules, `dedicated_staff()` order, and the support trigger for
  each kind of requester.
- **API:** permissions for each route, stale saves, another organization's ids, and the audit log.
- **Web and mobile:** the picker, the views, and the contact card with and without a lead.
- **Live:** ask a question as a parent, see it owned by the lead, remove the lead, and ask again.
- **Unchanged:** the existing support, dispute and unopened-message tests still pass with no
  assignments.

## 8. Risks

- **A question goes to someone who can't act.** The permission is checked when the notice is sent,
  not only when the person is assigned.
- **Restating `support_track_message()`** could break tracking. Keep the existing pgTAP file passing
  unchanged, and add new cases beside it.
- **Assignments go stale.** The **Needs a lead** view and the handover step in Phase 4 are there for
  this.
- **Staff names and photos are shown to families.** Use the display name only, and tell staff before
  turning TASK-023's setting on.

## 9. Files most affected

- `supabase/migrations/` (new files) and `supabase/tests/`
- `packages/shared-types/src/payloads/org-access.ts`, `support-requests.ts`, and a new `staff-assignments.ts`
- `apps/api/src/modules/staff-assignments/` (new), `support/`, `staff-home/`, `session-completions/`
- `apps/api/src/lib/support/support-notifications.ts` and `apps/api/src/lib/messages/message-activity.ts`
- `apps/web/app/(app)/[orgSlug]/admin/classrooms/`, `admin/users/families/`, `admin/users/[accountId]/`, `admin/support/`, `staff-home/` and `member-home/`
- `apps/mobile/app/(app)/support.tsx` and the Home tab
- `docs/operations/dedicated-staff.md` (new) and `docs/codebase/FEATURE_FLAGS.md`

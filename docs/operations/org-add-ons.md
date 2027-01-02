# Organization Add-ons

**Last Updated:** 2026-12-27

Every organization gets the core package: classrooms and the class schedule, live sessions,
messaging, notifications, support and message safety, booking and family billing, tutor pay, and
the audit log. Everything else is an **add-on** that is off until an owner switches it on
([ADR-040](../decisions/040-admin-polish-no-extra-fees-and-org-add-ons.md) §8). Add-ons are the
organization's choice. They are not feature flags: a PostHog flag says whether the platform has
released something, and an add-on says whether this academy uses it.

Migration: `20261231030000_org_add_ons.sql`. API: `apps/api/src/modules/org-add-ons` and
`apps/api/src/lib/org/add-ons.ts`. Web: **Admin → Settings → Add-ons**.

## The Add-ons

What each one turns on, and what goes away while it is off:

| Add-on                      | Key                   | While it is off                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tutor gifts                 | `tutor_gifts`         | Gift endpoints answer 404. No Gifts page or link, and no gifts panel on Tutor payouts.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Dedicated staff & teams     | `dedicated_staff`     | `staff-assignments` and `staff-teams` answer 404. Teams give no permissions or reach (ADR-037). New families and tutors join no team and get no lead, classrooms go to no team, and support requests are routed to no team. Notices go to every member of staff who may act, as with nobody assigned.                                                                                                                                                                                                    |
| Assessments                 | `assessments`         | Every assessment endpoint answers 404, public links included, and the Learning report is gone. No assessment pages or menus.                                                                                                                                                                                                                                                                                                                                                                             |
| Community channels          | `community_channels`  | Nobody can read, post in, join or moderate a community channel; it is left out of channel lists. **Browse channels** goes too: its menu entry, its page, and an empty answer from its endpoint (ADR-042 §8). Moderation, blocking and saying yes to a public page answer 404, the published pages go offline, and a new community can't be made. **Your community** stays open, offering only what takes things back: saying no or withdrawing a yes, taking back a held post, unblocking (ADR-028 §10). |
| Parent referrals            | `parent_referrals`    | Referral links answer "unavailable", sharing and reviewing answer 404, and a referral typed at sign-up is dropped (the sign-up goes ahead). The PostHog flag must also be on.                                                                                                                                                                                                                                                                                                                            |
| Self-service lesson changes | `lesson_self_service` | Families and tutors can't reschedule, cancel or book make-ups: the API answers 403 and says the academy makes changes, and the web and mobile apps show no such actions. Staff are never affected, and extra lessons keep their own setting. Its options **Families** and **Tutors** switch it for one side only ([ADR-042](../decisions/042-class-prices-group-billing-and-self-service-lesson-changes.md) §5).                                                                                         |

The Dedicated staff report goes with Dedicated staff & teams, and the Learning report with
Assessments (`REPORT_ADD_ONS` in `packages/shared-types/src/vm/reports.ts`).

## Switching One

- Anyone with `settings.general` sees the page and what is on. Only an **owner** switches an
  add-on; the API refuses anyone else.
- A switch saves at once and is written to the audit log as `org_add_on.changed` ("Turned on
  Tutor gifts").
- Switching one off hides it and keeps its data. Switching it back on brings the data back.

## How It Is Enforced

- **Storage:** `org_add_ons (org_id, add_on, enabled, options, changed_at, changed_by_account_id)`.
  A missing row means off. `options` holds an add-on's own named switches; a missing one means on. The table is API-only: RLS is on and `anon` and `authenticated` have no
  grants.
- **API:** a controller an add-on owns carries `@UseGuards(AuthGuard, AddOnGuard)` and
  `@RequiresAddOn('<key>')`. `AddOnGuard` finds the organization in the path (`:orgId`), then the
  query, then the body, and answers **404** while the add-on is off, or when the request names no
  organization, so the endpoint looks like it doesn't exist. Code that finds the organization from
  a record (an assessment section, a referral link) calls `requireAddOn(orgId, key)` or
  `addOnEnabled(...)` once it has it. Payment webhooks are never guarded: a payment already taken is
  always recorded.
- **SQL:** functions that other functions call by name are wrapped. The original becomes
  `<name>_core` and a wrapper under the old name asks `org_has_add_on(org_id, key)` first:
  `resolve_conversation_access` (community channels) and the team functions
  (`team_permissions_for_user`, `team_scope_for_user`, `my_staff_teams_for_user`,
  `support_category_team`, `dedicated_staff`, `tutor_home_staff` and the `assign_*` /
  `add_classroom_to_home_teams` functions). None is used by a policy or a trigger, so every caller
  goes through the wrapper. Change the `_core` function to change what they do.
- **Web and mobile:** `GET /org-access/:orgId/me` (and the slug form) returns `addOns`, the keys
  switched on, with the caller's roles and permissions. The apps check it with `hasAddOn(access,
key)` from `@iconicedu/shared-types` and never decide it themselves. When the API can't answer,
  `hasAddOn` is false, so add-on screens stay hidden.

## Existing Organizations

The migration switches on **Assessments** for organizations with tests or deliveries and **Parent
referrals** for organizations with referral links. Gifts, Dedicated staff & teams and Community
channels are new and start off.

`20261231080000_lesson_self_service_add_on.sql` adds Self-service lesson changes and switches it on
for organizations with monthly billing enrollments, whose families and tutors had these changes.

## Local Data

[`supabase/seeds/org-add-ons.sql`](../../supabase/seeds/org-add-ons.sql) switches every add-on on
for the local academy, so each can be tried after `supabase db reset`.

## Adding An Add-on

1. A forward migration that adds the key to the `org_add_ons.add_on` check and, if it is already in
   use, switches it on for organizations that use it.
2. The key, label and description in `ORG_ADD_ON_KEYS` and `ORG_ADD_ON_DETAILS`
   (`packages/shared-types/src/vm/org-add-ons.ts`).
3. The guard on every endpoint it owns, and a test that calls them with it off and expects 404.
   Specs that mock Supabase use `apps/api/test/add-ons-mock.ts`; live specs get every add-on on
   from `LiveConversations.start()` and switch one with `world.setAddOn`.
4. The web and mobile menus and pages: `requireOrgAddOn` in a page's layout, `useAddOn` in a
   client component, the menu's `addOns` option, and `hasAddOn` from `useOrgPermissions` on
   mobile.
5. A row in the table above.

# Organization Add-ons

**Last Updated:** 2026-12-26

Every organization gets the core package: classrooms and the class schedule, live sessions,
messaging, notifications, support and message safety, booking and family billing, tutor pay, and
the audit log. Everything else is an **add-on** that is off until an owner switches it on
([ADR-040](../decisions/040-admin-polish-no-extra-fees-and-org-add-ons.md) §8). Add-ons are the
organization's choice. They are not feature flags: a PostHog flag says whether the platform has
released something, and an add-on says whether this academy uses it.

Migration: `20261231030000_org_add_ons.sql`. API: `apps/api/src/modules/org-add-ons` and
`apps/api/src/lib/org/add-ons.ts`. Web: **Admin → Settings → Add-ons**.

## The Add-ons

| Add-on                  | Key                  | Enforced                                                        |
| ----------------------- | -------------------- | --------------------------------------------------------------- |
| Tutor gifts             | `tutor_gifts`        | Yes: gift endpoints, the Gifts page and the Tutor payouts panel |
| Dedicated staff & teams | `dedicated_staff`    | Not yet (ADR-040 step 7b)                                       |
| Assessments             | `assessments`        | Not yet (ADR-040 step 7b)                                       |
| Community channels      | `community_channels` | Not yet (ADR-040 step 7b)                                       |
| Parent referrals        | `parent_referrals`   | Not yet (ADR-040 step 7b)                                       |

Until an add-on is enforced, switching it has no effect beyond the audit log.

## Switching One

- Anyone with `settings.general` sees the page and what is on. Only an **owner** switches an
  add-on; the API refuses anyone else.
- A switch saves at once and is written to the audit log as `org_add_on.changed` ("Turned on
  Tutor gifts").
- Switching one off hides it and keeps its data. Switching it back on brings the data back.

## How It Is Enforced

- **Storage:** `org_add_ons (org_id, add_on, enabled, changed_at, changed_by_account_id)`. A
  missing row means off. The table is API-only: RLS is on and `anon` and `authenticated` have no
  grants.
- **API:** a controller or route an add-on owns carries `@UseGuards(AuthGuard, AddOnGuard)` and
  `@RequiresAddOn('<key>')`. With the add-on off, `AddOnGuard` answers **404** for the `:orgId` in
  the path, so the endpoint looks like it doesn't exist. Code that has the org id elsewhere calls
  `requireAddOn(orgId, key)`. Payment webhooks are never guarded: a payment already taken is always
  recorded.
- **Web and mobile:** `GET /org-access/:orgId/me` (and the slug form) returns `addOns`, the keys
  switched on, with the caller's roles and permissions. The apps check it with `hasAddOn(access,
key)` from `@iconicedu/shared-types` and never decide it themselves. When the API can't answer,
  `hasAddOn` is false, so add-on screens stay hidden.

## Existing Organizations

The migration switches on **Assessments** for organizations with tests or deliveries and **Parent
referrals** for organizations with referral links. Gifts, Dedicated staff & teams and Community
channels are new and start off.

## Local Data

[`supabase/seeds/org-add-ons.sql`](../../supabase/seeds/org-add-ons.sql) switches every add-on on
for the local academy, so each can be tried after `supabase db reset`.

## Adding An Add-on

1. A forward migration that adds the key to the `org_add_ons.add_on` check and, if it is already in
   use, switches it on for organizations that use it.
2. The key, label and description in `ORG_ADD_ON_KEYS` and `ORG_ADD_ON_DETAILS`
   (`packages/shared-types/src/vm/org-add-ons.ts`).
3. The guard on every endpoint it owns, and a test that calls them with it off and expects 404.
4. The web and mobile menus and pages, behind `hasAddOn`.
5. A row in the table above.

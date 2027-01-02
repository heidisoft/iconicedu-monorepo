# ADR-010 — Organization roles, permissions and custom staff roles

**Date:** 2026-12-09
**Status:** Proposed

---

## Context

Every admin check treated owner, admin and staff the same (`requireAdminAccount`), so
any staff member could open every admin area. The Roles settings page called a legacy
web route that let any of them grant any role, including owner. The admin user editor
let them set someone's primary role to owner or admin, or change an owner's email.
Owners and admins could also write `user_roles` directly through the
`"user roles all by admin"` RLS policy. The only finer control was the billing grant
(`org_billing_staff`, SEC-002), which menus ignored.

We want the role model Slack and Brightbean Studio use. There are owners, admins and
members. Each built-in role carries a fixed permission set, and an organization can
define its own roles.

## Decision

- **Roles say who someone is.** Owner, admin and staff run the organization. Tutors
  (`educator`), parents (`guardian`) and students (`child`) use it and hold no admin
  permission.
- **Permissions say which admin areas someone may use.** The catalogue lives in
  `packages/shared-types/src/payloads/org-access.ts`:
  - `users.manage`, `classrooms.manage`, `channels.manage` and `assessments.manage`
    (each was later split into per-action keys: see ADR-012);
  - `activity.view`, `settings.manage` (later split per settings page, ADR-012) and
    `roles.manage`;
  - `billing.manage`.

  The built-in matrix gives owners everything. Admins get everything except billing.
  Staff get users, classrooms and channels.

- **Custom roles** (`org_custom_roles`) are org-defined: a name, a description and a
  set of permissions. One can be given to a staff member (`org_member_custom_roles`)
  and replaces the built-in Staff set. A custom role can never hold `roles.manage` or
  `billing.manage`.
- **Billing stays a per-person grant (Slack style).** Owners hold it. Anyone else in an
  admin role needs an owner's audited grant (`org_billing_staff`).
- **Primary owner.** `orgs.primary_owner_account_id` names one owner. Only that owner
  adds or removes owners and hands primary ownership on. The primary owner cannot be
  removed, nor can the last owner. Only owners add or remove admins. Nobody may change
  the roles of someone above their tier.
- **Enforcement lives in `apps/api`.**
  - `requireAdminAccount(authUserId, orgId, permission)` and `requireOrgPermission`
    check permissions; `requireBillingStaff` checks `billing.manage`.
  - `GET /org-access/:orgId/me` returns the caller's access; `/org-roles/:orgId/*`
    manages roles.
  - `user_roles` is written only by the service role.
  - The web uses the access to hide menus and redirect area layouts. That is a
    convenience, not a control.
- **Rollout.** No feature flag (the product owner's call). The model applies to every
  organization as soon as the migration and API ship. Staff who used to reach every
  admin area keep users, classrooms and channels; owners and admins should give the
  others a custom role or the Admin role before release.

## Alternatives considered

| Option                                                                | Why rejected                                                                                                                              |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Add new `role_key` values (coordinator, finance)                      | Fixed in an enum; every organization gets the same roles, and each new one is a migration and RLS change.                                 |
| Permission rows per person, no roles                                  | Hard to reason about and to audit; Slack and Brightbean both group permissions into roles.                                                |
| Custom roles may include billing (now allowed by ADR-014, owner-only) | Billing access is audited per person with a reason (SEC-002); folding it into a role would lose that trail.                               |
| Brightbean-style admin billing                                        | The product owner chose Slack's model: owners decide who sees money.                                                                      |
| Make tutor, parent and student abilities editable now                 | Those abilities are enforced across RLS, channel capabilities and many API services; making them switchable is a separate, larger change. |

## Consequences

### Positive

- Staff see and reach only the areas their role allows, and owners can create
  narrower or wider staff roles without a migration.
- Closes three privilege escalations: role grants through the legacy route, primary role
  and owner email changes in the user editor, and direct `user_roles` writes under RLS.

### Negative / trade-offs

- Each admin request resolves access with a few extra reads.
- Staff lose Assessments, Job activity, Settings, Tools and role management on release
  unless they are given a custom role or made an admin.
- RLS helpers (`is_org_admin`, staff checks) still use roles, not permissions, for data
  the API does not serve. A custom role cannot narrow those reads yet.

### Risks

- A staff member with `users.manage` can still invite or set someone as built-in Staff
  through the legacy user routes. That role may be broader than their own custom role.
  Moving user invites into `apps/api` should check `roles.manage` for that.
- An org whose primary owner's account is soft-deleted has no primary owner until the
  column is reset. Every owner acts as primary only while the column is null.

## References

- Slack: [Roles in Slack](https://slack.com/help/articles/360018112273-Roles-in-Slack),
  [Permissions by role](https://slack.com/help/articles/201314026-Permissions-by-role-in-Slack)
- Brightbean Studio: [apps/members](https://github.com/brightbeanxyz/brightbean-studio)
  (org roles, workspace roles, `CustomRole`, `BUILTIN_ROLE_PERMISSIONS`)
- Migration `20261209020000_org_roles_permissions.sql` (no feature flag: `flag-exempt`
  by product decision)

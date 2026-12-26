# ADR-014 — Granular billing permissions, granted by owners through roles

**Date:** 2026-12-12
**Status:** Proposed

Extended by [ADR-022](022-reports-have-their-own-permissions.md): the owner-only rule also
covers the finance report.

Partly supersedes [ADR-010](010-org-roles-and-permissions.md): billing may now be part of
a role.

---

## Context

ADR-010 kept billing as a single permission, `billing.manage`. It was never part of a role:
owners held it, and an owner could grant it to one person at a time (`org_billing_staff`),
with each grant recorded in the billing audit log. Every staff billing route checked that
one permission through `requireBillingStaff`; there were about 96 checks.

That gives anyone who can look up a family's balance the power to refund it, issue and void
monthly bills, record tutor payouts and change prices or tax. Tutoring businesses usually
split this work: front desk books lessons and sends bills, a finance person runs refunds
and month end, and the owner sets prices.

## Decision

1. **Five billing permissions** in a `billing` area. Every action needs `billing.view`, as
   in the other areas:

   | Permission         | Covers                                                                                                                                                                                                                                      |
   | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `billing.view`     | Overview, exception queue, past due, families, bills, payments received, payouts, reports, billing audit log, tutor earnings, lookups and previews                                                                                          |
   | `billing.operate`  | Book for a family (holds, payment requests, confirmations), record or reconcile payments, retry settlement, resend bills, legacy payments, past-due decisions, classroom activation, lesson and enrollment changes, join-coverage overrides |
   | `billing.refund`   | Refunds by staff, approving or rejecting refund requests, recording refund payouts                                                                                                                                                          |
   | `billing.close`    | Issue and void monthly bills, run the monthly cycle, the lesson-outcome sweep, approve tutor rates, record or void tutor payouts, resolve cover-ups, tutor pay timing                                                                       |
   | `billing.settings` | Settings → Payments: payment providers and Stripe, billing settings and offerings, default and classroom rates, rate bounds, staff-submitted tutor rates, discounts, tax (including Stripe Tax), receipts, manual exchange rates            |

   `requireBillingStaff(authUserId, orgId, permission)` takes the permission each route
   needs, and the type system makes every call name one.

2. **Billing permissions can be part of a role, but only owners can change them.** Custom
   roles and the organization's Admin and Staff sets may include them. The API refuses
   anyone who isn't an owner when a change would give or take away billing permissions:
   - creating a custom role with billing, changing a role's billing permissions, or
     deleting a role that has them;
   - assigning or clearing a custom role that has billing permissions;
   - adding or removing Staff when Staff carries billing for that person (through their
     custom role, or the organization's Staff set).

   Assigning Admin and editing the Admin and Staff sets were already owner-only. The roles
   screen shows billing cells as fixed to non-owners (`viewer.canChangeBilling`). Every role
   change is recorded in the organization audit log (ADR-013).

3. **Billing comes only from roles; the per-person grant is retired.** The **Full billing
   access** switch (`org_billing_staff`) duplicated what roles already give, so it is gone
   from Roles & permissions and from the API (`/billing/:orgId/staff`), and nothing reads
   the table any more. Owners keep every billing permission. Anyone else gets billing from
   the Admin or Staff set, or from a custom role, which an owner sets up. An admin who held
   the grant loses billing until an owner adds it to the Admin set, or moves them to Staff
   with a custom role. The table stays for now, unread; dropping it is a separate migration.

4. **`billing.manage` is retired without an alias.** Saving a role always removed it, so no
   stored role ever held it. A leftover copy is dropped rather than read as full access.

5. **Web.**
   - Billing operations needs `billing.view`, and Settings → Payments needs
     `billing.settings`.
   - Each billing operations section names its permission. The menu hides sections the
     caller can't use, and a hidden section's link opens the overview.
   - Inside a section, each action button shows only for the permission its route
     needs: refunds and payouts need `billing.refund`, monthly billing, voids and tutor
     payouts need `billing.close`, and other actions need `billing.operate`. Someone with
     view only sees the data without the buttons.
   - The tutor-rates panel on a tutor's page needs `billing.view`, and changing a rate
     there needs `billing.settings`.

## Alternatives considered

| Option                                     | Why rejected                                                                                                         |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Keep the per-person grant, with a level    | A second permission system beside roles; organizations would set billing person by person forever.                   |
| Let anyone with `roles.manage` set billing | Admins could give themselves or others refunds and payouts; ADR-010's rule that owners decide who sees money stands. |
| A separate permission per billing screen   | Dozens of keys for one area; the five follow how the work is actually divided.                                       |
| Second-person approval for large refunds   | Worth doing, but it is a workflow, not a permission. Left for later.                                                 |

## Consequences

### Positive

- An organization can let front desk book and bill without refunds, and keep prices with
  the owner.
- The API names the permission at every billing route, so a new route can't be added
  without choosing one.

### Negative / trade-offs

- Billing changes made through roles are recorded in the organization audit log, while
  per-person grants are still recorded in the billing audit log. An owner reviewing
  billing access needs both logs.
- The web hides buttons by permission as a convenience; the API check is what protects
  each action. A new button must be gated in the web as well, or it shows and the API
  refuses it with the name of the missing permission.

### Risks

- Mapping 96 checks to five permissions was done service by service. A route that should
  have needed a stronger permission but was mapped to `billing.view` would be too open.
  Before merging, every method mapped to `billing.view`, and the helpers it calls, was
  checked for database writes; none were found, and its only Stripe calls are reads. Every
  billing controller route was also checked to reach a permission check. The table above
  stays the reference when a route is added.

## References

- [ADR-010](010-org-roles-and-permissions.md), [ADR-012](012-granular-permissions-and-editable-builtin-roles.md), [ADR-013](013-member-rules-and-org-audit-log.md)
- `packages/shared-types/src/payloads/org-access.ts`
- `apps/api/src/modules/billing/require-billing-staff.ts`, `apps/api/src/modules/org-roles/org-roles.service.ts`
- `apps/web/app/(app)/[orgSlug]/admin/billing/billing-sections.ts`

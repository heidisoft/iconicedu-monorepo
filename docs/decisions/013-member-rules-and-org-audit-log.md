# ADR-013 — Member rules and an organization audit log

**Date:** 2026-12-12
**Status:** Proposed
**Changed by:** [ADR-031](031-one-audit-log-for-everyone.md). The organization audit log and the billing audit log move into one `audit_events` table (§3).

---

## Context

ADR-010 and ADR-012 control what staff may do in admin. Organizations also want to decide
what everyone else may do: who may sign up and in which role, and who may message whom.

Before this change:

- Anyone could sign up as a parent and become active straight away, and anyone could ask to
  join as a tutor. An organization could not close parent sign-up or require an invitation.
- Tutors could message each other, and students could start a direct message with anyone
  in the organization. Students could send files.
- Any member could delete any message (`DELETE /messages/:id` checked only that the caller
  could act as the profile they sent). Nothing recorded who deleted what.
- Role and permission changes left no record of who made them.

Adding a general "member" role was considered. It would duplicate the parent, tutor and
student roles, which already decide what each person sees. The question an organization
asks is how people join and what they may do, which is policy rather than a role.

## Decision

1. **Member rules.** These are stored per organization in `org_member_policies.policies`
   (jsonb). `normalizeOrgMemberPolicies` (shared types) fills in today's behaviour for
   anything missing, so organizations with no row keep working as before. There are two
   sections:
   - **Sign-up:** parents `open | approval | invite_only | closed`; tutors
     `approval | invite_only | closed`; staff `access_code | invite_only`. These are
     enforced in `OnboardingService.completeRole` through `decideSelfSignup`.
     `GET /onboarding/signup-options` tells the web role picker which roles to offer.
   - **Messaging:** whether tutors may message each other; whether students may message
     `anyone`, only `tutors_and_family`, or `none`; and whether students may send files.
     These are enforced in `ChannelsService` when a new direct message is created
     (`mayStartDirectMessage`) and in `MessagesService` when files are sent
     (`assertMayAttachFiles`).
2. **New permissions.**
   - `settings.signup` changes the sign-up rules.
   - `settings.messaging` (existing) changes the messaging rules.
   - `messages.moderate` lets someone delete other people's messages and pin messages in
     any channel. ADR-015 adds reading and posting without joining, and has the
     database check them. Built-in Staff have it by default, because staff could already do both
     before it was a permission.
   - Tutors keep pinning without a permission, but only in channels they belong to.
     `MessagePinsService` checks both rules. The old `message_pins` write policy let any
     owner, admin, staff member or tutor pin anywhere with their own token, so it was
     dropped; pins are written only through apps/api.
   - The web shows the delete and pin controls from the caller's permissions. When it
     can't load them, it falls back to the old staff-profile check, and the API still
     refuses the action.
   - `audit.view` lets someone read the organization audit log.
3. **Organization audit log.** `org_audit_events` is append-only: the service role may only
   select and insert, and RLS has no policies, so no user can read it directly.
   - `recordOrgAuditEvent` writes an event after each of these changes: role assignment or
     removal, custom role create/update/delete/assign, built-in role change or reset,
     primary owner transfer, member rules change (before and after), and moderated message
     deletion.
   - `GET /org-audit/:orgId` pages through events by `(created_at, id)`.
   - Billing keeps its own audit log (ADR-008).
4. **Feature flag.** `enable-member-policies`, targeted per organization like
   `enable-tutoring-booking`, opens the Sign-up & joining page, the messaging rules section,
   the Admin audit log page, and the `org-member-policies` and `org-audit` endpoints.
   Enforcement does not depend on the flag: with no stored rules it reproduces today's
   behaviour, and stored rules keep applying if the flag is turned off.

## Alternatives considered

| Option                                       | Why rejected                                                                                                  |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| A general "member" role for signed-in people | Duplicates parent, tutor and student; joining and messaging are rules about those roles, not a separate role. |
| A column per rule on `orgs`                  | Each new rule would need a migration, and settings would spread across the org row.                           |
| One audit table shared with billing          | Billing events carry money-specific fields and their own retention and export; mixing them blurs both.        |
| Enforcing rules only when the flag is on     | Turning the flag off would silently reopen sign-up or messaging that an organization had closed.              |

## Consequences

### Positive

- Organizations can close or gate sign-up per role, and limit student messaging, without
  code changes.
- Deleting someone else's message now needs a permission and is recorded. Before, any member
  could delete any message.
- Role changes have an audit trail.

### Negative / trade-offs

- Messaging rules apply only when a direct message is created. Existing conversations stay
  open, so tightening a rule does not close conversations that already exist.
- The audit write happens after the change and is not in the same transaction. If the
  insert fails, the change stands and the request returns an error.

### Risks

- Rules not yet built: quiet hours, booking rules, live-session controls, holding results for
  review, reviewing messages, and group DMs. Each needs its feature before a rule can
  control it.

## References

- [ADR-010](010-org-roles-and-permissions.md), [ADR-012](012-granular-permissions-and-editable-builtin-roles.md)
- `supabase/migrations/20261212110000_org_member_policies_and_audit_log.sql`
- `packages/shared-types/src/payloads/org-member-policies.ts`
- `apps/api/src/modules/org-governance/`, `apps/api/src/lib/org/`

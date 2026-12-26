import type { OrgPermissionKey } from '@iconicedu/shared-types';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import {
  requireOrgPermissionOn,
  requireOrgPermissionScope,
} from '@iconicedu/api/lib/auth/team-access';

/** The billing permissions (ADR-014): every action also needs `billing.view`. */
export type BillingPermission = Extract<
  OrgPermissionKey,
  | 'billing.view'
  | 'billing.operate'
  | 'billing.refund'
  | 'billing.close'
  | 'billing.settings'
>;

/** The billing permissions a team may give on its families and tutors (ADR-037 §3). */
export type TeamBillingPermission = Extract<
  BillingPermission,
  'billing.view' | 'billing.operate' | 'billing.refund'
>;

/** A family or tutor whose billing a team may look after (ADR-037 step 3). */
export type BillingTarget = { familyId: string } | { tutorProfileId: string };

const TEAM_BILLING_PERMISSIONS: readonly BillingPermission[] = [
  'billing.view',
  'billing.operate',
  'billing.refund',
];

/**
 * Staff holding one billing permission (SEC-002). Returns their account id. Owners
 * hold them all; others get them from a role an owner set up, or all of them from
 * an owner's billing grant (`org_billing_staff`). With a family or tutor, a team that
 * looks after it and gives the permission counts too (ADR-037); `billing.close` and
 * `billing.settings` only ever come from the role.
 */
export async function requireBillingStaff(
  authUserId: string,
  orgId: string,
  permission: BillingPermission,
  target?: BillingTarget,
) {
  const { accountId } =
    target && TEAM_BILLING_PERMISSIONS.includes(permission)
      ? await requireOrgPermissionOn(authUserId, orgId, permission, target)
      : await requireOrgPermission(authUserId, orgId, permission);
  return accountId;
}

/**
 * For a billing list of families or tutors: throws unless the role or a team gives
 * `billing.view`, and returns null (everyone, from the role) or the ids a team gives.
 */
export async function billingScope(
  authUserId: string,
  orgId: string,
  kind: 'family' | 'tutor',
  permission: TeamBillingPermission = 'billing.view',
): Promise<string[] | null> {
  const { scope } = await requireOrgPermissionScope(authUserId, orgId, permission, kind);
  return scope.all ? null : scope.ids;
}

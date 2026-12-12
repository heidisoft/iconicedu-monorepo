import type { OrgPermissionKey } from '@iconicedu/shared-types';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';

/** The billing permissions (ADR-014): every action also needs `billing.view`. */
export type BillingPermission = Extract<
  OrgPermissionKey,
  | 'billing.view'
  | 'billing.operate'
  | 'billing.refund'
  | 'billing.close'
  | 'billing.settings'
>;

/**
 * Staff holding one billing permission (SEC-002). Returns their account id. Owners
 * hold them all; others get them from a role an owner set up, or all of them from
 * an owner's billing grant (`org_billing_staff`).
 */
export async function requireBillingStaff(
  authUserId: string,
  orgId: string,
  permission: BillingPermission,
) {
  const { accountId } = await requireOrgPermission(authUserId, orgId, permission);
  return accountId;
}

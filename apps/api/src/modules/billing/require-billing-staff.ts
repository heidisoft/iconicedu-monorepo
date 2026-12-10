import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';

/**
 * Staff with the organization's billing permission (SEC-002). Returns their account id.
 * Owners have it once role permissions are on; anyone else in an admin role needs an
 * owner's billing grant (`org_billing_staff`).
 */
export async function requireBillingStaff(authUserId: string, orgId: string) {
  const { accountId } = await requireOrgPermission(authUserId, orgId, 'billing.manage');
  return accountId;
}

import { ForbiddenException, InternalServerErrorException } from '@nestjs/common';
import { requireAdminAccount } from '@iconicedu/api/lib/auth/require-admin-account';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

/** Staff with the organization's billing permission (SEC-002). Returns their account id. */
export async function requireBillingStaff(authUserId: string, orgId: string) {
  const { accountId } = await requireAdminAccount(authUserId, orgId);
  const { data, error } = await createSupabaseServiceClient()
    .from('org_billing_staff')
    .select('account_id, accounts!inner(status)')
    .eq('org_id', orgId)
    .eq('account_id', accountId)
    .eq('accounts.status', 'active')
    .maybeSingle();
  if (error) throw new InternalServerErrorException('Billing permission check failed');
  if (!data) throw new ForbiddenException('Billing permission required');
  return accountId;
}

import type { PrismaClient } from '@prisma/client';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';

/**
 * Whether an account has a staff profile in the organization. Family prices go only to
 * people who do (ADR-040 §3, ADR-043 §9): a tutor's own role can include billing access.
 */
export async function hasStaffProfile(
  db: Pick<PrismaClient, '$queryRaw'>,
  orgId: string,
  accountId: string,
): Promise<boolean> {
  const staff = await db.$queryRaw<Array<{ id: string }>>`
    select id from public.profiles
     where org_id = ${orgId}::uuid and account_id = ${accountId}::uuid
       and kind = 'staff' and deleted_at is null
     limit 1
  `;
  return staff.length > 0;
}

/**
 * ADR-040 §3: family prices are for staff who set prices: `billing.settings` from their
 * role (a team never gives it) and a staff profile.
 */
export async function seesFamilyPrices(
  db: Pick<PrismaClient, '$queryRaw'>,
  authUserId: string,
  orgId: string,
): Promise<boolean> {
  const access = await loadOrgAccess(authUserId, orgId);
  return (
    access.permissions.includes('billing.settings') &&
    (await hasStaffProfile(db, orgId, access.accountId))
  );
}

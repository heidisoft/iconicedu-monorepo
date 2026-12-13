import type { PrismaClient } from '@prisma/client';
import {
  apiFeatureFlagKeys,
  evaluateApiBooleanFlag,
} from '@iconicedu/api/lib/flags/posthog-openfeature';

/**
 * A flag for the signed-in guardian (or staff member), keyed by that profile like
 * the web and mobile flags. Call it before a transaction, so a flag lookup never
 * runs while booking or lesson locks are held.
 */
export async function guardianFeatureEnabled(
  prisma: Pick<PrismaClient, '$queryRaw'>,
  flagKey: (typeof apiFeatureFlagKeys)[keyof typeof apiFeatureFlagKeys],
  authUserId: string,
  orgId: string,
  profileKind: 'guardian' | 'staff' = 'guardian',
) {
  const [profile] = await prisma.$queryRaw<Array<{ id: string }>>`
    select profile.id
      from public.profiles profile
      join public.accounts account on account.org_id = profile.org_id
       and account.id = profile.account_id
     where profile.org_id = ${orgId}::uuid and account.auth_user_id = ${authUserId}::uuid
       and profile.kind::text = ${profileKind} and profile.deleted_at is null
       and account.deleted_at is null
     limit 1
  `;
  return profile ? evaluateApiBooleanFlag({ flagKey, distinctId: profile.id }) : false;
}

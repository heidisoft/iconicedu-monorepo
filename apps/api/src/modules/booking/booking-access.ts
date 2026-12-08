import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { platformFeatureFlagKeys } from '@iconicedu/shared-types';
import { evaluateApiBooleanFlag } from '@iconicedu/api/lib/flags/posthog-openfeature';

/**
 * Booking and billing take real money, so the API refuses them unless the flag
 * is on for this organization. Target the flag by the `org_id` property in
 * PostHog to build the server-side allowlist (§2.1).
 */
export async function assertTutoringBookingEnabled(orgId: string) {
  const enabled = await evaluateApiBooleanFlag({
    flagKey: platformFeatureFlagKeys.enableTutoringBooking,
    distinctId: `org:${orgId}`,
    personProperties: { org_id: orgId },
  });
  if (!enabled) throw new NotFoundException('Tutoring booking is not available yet.');
}

/**
 * Resolves the caller as a guardian holding billing permission in one family
 * (SEC-001). Only an account with a guardian profile qualifies, never the
 * learner's own account, so a learner signed in to the app cannot book or pay.
 */
export async function requireGuardianForFamily(
  prisma: Pick<PrismaClient, '$queryRaw'>,
  scope: { authUserId: string; orgId: string; familyId: string },
) {
  const [guardian] = await prisma.$queryRaw<Array<{ accountId: string }>>`
    select guardian.id as "accountId"
      from public.accounts guardian
      join public.family_links link on link.org_id = guardian.org_id
       and link.guardian_account_id = guardian.id and link.deleted_at is null
       and (link.permissions_scope is null or 'billing' = any(link.permissions_scope))
      join public.families family on family.org_id = link.org_id
       and family.id = link.family_id and family.deleted_at is null
     where guardian.org_id = ${scope.orgId}::uuid and guardian.auth_user_id = ${scope.authUserId}::uuid
       and guardian.status = 'active' and guardian.deleted_at is null
       and exists (
         select 1 from public.profiles guardian_profile
          where guardian_profile.org_id = guardian.org_id
            and guardian_profile.account_id = guardian.id
            and guardian_profile.kind = 'guardian' and guardian_profile.deleted_at is null
       )
       and link.child_account_id <> guardian.id
       and family.id = ${scope.familyId}::uuid
     limit 1
  `;
  if (!guardian)
    throw new ForbiddenException('Billing permission required for this family');
  return guardian.accountId;
}

import { ForbiddenException } from '@nestjs/common';
import { platformFeatureFlagKeys } from '@iconicedu/shared-types';
import { evaluateApiBooleanFlag } from '@iconicedu/api/lib/flags/posthog-openfeature';

export function isDedicatedStaffEnabled(authUserId: string): Promise<boolean> {
  return evaluateApiBooleanFlag({
    flagKey: platformFeatureFlagKeys.enableDedicatedStaff,
    distinctId: authUserId,
  });
}

export async function assertDedicatedStaffEnabled(authUserId: string): Promise<void> {
  const enabled = await isDedicatedStaffEnabled(authUserId);
  if (!enabled) throw new ForbiddenException('Dedicated staff is not available yet.');
}

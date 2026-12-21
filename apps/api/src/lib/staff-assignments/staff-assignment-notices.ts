import type { StaffAssignmentRole, StaffAssignmentTarget } from '@iconicedu/shared-types';
import { publishActivityEvent } from '@iconicedu/api/lib/activity-feed/activity-publisher';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

/** Tells people they were given a family or classroom. */
export async function publishStaffAssignmentNotices(
  supabase: SupabaseServiceClient,
  input: {
    orgId: string;
    target: StaffAssignmentTarget;
    targetName: string;
    added: Array<{ assignmentId: string; profileId: string; role: StaffAssignmentRole }>;
  },
): Promise<void> {
  await Promise.all(
    input.added.map(({ assignmentId, profileId, role }) =>
      publishActivityEvent({
        supabase,
        orgId: input.orgId,
        eventType: 'staff.assignment.added',
        sourceKind: 'system',
        scope: { kind: 'user', userId: profileId },
        audienceRules: [{ kind: 'users_only', userIds: [profileId] }],
        payload: { role, targetName: input.targetName, ...input.target },
        dedupeKey: `staff.assignment.added:${assignmentId}`,
      }),
    ),
  );
}

export function staffAssignmentCopy(payload: Record<string, unknown>) {
  const kind = payload.learningSpaceId ? 'classroom' : 'family';
  const name =
    typeof payload.targetName === 'string' && payload.targetName
      ? payload.targetName
      : `a ${kind}`;
  return payload.role === 'lead'
    ? {
        title: `You are now the lead for ${name}`,
        summary: `You are the main person looking after this ${kind}.`,
      }
    : {
        title: `You are now on the team for ${name}`,
        summary: `You help look after this ${kind}.`,
      };
}

/** Where the notice leads, on the web. */
export function staffAssignmentPath(payload: Record<string, unknown>): string {
  return typeof payload.learningSpaceId === 'string'
    ? `/admin/classrooms/${payload.learningSpaceId}`
    : '/admin/users/families';
}

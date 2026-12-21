import { randomUUID } from 'node:crypto';
import { InternalServerErrorException } from '@nestjs/common';
import type {
  StaffAssignmentRole,
  StaffAssignmentTarget,
  StaffHandoverResult,
} from '@iconicedu/shared-types';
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

/** One notice for a whole handover, however much moved. */
export async function publishStaffHandoverNotice(
  supabase: SupabaseServiceClient,
  input: { orgId: string; toProfileId: string; moved: StaffHandoverResult },
): Promise<void> {
  await publishActivityEvent({
    supabase,
    orgId: input.orgId,
    eventType: 'staff.assignment.added',
    sourceKind: 'system',
    scope: { kind: 'user', userId: input.toProfileId },
    audienceRules: [{ kind: 'users_only', userIds: [input.toProfileId] }],
    payload: { handover: { ...input.moved } },
    dedupeKey: `staff.assignment.handover:${randomUUID()}`,
  });
}

const NOTICES_AT_ONCE = 10;

/**
 * Tells the parents who can see this person as a contact that they now are: one notice for
 * each parent, however much moved, and without saying why.
 */
export async function publishContactChangedNotices(
  supabase: SupabaseServiceClient,
  input: {
    orgId: string;
    staffProfileId: string;
    familyIds: string[];
    learningSpaceIds: string[];
  },
): Promise<void> {
  if (!input.familyIds.length && !input.learningSpaceIds.length) return;
  const [parents, person] = await Promise.all([
    supabase.rpc('parents_with_contact', {
      _org_id: input.orgId,
      _staff_profile_id: input.staffProfileId,
      _family_ids: input.familyIds,
      _learning_space_ids: input.learningSpaceIds,
    }),
    supabase
      .from('profiles')
      .select('display_name, first_name, last_name')
      .eq('id', input.staffProfileId)
      .maybeSingle<{
        display_name: string | null;
        first_name: string | null;
        last_name: string | null;
      }>(),
  ]);
  const error = parents.error ?? person.error;
  if (error) throw new InternalServerErrorException(error.message);
  const contactName =
    person.data?.display_name?.trim() ||
    [person.data?.first_name, person.data?.last_name].filter(Boolean).join(' ').trim();
  const parentIds = (parents.data ?? []) as string[];
  const change = randomUUID();
  for (let start = 0; start < parentIds.length; start += NOTICES_AT_ONCE) {
    await Promise.all(
      parentIds.slice(start, start + NOTICES_AT_ONCE).map((userId) =>
        publishActivityEvent({
          supabase,
          orgId: input.orgId,
          eventType: 'staff.contact.changed',
          sourceKind: 'system',
          scope: { kind: 'user', userId },
          audienceRules: [{ kind: 'users_only', userIds: [userId] }],
          payload: { contactName },
          dedupeKey: `staff.contact.changed:${change}:${userId}`,
        }),
      ),
    );
  }
}

export function contactChangedCopy(payload: Record<string, unknown>) {
  const name =
    typeof payload.contactName === 'string' && payload.contactName
      ? payload.contactName
      : 'Someone new';
  return {
    title: `${name} is now your contact`,
    summary: 'You can reach them from Home.',
  };
}

const HANDOVER_WORDS = [
  ['families', 'family', 'families'],
  ['classrooms', 'classroom', 'classrooms'],
  ['requests', 'open support request', 'open support requests'],
] as const;

/** What moved, by kind, for a handover's notice; null for any other. */
function handoverOf(payload: Record<string, unknown>) {
  const moved = payload.handover;
  if (!moved || typeof moved !== 'object') return null;
  return HANDOVER_WORDS.map(([key, one, many]) => {
    const count = Number((moved as Record<string, unknown>)[key]) || 0;
    return { key, count, words: `${count} ${count === 1 ? one : many}` };
  }).filter(({ count }) => count > 0);
}

export function staffAssignmentCopy(payload: Record<string, unknown>) {
  const moved = handoverOf(payload);
  if (moved) {
    const words = moved.map((part) => part.words);
    const last = words.pop() ?? 'new work';
    return {
      title: 'You have taken over someone’s work',
      summary: `Now yours: ${words.length ? `${words.join(', ')} and ${last}` : last}.`,
    };
  }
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
  const moved = handoverOf(payload);
  if (moved) {
    if (moved[0]?.key === 'classrooms') return '/admin/classrooms/mine';
    return moved[0]?.key === 'requests'
      ? '/admin/support?view=mine'
      : '/admin/users/families/mine';
  }
  return typeof payload.learningSpaceId === 'string'
    ? `/admin/classrooms/${payload.learningSpaceId}`
    : '/admin/users/families';
}

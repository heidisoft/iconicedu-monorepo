import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  createSupabaseServiceClient,
  type SupabaseServiceClient,
} from '@iconicedu/api/lib/supabase/service';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import type { ParticipantRowInput } from '@iconicedu/api/modules/schedules/dto';
import { readClassroomPeople } from './classroom-people';
import { PROVISIONING_LEASE_SECONDS } from './classroom-provisioning-policy';

interface MemberSyncClaim {
  orgId: string;
  enrollmentId: string;
  /**
   * Exact text of the claimed timestamp. A JavaScript Date drops Postgres's
   * microseconds, so comparing with one would never match.
   */
  requestedAt: string;
}

export interface MemberSyncPlan {
  add: ParticipantRowInput[];
  removeProfileIds: string[];
}

/**
 * The guardian changes that bring a classroom in line with the family. Only
 * guardians are managed here: the tutor, the learner and anyone staff added in
 * another role are left as they are. A classroom that existed before billing
 * (TASK-041 activation) is only added to: its guardians were chosen by staff,
 * and may include a guardian from another family, so none is removed.
 */
export function planGuardianSync(
  desired: readonly ParticipantRowInput[],
  current: ReadonlyArray<{ profileId: string; kind: string | null }>,
  options: { removeUnlinked: boolean } = { removeUnlinked: true },
): MemberSyncPlan {
  const desiredIds = new Set(desired.map((guardian) => guardian.profileId));
  const currentIds = new Set(current.map((member) => member.profileId));
  return {
    add: desired.filter((guardian) => !currentIds.has(guardian.profileId)),
    removeProfileIds: options.removeUnlinked
      ? current
          .filter(
            (member) => member.kind === 'guardian' && !desiredIds.has(member.profileId),
          )
          .map((member) => member.profileId)
      : [],
  };
}

/**
 * Keeps a booked classroom's guardians in step with the family. A change to
 * `family_links` marks the enrollment (`members_sync_requested_at`); the
 * provisioning dispatch worker then claims it under its own lease and adds
 * newly linked guardians to the classroom, its channel and its schedules, and
 * removes guardians who are no longer linked. Schedule participant changes
 * trigger reminder reconciliation, so a new guardian also gets lesson reminders.
 */
@Injectable()
export class ClassroomMemberSyncService {
  private readonly logger = new Logger(ClassroomMemberSyncService.name);

  constructor(private readonly prisma: PrismaService) {}

  async dispatchDue(input: {
    limit?: number;
    leaseSeconds?: number;
    leaseOwner: string;
  }) {
    const claims = await this.prisma.$queryRaw<MemberSyncClaim[]>`
      select org_id as "orgId", enrollment_id as "enrollmentId",
             requested_at::text as "requestedAt"
        from public.claim_enrollment_member_sync(
          ${input.limit ?? 20}::integer,
          ${input.leaseOwner},
          ${input.leaseSeconds ?? PROVISIONING_LEASE_SECONDS}::integer
        )
    `;
    let synced = 0;
    for (const claim of claims) {
      try {
        await this.sync(claim);
        // Releases the lease, and clears the request only if no newer change
        // arrived while this sync ran.
        await this.prisma.$executeRaw`
          update public.tutoring_enrollments
             set members_sync_lease_owner = null,
                 members_sync_lease_expires_at = null,
                 members_sync_requested_at = case
                   when members_sync_requested_at = ${claim.requestedAt}::timestamptz then null
                   else members_sync_requested_at end
           where org_id = ${claim.orgId}::uuid and id = ${claim.enrollmentId}::uuid
             and members_sync_lease_owner = ${input.leaseOwner}
        `;
        synced += 1;
      } catch (error) {
        // The lease is left to expire, which spaces out the retry.
        this.logger.error(
          `Classroom member sync failed for enrollment ${claim.enrollmentId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    return { claimed: claims.length, synced, failed: claims.length - synced };
  }

  private async sync(claim: MemberSyncClaim) {
    const enrollment = await this.prisma.tutoringEnrollment.findFirstOrThrow({
      where: { orgId: claim.orgId, id: claim.enrollmentId },
    });
    if (!enrollment.classroomId) return;
    const { guardians } = await readClassroomPeople(this.prisma, enrollment);
    const supabase = createSupabaseServiceClient();
    const orgId = enrollment.orgId;
    const learningSpaceId = enrollment.classroomId;
    const [channelIds, scheduleIds, participants] = await Promise.all([
      selectIds(supabase, 'learning_space_channels', 'channel_id', {
        org_id: orgId,
        learning_space_id: learningSpaceId,
      }),
      selectIds(supabase, 'class_schedules', 'id', {
        org_id: orgId,
        source_learning_space_id: learningSpaceId,
      }),
      this.prisma.$queryRaw<Array<{ profileId: string; kind: string | null }>>`
        select participant.profile_id as "profileId", profile.kind::text as kind
          from public.learning_space_participants participant
          join public.profiles profile
            on profile.org_id = participant.org_id and profile.id = participant.profile_id
         where participant.org_id = ${orgId}::uuid
           and participant.learning_space_id = ${learningSpaceId}::uuid
           and participant.deleted_at is null
      `,
    ]);
    const plan = planGuardianSync(guardians, participants, {
      removeUnlinked: enrollment.confirmationMethod !== 'staff_activation',
    });
    if (!plan.add.length && !plan.removeProfileIds.length) return;

    const now = new Date().toISOString();
    const actor = guardians[0]?.profileId ?? enrollment.tutorProfileId;
    const audit = {
      created_at: now,
      created_by: actor,
      updated_at: now,
      updated_by: actor,
    };

    // Added guardians are written fresh, replacing any partial rows they already
    // have (for example a channel membership staff added by hand).
    const replaced = [
      ...plan.removeProfileIds,
      ...plan.add.map((guardian) => guardian.profileId),
    ];
    {
      // Membership rows are removed outright, as the staff classroom editor does.
      await deleteWhere(supabase, 'learning_space_participants', {
        org_id: orgId,
        learning_space_id: [learningSpaceId],
        profile_id: replaced,
      });
      if (channelIds.length)
        await deleteWhere(supabase, 'channel_members', {
          org_id: orgId,
          channel_id: channelIds,
          profile_id: replaced,
        });
      if (scheduleIds.length)
        await deleteWhere(supabase, 'class_schedule_participants', {
          org_id: orgId,
          schedule_id: scheduleIds,
          profile_id: replaced,
        });
    }
    if (plan.add.length) {
      await insertRows(
        supabase,
        'learning_space_participants',
        plan.add.map((guardian) => ({
          id: randomUUID(),
          org_id: orgId,
          learning_space_id: learningSpaceId,
          profile_id: guardian.profileId,
          ...audit,
        })),
      );
      await insertRows(
        supabase,
        'channel_members',
        channelIds.flatMap((channelId) =>
          plan.add.map((guardian) => ({
            id: randomUUID(),
            org_id: orgId,
            channel_id: channelId,
            profile_id: guardian.profileId,
            joined_at: now,
            role_in_channel: null,
            ...audit,
          })),
        ),
      );
      await insertRows(
        supabase,
        'class_schedule_participants',
        scheduleIds.flatMap((scheduleId) =>
          plan.add.map((guardian) => ({
            id: randomUUID(),
            org_id: orgId,
            schedule_id: scheduleId,
            profile_id: guardian.profileId,
            role: 'guardian',
            status: 'accepted',
            display_name: guardian.displayName,
            avatar_url: guardian.avatarUrl ?? null,
            theme_key: guardian.themeKey ?? null,
            ...audit,
          })),
        ),
      );
    }
  }
}

async function selectIds(
  supabase: SupabaseServiceClient,
  table: string,
  column: string,
  match: Record<string, string>,
) {
  let query = supabase.from(table).select(column).is('deleted_at', null);
  for (const [key, value] of Object.entries(match)) query = query.eq(key, value);
  const { data, error } = await query.returns<Array<Record<string, string>>>();
  if (error) throw new Error(`${table} could not be read: ${error.message}`);
  return (data ?? []).map((row) => row[column]!);
}

async function deleteWhere(
  supabase: SupabaseServiceClient,
  table: string,
  match: { org_id: string } & Record<string, string | string[]>,
) {
  let query = supabase.from(table).delete();
  for (const [key, value] of Object.entries(match))
    query = Array.isArray(value) ? query.in(key, value) : query.eq(key, value);
  const { error } = await query;
  if (error) throw new Error(`${table} could not be updated: ${error.message}`);
}

async function insertRows(
  supabase: SupabaseServiceClient,
  table: string,
  rows: Array<Record<string, unknown>>,
) {
  if (!rows.length) return;
  const { error } = await supabase.from(table).insert(rows);
  if (error) throw new Error(`${table} could not be written: ${error.message}`);
}

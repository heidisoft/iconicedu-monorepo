import type { PrismaClient } from '@prisma/client';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ClassScheduleVM } from '@iconicedu/shared-types';
import {
  buildClassSchedulesByIds,
  expandRecurringEvents,
} from '@iconicedu/live-sessions-core';

interface Interval {
  startAt: string;
  endAt: string;
}

interface OccupancyScope {
  orgId: string;
  tutorProfileIds: readonly string[];
  /** Omitted for the tutor's own calendar, which shows only the tutor's occupancy. */
  learnerProfileId?: string;
  from: Date;
  to: Date;
}

/**
 * Schedules that occupy these profiles: ones they take part in, plus availability
 * blocks owned by their accounts (blocks have an owner, not participants).
 */
export async function readOccupyingScheduleIds(
  prisma: Pick<PrismaClient, '$queryRaw'>,
  scope: { orgId: string; profileIds: readonly string[] },
) {
  if (!scope.profileIds.length) return [];
  return prisma.$queryRaw<Array<{ scheduleId: string; profileId: string }>>`
    select participant.schedule_id as "scheduleId", participant.profile_id as "profileId"
      from public.class_schedule_participants participant
      join public.class_schedules schedule
        on schedule.org_id = participant.org_id and schedule.id = participant.schedule_id
       and schedule.deleted_at is null
     where participant.org_id = ${scope.orgId}::uuid
       and participant.profile_id = any(${[...scope.profileIds]}::uuid[])
       and participant.deleted_at is null
    union
    select schedule.id, profile.id
      from public.class_schedules schedule
      join public.accounts account
        on account.org_id = schedule.org_id and account.auth_user_id = schedule.source_owner_user_id
      join public.profiles profile
        on profile.org_id = account.org_id and profile.account_id = account.id
       and profile.deleted_at is null
     where schedule.org_id = ${scope.orgId}::uuid
       and schedule.source_kind = 'availability_block'
       and schedule.deleted_at is null
       and profile.id = any(${[...scope.profileIds]}::uuid[])
  `;
}

/**
 * Everything that makes a time unavailable for these tutors and this learner:
 * their existing schedules and availability blocks, active booking claims and
 * organization closures. Any failed read throws: an unreadable schedule is
 * never treated as free time. Internal read; the caller has already authorized
 * the learner.
 */
export async function readBookingOccupancy(
  prisma: Pick<PrismaClient, '$queryRaw' | 'orgClosure'>,
  supabase: SupabaseClient,
  scope: OccupancyScope,
) {
  const profileIds = [
    ...new Set([
      ...scope.tutorProfileIds,
      ...(scope.learnerProfileId ? [scope.learnerProfileId] : []),
    ]),
  ];
  const participantRows = await readOccupyingScheduleIds(prisma, {
    orgId: scope.orgId,
    profileIds,
  });

  const scheduleIds = [...new Set(participantRows.map((row) => row.scheduleId))];
  const [schedules, closures, claims] = await Promise.all([
    buildClassSchedulesByIds(supabase, scope.orgId, scheduleIds, { strict: true }),
    prisma.orgClosure.findMany({
      where: {
        orgId: scope.orgId,
        cancelledAt: null,
        startsAt: { lt: scope.to },
        endsAt: { gt: scope.from },
      },
      select: { startsAt: true, endsAt: true },
    }),
    prisma.$queryRaw<
      Array<{
        tutorProfileId: string;
        learnerProfileId: string;
        startAt: Date;
        endAt: Date;
      }>
    >`
      select tutor_profile_id as "tutorProfileId", learner_profile_id as "learnerProfileId",
             lower(slot) as "startAt", upper(slot) as "endAt"
        from public.booking_occurrence_claims
       where org_id = ${scope.orgId}::uuid and active
         and (tutor_profile_id = any(${[...scope.tutorProfileIds]}::uuid[])
              or learner_profile_id = ${scope.learnerProfileId ?? null}::uuid)
         and slot && tstzrange(${scope.from}, ${scope.to})
    `,
  ]);

  const participantsBySchedule = new Map<string, Set<string>>();
  for (const row of participantRows) {
    const set = participantsBySchedule.get(row.scheduleId) ?? new Set<string>();
    set.add(row.profileId);
    participantsBySchedule.set(row.scheduleId, set);
  }
  const involves = (schedule: ClassScheduleVM, profileId: string) =>
    participantsBySchedule.get(schedule.ids.id)?.has(profileId) ?? false;

  return {
    closures: closures.map<Interval>((closure) => ({
      startAt: closure.startsAt.toISOString(),
      endAt: closure.endsAt.toISOString(),
    })),
    /** Occupancy that applies to booking this learner with one tutor. */
    forTutor(tutorProfileId: string) {
      return {
        occupiedSchedules: schedules.filter(
          (schedule) =>
            involves(schedule, tutorProfileId) ||
            (!!scope.learnerProfileId && involves(schedule, scope.learnerProfileId)),
        ),
        holdsAndBlocks: [
          // One-off availability blocks (tutor away periods) can span weeks. The
          // occurrence expander only keeps events that start inside its window,
          // so pass them as plain intervals that are always checked for overlap.
          ...schedules
            .filter(
              (schedule) =>
                schedule.source.kind === 'availability_block' &&
                !schedule.recurrence &&
                schedule.status !== 'cancelled' &&
                involves(schedule, tutorProfileId) &&
                Date.parse(schedule.startAt) < scope.to.getTime() &&
                Date.parse(schedule.endAt) > scope.from.getTime(),
            )
            .map<Interval>((schedule) => ({
              startAt: schedule.startAt,
              endAt: schedule.endAt,
            })),
          ...claims
            .filter(
              (claim) =>
                claim.tutorProfileId === tutorProfileId ||
                (!!scope.learnerProfileId &&
                  claim.learnerProfileId === scope.learnerProfileId),
            )
            .map<Interval>((claim) => ({
              startAt: claim.startAt.toISOString(),
              endAt: claim.endAt.toISOString(),
            })),
        ],
      };
    },
    /**
     * The tutor's teaching time in a range, for the weekly commitment: lessons in
     * schedules they teach and lessons held for other families. Availability
     * blocks are time away, not teaching, so they are left out.
     */
    teachingFor(tutorProfileId: string, from: Date, to: Date, timezone: string) {
      const teachingSchedules = schedules.filter(
        (schedule) =>
          schedule.source.kind !== 'availability_block' &&
          involves(schedule, tutorProfileId),
      );
      const lessons = expandRecurringEvents(teachingSchedules, from, to, timezone)
        .filter((event) => event.status !== 'cancelled')
        .map<Interval>((event) => ({ startAt: event.startAt, endAt: event.endAt }));
      const held = claims
        .filter((claim) => claim.tutorProfileId === tutorProfileId)
        .map<Interval>((claim) => ({
          startAt: claim.startAt.toISOString(),
          endAt: claim.endAt.toISOString(),
        }));
      return [...lessons, ...held];
    },
  };
}

import { ConflictException, Injectable } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@prisma/client';
import { expandRecurringEvents } from '@iconicedu/live-sessions-core';
import { LESSON_CHANGE_COPY } from '@iconicedu/shared-types';
import type {
  BookingIntervalVM,
  ClassScheduleVM,
  WeekdayVM,
} from '@iconicedu/shared-types';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { findBookedEnrollment } from './booked-session';

const DAY_MS = 24 * 60 * 60 * 1000;
const VALID_WEEKDAYS = new Set<string>(['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']);

type LockClient = Pick<PrismaClient, '$executeRaw'>;

/**
 * The advisory lock keys every booking writer takes. Hold writers lock the
 * tutor and learner they book; schedule writers lock both roles for every
 * participant, because a schedule does not say which role a profile books in.
 * Keys are sorted so writers that share profiles always lock in the same order.
 */
export function bookingLockKeys(
  orgId: string,
  input: { tutorProfileIds: readonly string[]; learnerProfileIds: readonly string[] },
) {
  return [
    ...new Set([
      ...input.tutorProfileIds.map((id) => `${orgId}:tutor:${id}`),
      ...input.learnerProfileIds.map((id) => `${orgId}:learner:${id}`),
    ]),
  ].sort();
}

export async function takeBookingLocks(tx: LockClient, keys: readonly string[]) {
  for (const key of keys) {
    await tx.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }
}

function overlaps(left: BookingIntervalVM, right: BookingIntervalVM) {
  return (
    Date.parse(left.startAt) < Date.parse(right.endAt) &&
    Date.parse(right.startAt) < Date.parse(left.endAt)
  );
}

export interface ProposedScheduleInput {
  id: string;
  orgId: string;
  startAt: string;
  endAt: string;
  timezone: string | null;
  recurrence?: {
    frequency: string;
    interval?: number | null;
    count?: number | null;
    until?: string | null;
    timezone?: string | null;
    byday?: readonly string[] | null;
    exceptions?: ReadonlyArray<{ occurrenceKey: string }>;
    overrides?: ReadonlyArray<{
      occurrenceKey: string;
      patch: { startAt?: string; endAt?: string } | Record<string, unknown> | null;
    }>;
  } | null;
}

/** A schedule as a writer is about to store it, in the shape the shared expander reads. */
export function proposedSchedule(input: ProposedScheduleInput): ClassScheduleVM {
  const ids = { id: input.id, orgId: input.orgId };
  const recurrence = input.recurrence;
  return {
    ids,
    title: 'Proposed schedule',
    startAt: input.startAt,
    endAt: input.endAt,
    timezone: input.timezone ?? recurrence?.timezone ?? undefined,
    status: 'scheduled',
    visibility: 'private',
    participants: [],
    source: { kind: 'manual', createdByUserId: input.id },
    recurrence: recurrence
      ? {
          ids,
          rule: {
            frequency: recurrence.frequency as 'weekly',
            interval: recurrence.interval ?? undefined,
            count: recurrence.count ?? undefined,
            until: recurrence.until ?? undefined,
            timezone: recurrence.timezone ?? input.timezone ?? undefined,
            byWeekday: recurrence.byday?.filter((day): day is WeekdayVM =>
              VALID_WEEKDAYS.has(day),
            ),
          },
          exceptions: recurrence.exceptions?.map(({ occurrenceKey }) => ({
            occurrenceKey,
          })),
          overrides: recurrence.overrides?.map(({ occurrenceKey, patch }) => ({
            occurrenceKey,
            patch: (patch ?? {}) as { startAt?: string; endAt?: string },
          })),
        }
      : undefined,
    audit: { createdAt: input.startAt, createdBy: input.id },
  };
}

/** Claims that any occurrence of the proposed schedules would overlap. */
export function findClaimConflicts(
  proposed: readonly ClassScheduleVM[],
  claims: readonly BookingIntervalVM[],
): BookingIntervalVM[] {
  if (!proposed.length || !claims.length) return [];
  const from = Math.min(...claims.map((claim) => Date.parse(claim.startAt)));
  const to = Math.max(...claims.map((claim) => Date.parse(claim.endAt)));
  // Pad the start so an occurrence that began the day before and runs into a claim is seen.
  const occurrences = expandRecurringEvents(
    [...proposed],
    new Date(from - 2 * DAY_MS),
    new Date(to),
    'UTC',
  ).filter((event) => event.status !== 'cancelled');
  return claims.filter((claim) =>
    occurrences.some((occurrence) => overlaps(occurrence, claim)),
  );
}

export async function readActiveClaims(
  tx: Pick<PrismaClient, '$queryRaw'>,
  input: {
    orgId: string;
    profileIds: readonly string[];
    ignoreHoldIds: readonly string[];
  },
) {
  // A proposed extra lesson (ADR-032) claims time without a hold: `hold_id` is null,
  // and `not (null = any(...))` would drop it, so it is kept explicitly.
  const rows = await tx.$queryRaw<
    Array<{ holdId: string | null; startAt: Date; endAt: Date }>
  >`
    select hold_id as "holdId", lower(slot) as "startAt", upper(slot) as "endAt"
      from public.booking_occurrence_claims
     where org_id = ${input.orgId}::uuid and active
       and upper(slot) > now()
       and (tutor_profile_id = any(${[...input.profileIds]}::uuid[])
            or learner_profile_id = any(${[...input.profileIds]}::uuid[]))
       and (hold_id is null or not (hold_id = any(${[...input.ignoreHoldIds]}::uuid[])))
  `;
  return rows.map((row) => ({
    holdId: row.holdId,
    startAt: row.startAt.toISOString(),
    endAt: row.endAt.toISOString(),
  }));
}

export interface GuardedScheduleWrite<T> {
  orgId: string;
  /** Tutors and learners the written schedules occupy. */
  profileIds: readonly string[];
  /** The schedules as they will be after the write; only new or moved time needs listing. */
  proposed: readonly ClassScheduleVM[];
  /** Claims the write is allowed to cover, such as the hold it provisions. */
  ignoreHoldIds?: readonly string[];
  write: (tx: Prisma.TransactionClient) => Promise<T>;
}

/**
 * The conflict rule every schedule writer shares with the booking hold writer.
 * It takes the same per-tutor and per-learner locks, refuses a schedule that
 * would overlap an active booking claim, and keeps the locks until the write
 * finishes, so a hold being created at the same moment either sees the new
 * schedule or wins first and makes this write fail.
 */
@Injectable()
export class BookingConflictGuard {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * A booked lesson is cancelled as the family or the tutor, which decides whether
   * the family is charged. Taking it off the calendar alone would skip that.
   */
  async refuseBookedSession(orgId: string, scheduleId: string) {
    if (await findBookedEnrollment(this.prisma, orgId, scheduleId))
      throw new ConflictException({
        code: 'booked_session',
        message:
          'This is a booked lesson. Say whether the family or the tutor cancelled.',
      });
  }

  /**
   * The family's lesson credit is set aside for each lesson by its original start.
   * Moving the weekly time on the calendar alone would leave it on lessons that no
   * longer exist; the classroom change in Billing moves it along.
   */
  async refuseBookedSeries(orgId: string, scheduleId: string) {
    if (await findBookedEnrollment(this.prisma, orgId, scheduleId))
      throw new ConflictException({
        code: 'booked_series',
        message: LESSON_CHANGE_COPY.staffBookedSeries,
      });
  }

  /** As above, for the classroom editor, which saves all of a classroom's schedules. */
  async refuseBookedClassroom(orgId: string, learningSpaceId: string) {
    const booked = await this.prisma.tutoringEnrollment.findFirst({
      where: {
        orgId,
        classroomId: learningSpaceId,
        status: { in: ['active', 'paused'] },
      },
      select: { id: true },
    });
    if (booked)
      throw new ConflictException({
        code: 'booked_series',
        message: LESSON_CHANGE_COPY.editorBookedClass,
      });
  }

  async runScheduleWrite<T>(input: GuardedScheduleWrite<T>): Promise<T> {
    const profileIds = [...new Set(input.profileIds.filter(Boolean))];
    return this.prisma.$transaction(
      async (tx) => {
        await takeBookingLocks(
          tx,
          bookingLockKeys(input.orgId, {
            tutorProfileIds: profileIds,
            learnerProfileIds: profileIds,
          }),
        );
        if (profileIds.length) {
          await tx.$queryRaw`select public.expire_booking_holds(${input.orgId}::uuid)`;
          const claims = await readActiveClaims(tx, {
            orgId: input.orgId,
            profileIds,
            ignoreHoldIds: input.ignoreHoldIds ?? [],
          });
          const conflicts = findClaimConflicts(input.proposed, claims);
          if (conflicts.length) {
            throw new ConflictException({
              code: 'booking_conflict',
              message:
                'This time is held or booked for the tutor or learner. Choose another time.',
              conflicts: conflicts.slice(0, 5).map(({ startAt, endAt }) => ({
                startAt,
                endAt,
              })),
            });
          }
        }
        return input.write(tx);
      },
      // The write runs on other connections while these locks are held.
      { timeout: 60_000, maxWait: 10_000 },
    );
  }
}

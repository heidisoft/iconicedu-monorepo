import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { getLocalDate, isValidTimezone } from '@iconicedu/utils';
import { expandRecurringEvents } from '@iconicedu/live-sessions-core';
import {
  LESSON_CHANGE_COPY,
  type LessonChangeRole,
  type TutoringPaymentOption,
} from '@iconicedu/shared-types';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import {
  findOccurrenceByKey,
  listScheduledOccurrences,
  type OccurrenceLister,
  type ScheduledOccurrence,
} from '@iconicedu/api/modules/billing/lesson-charge.reader';
import { readBookingOccupancy } from './booking-occupancy-reader';
import { conflictsOf, type Interval } from './lesson-change-policy';
import { parseAvailability } from './tutor-availability-reader';

const DAY_MS = 24 * 60 * 60_000;

type Db = Pick<PrismaClient, '$queryRaw'>;

/** A booked classroom as staff lesson and classroom changes read it. */
export interface ClassroomContext {
  enrollmentId: string;
  orgId: string;
  status: string;
  classroomId: string;
  classroomTitle: string | null;
  learnerProfileId: string;
  tutorProfileId: string;
  subjectId: string;
  /** ADR-043: the grade and hourly price the class was booked at. */
  gradeId: string | null;
  agreedHourlyMinor: number | null;
  familyId: string;
  booked: TutoringPaymentOption;
  /** The currency the class bills in now, and its account (ADR-035). */
  currency: string;
  /** The hold's currency: lessons before any currency change bill in it. */
  bookedCurrency: string;
  timezone: string;
  policySnapshot: Record<string, unknown>;
  billingAccountId: string | null;
  scheduleIds: string[];
  /** The class is held for several students, so one of them being away leaves the calendar alone (ADR-042 §4). */
  group: boolean;
  /** Another student is in the class: one family or tutor can't move everyone's lesson. */
  shared: boolean;
  /** Who changes this class's lessons, per role, when it isn't them: null when they may (ADR-042 §5). */
  lessonChangeLock: Record<LessonChangeRole, LessonChangeLock | null>;
}

export type LessonChangeLock = 'group_class' | 'academy';

export async function readClassroomContext(
  db: Db,
  orgId: string,
  enrollmentId: string,
  familyId?: string,
): Promise<ClassroomContext> {
  const [row] = await db.$queryRaw<
    Array<
      Omit<ClassroomContext, 'timezone' | 'scheduleIds' | 'lessonChangeLock'> & {
        timezone: string | null;
        familiesOff: boolean;
        tutorsOff: boolean;
      }
    >
  >`
    select enrollment.id as "enrollmentId", enrollment.org_id as "orgId", enrollment.status,
           enrollment.classroom_id as "classroomId",
           space.title as "classroomTitle",
           enrollment.learner_profile_id as "learnerProfileId",
           enrollment.tutor_profile_id as "tutorProfileId", enrollment.subject_id as "subjectId",
           enrollment.grade_id as "gradeId", enrollment.agreed_hourly_minor as "agreedHourlyMinor",
           enrollment.billing_family_id as "familyId", enrollment.payment_option as booked,
           enrollment.billing_currency as currency, hold.currency as "bookedCurrency",
           enrollment.policy_snapshot ->> 'billingTimezone' as timezone,
           enrollment.policy_snapshot as "policySnapshot", account.id as "billingAccountId",
           (space.kind <> 'one_on_one' or classmates.billed) as "group",
           (classmates.billed or classmates.enrolled) as shared,
           not public.lesson_self_service_for(enrollment.org_id, 'families') as "familiesOff",
           not public.lesson_self_service_for(enrollment.org_id, 'tutors') as "tutorsOff"
      from public.tutoring_enrollments enrollment
      join public.booking_holds hold
        on hold.org_id = enrollment.org_id and hold.id = enrollment.hold_id
      left join public.learning_spaces space
        on space.org_id = enrollment.org_id and space.id = enrollment.classroom_id
      left join public.family_billing_accounts account
        on account.org_id = enrollment.org_id
       and account.family_id = enrollment.billing_family_id
       and account.currency = enrollment.billing_currency
      cross join lateral (
        select exists (
                 select 1 from public.tutoring_enrollments other
                  where other.org_id = enrollment.org_id
                    and other.classroom_id = enrollment.classroom_id
                    and other.learner_profile_id <> enrollment.learner_profile_id
                    and other.status in ('active', 'paused')) as billed,
               exists (
                 select 1 from public.learning_space_participants participant
                   join public.profiles profile
                     on profile.org_id = participant.org_id and profile.id = participant.profile_id
                  where participant.org_id = enrollment.org_id
                    and participant.learning_space_id = enrollment.classroom_id
                    and participant.deleted_at is null and profile.deleted_at is null
                    and profile.kind = 'child'
                    and profile.id <> enrollment.learner_profile_id) as enrolled
      ) classmates
     where enrollment.org_id = ${orgId}::uuid and enrollment.id = ${enrollmentId}::uuid
       and (${familyId ?? null}::uuid is null or enrollment.billing_family_id = ${familyId ?? null}::uuid)
       and enrollment.classroom_id is not null
  `;
  if (!row) throw new NotFoundException('Classroom booking not found');
  const schedules = await db.$queryRaw<Array<{ id: string }>>`
    select id from public.class_schedules
     where org_id = ${orgId}::uuid and source_kind = 'class_session' and deleted_at is null
       and source_learning_space_id = ${row.classroomId}::uuid
     order by start_at
  `;
  const { familiesOff, tutorsOff, ...rest } = row;
  const lock = (off: boolean): LessonChangeLock | null =>
    row.shared ? 'group_class' : off ? 'academy' : null;
  return {
    ...rest,
    timezone: row.timezone ?? 'UTC',
    scheduleIds: schedules.map((schedule) => schedule.id),
    lessonChangeLock: { family: lock(familiesOff), tutor: lock(tutorsOff) },
  };
}

/** Refuses a family or tutor changing a lesson themselves when the academy does it. */
export function requireLessonSelfService(
  context: Pick<ClassroomContext, 'lessonChangeLock'>,
  role: LessonChangeRole,
) {
  const lock = context.lessonChangeLock[role];
  if (lock)
    throw new ForbiddenException({
      code: `lesson_changes_${lock}`,
      message:
        lock === 'group_class'
          ? LESSON_CHANGE_COPY.groupClass
          : LESSON_CHANGE_COPY.academyHandles(false, false),
    });
}

/** The other students' bookings of the same class; staff changes reach them too (ADR-042 §4). */
export async function readClassmateContexts(
  db: Db,
  context: Pick<ClassroomContext, 'orgId' | 'classroomId' | 'enrollmentId' | 'group'>,
): Promise<ClassroomContext[]> {
  if (!context.group) return [];
  const others = await db.$queryRaw<Array<{ id: string }>>`
    select id from public.tutoring_enrollments
     where org_id = ${context.orgId}::uuid and classroom_id = ${context.classroomId}::uuid
       and id <> ${context.enrollmentId}::uuid and status in ('active', 'paused')
     order by created_at, id
  `;
  const contexts: ClassroomContext[] = [];
  for (const { id } of others)
    contexts.push(await readClassroomContext(db, context.orgId, id));
  return contexts;
}

/** A classmate's own operation key for a change staff made once for the class. */
export function classmateKey(
  operationKey: string,
  booking: Pick<ClassroomContext, 'enrollmentId'>,
) {
  // The database keeps keys to 200 characters.
  return `${operationKey.slice(0, 160)}:${booking.enrollmentId}`;
}

/** The local calendar date of an instant in the billing timezone. */
export function localDateOf(instant: Date, timezone: string) {
  const iso = instant.toISOString();
  return getLocalDate(iso, timezone) ?? iso.slice(0, 10);
}

/** Finds one scheduled (not cancelled) lesson of the classroom by its key. */
export async function findClassroomOccurrence(
  context: ClassroomContext,
  occurrenceKey: Date,
  listOccurrences: OccurrenceLister = listScheduledOccurrences,
): Promise<ScheduledOccurrence | null> {
  return findOccurrenceByKey(
    listOccurrences,
    context.orgId,
    context.scheduleIds,
    occurrenceKey,
  );
}

/** Credit reserved per lesson of the classroom from an instant on, in its family account. */
export async function readReservationsFrom(
  db: Db,
  context: Pick<ClassroomContext, 'orgId' | 'enrollmentId'>,
  billingAccountId: string | null,
  from: Date,
): Promise<Array<{ occurrenceKey: Date; reservedMinor: number }>> {
  if (!billingAccountId) return [];
  const rows = await db.$queryRaw<Array<{ occurrenceKey: Date; reserved: bigint }>>`
    select posting.occurrence_key as "occurrenceKey", sum(line.amount)::bigint as reserved
      from public.billing_ledger_postings posting
      join public.billing_ledger_lines line on line.posting_id = posting.id
     where posting.org_id = ${context.orgId}::uuid
       and posting.billing_account_id = ${billingAccountId}::uuid
       and posting.enrollment_id = ${context.enrollmentId}::uuid
       and posting.occurrence_key >= ${from}::timestamptz
       and line.bucket in ('paid_reserved', 'promo_reserved')
     group by posting.occurrence_key
    having sum(line.amount) > 0
     order by posting.occurrence_key
  `;
  return rows.map((row) => ({
    occurrenceKey: row.occurrenceKey,
    reservedMinor: Number(row.reserved),
  }));
}

/**
 * The proposed lessons that clash with the tutor's or learner's other
 * schedules, availability blocks, booking holds or organization closures
 * (the same occupancy booking reads). The classroom's own schedules are left
 * out: the change replaces them. `moving` leaves out a single lesson instead.
 */
export async function findOccupancyConflicts(
  prisma: Parameters<typeof readBookingOccupancy>[0],
  input: {
    orgId: string;
    tutorProfileId: string;
    learnerProfileId: string;
    classroomScheduleIds: readonly string[];
    proposed: readonly Interval[];
    /** The one lesson being moved: its own time is free to overlap. */
    moving?: { scheduleId: string; startAt: Date };
  },
): Promise<Interval[]> {
  if (!input.proposed.length) return [];
  const from = new Date(Math.min(...input.proposed.map((p) => Date.parse(p.startAt))));
  const to = new Date(Math.max(...input.proposed.map((p) => Date.parse(p.endAt))));
  const occupancy = await readBookingOccupancy(prisma, createSupabaseServiceClient(), {
    orgId: input.orgId,
    tutorProfileIds: [input.tutorProfileId],
    learnerProfileId: input.learnerProfileId,
    from: new Date(from.getTime() - DAY_MS),
    to,
  });
  const view = occupancy.forTutor(input.tutorProfileId);
  const own = new Set(input.classroomScheduleIds);
  const { moving } = input;
  const scheduled = expandRecurringEvents(
    view.occupiedSchedules.filter((schedule) => !own.has(schedule.ids.id)),
    new Date(from.getTime() - DAY_MS),
    to,
    'UTC',
  )
    .filter(
      (event) =>
        event.status !== 'cancelled' &&
        // Expanded lessons are named `<schedule id>__<original start>`.
        !(
          moving &&
          event.ids.id.split('__')[0] === moving.scheduleId &&
          Date.parse(event.startAt) === moving.startAt.getTime()
        ),
    )
    .map((event) => ({ startAt: event.startAt, endAt: event.endAt }));
  return conflictsOf(input.proposed, [
    ...scheduled,
    ...view.holdsAndBlocks,
    ...occupancy.closures,
  ]);
}

/** The tutor's published weekly hours for one-to-one classes; null when they have none to book. */
export async function readTutorWeeklyHours(
  db: Db,
  context: Pick<ClassroomContext, 'orgId' | 'tutorProfileId'>,
) {
  const [tutor] = await db.$queryRaw<Array<{ timezone: string; availability: unknown }>>`
    select profile.timezone, availability.availability
      from public.educator_availabilities availability
      join public.profiles profile on profile.org_id = availability.org_id
        and profile.id = availability.profile_id
      join public.accounts account on account.org_id = profile.org_id
        and account.id = profile.account_id
     where availability.org_id = ${context.orgId}::uuid
       and availability.profile_id = ${context.tutorProfileId}::uuid
       and availability.deleted_at is null and 'one-one' = any(availability.class_types)
       and profile.deleted_at is null and account.deleted_at is null and account.status = 'active'
  `;
  const availability = parseAvailability(tutor?.availability);
  if (!tutor || !availability || !isValidTimezone(tutor.timezone)) return null;
  return { timezone: tutor.timezone, availability };
}

import { BadRequestException } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@prisma/client';
import { subjectKeySql } from '@iconicedu/api/lib/subjects/subject-key-sql';

type RateBoundsReader = Pick<PrismaClient['tutoringRateBound'], 'findFirst'>;

/**
 * The subject an enrolled classroom teaches today: the latest subject change in
 * effect, else the booked subject. Expects an `enrollment` row in scope.
 */
export const TAUGHT_SUBJECT_SQL = Prisma.sql`coalesce((
  select change.subject_id from public.tutoring_enrollment_changes change
   where change.org_id = enrollment.org_id and change.enrollment_id = enrollment.id
     and change.kind = 'subject' and change.subject_id is not null
     and change.effective_from <= current_date
   order by change.effective_from desc, change.created_at desc
   limit 1
), enrollment.subject_id)`;

/** The classroom's tutor today: the latest tutor change in effect, else the enrolled tutor. */
export const CURRENT_TUTOR_SQL = Prisma.sql`coalesce((
  select change.tutor_profile_id from public.tutoring_enrollment_changes change
   where change.org_id = enrollment.org_id and change.enrollment_id = enrollment.id
     and change.kind = 'tutor' and change.tutor_profile_id is not null
     and change.effective_from <= current_date
   order by change.effective_from desc, change.created_at desc
   limit 1
), enrollment.tutor_profile_id)`;

/** The subject whose rate policy covers a classroom; null when it is not in the catalog. */
export async function readClassroomSubjectId(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  orgId: string,
  classroomId: string,
): Promise<string | null> {
  const [row] = await db.$queryRaw<Array<{ subjectId: string | null }>>`
    select coalesce(
      (select ${TAUGHT_SUBJECT_SQL}
         from public.tutoring_enrollments enrollment
        where enrollment.org_id = space.org_id and enrollment.classroom_id = space.id
        order by enrollment.status = 'withdrawn'
        limit 1),
      (select catalog.id from public.org_subject_catalog catalog
        where catalog.org_id = space.org_id and catalog.deleted_at is null
          and catalog.subject_key = ${subjectKeySql('space.subject')}
        limit 1)
    ) as "subjectId"
      from public.learning_spaces space
     where space.org_id = ${orgId}::uuid and space.id = ${classroomId}::uuid
  `;
  return row?.subjectId ?? null;
}

interface RateRange {
  /** Null for the academy's range, which is per hour; a subject's is per base lesson. */
  subjectId: string | null;
  minimum: number;
  maximum: number;
}

/** The range in force for a subject's rates: its own, else the academy's (ADR-043 §2). */
export async function readTutorRateRange(
  reader: RateBoundsReader,
  input: {
    orgId: string;
    subjectId: string | null;
    currency: string;
    effectiveFrom: Date;
  },
) {
  const read = (subjectId: string | null) =>
    reader.findFirst({
      where: {
        orgId: input.orgId,
        subjectId,
        currency: input.currency,
        effectiveFrom: { lte: input.effectiveFrom },
      },
      orderBy: { effectiveFrom: 'desc' },
      select: {
        subjectId: true,
        minimum: true,
        maximum: true,
        allowTutorSubmission: true,
        requireStaffApproval: true,
      },
    });
  return input.subjectId
    ? ((await read(input.subjectId)) ?? (await read(null)))
    : await read(null);
}

/** The lesson length a subject's rates are stored for: its offering's, else the academy's. */
export async function readSubjectBaseMinutes(
  db: Pick<Prisma.TransactionClient, 'tutoringClassOffering'>,
  orgId: string,
  subjectId: string | null,
  date: Date,
) {
  const offering = await db.tutoringClassOffering.findFirst({
    where: {
      orgId,
      effectiveFrom: { lte: date },
      OR: [{ subjectId: null }, ...(subjectId ? [{ subjectId }] : [])],
    },
    orderBy: [{ subjectId: { sort: 'asc', nulls: 'last' } }, { effectiveFrom: 'desc' }],
    select: { baseMinutes: true },
  });
  return offering?.baseMinutes ?? 60;
}

/** A range as people read it: per hour, whatever a subject's lesson length. */
export function rangePerHour(range: RateRange, baseMinutes: number) {
  const hourly = (amount: number) =>
    range.subjectId ? Math.round((amount * 60) / baseMinutes) : amount;
  return { minimumMinor: hourly(range.minimum), maximumMinor: hourly(range.maximum) };
}

/** A range typed per hour, as it is stored: a subject's for its lesson length. */
export function storedRange(range: RateRange, baseMinutes: number) {
  const stored = (amount: number) =>
    range.subjectId ? Math.round((amount * baseMinutes) / 60) : amount;
  return { minimum: stored(range.minimum), maximum: stored(range.maximum) };
}

/** A range for one base lesson, as rates are stored. */
export function rangePerLesson(range: RateRange, baseMinutes: number) {
  const lesson = (amount: number) =>
    range.subjectId ? amount : Math.round((amount * baseMinutes) / 60);
  return { minimumMinor: lesson(range.minimum), maximumMinor: lesson(range.maximum) };
}

/**
 * Refuses a rate outside the policy in force on its start date, and returns
 * that policy; null means there is none. The subject is required so no caller
 * skips its policy by leaving it out.
 */
export async function assertTutorRateWithinBounds(
  reader: RateBoundsReader,
  rate: {
    orgId: string;
    subjectId: string | null;
    currency: string;
    effectiveFrom: Date;
    /** For a lesson of `baseMinutes`, as rates are stored. */
    amount: number;
    baseMinutes?: number;
  },
) {
  const bounds = await readTutorRateRange(reader, rate);
  if (!bounds) return null;
  const range = rangePerLesson(bounds, rate.baseMinutes ?? 60);
  if (rate.amount < range.minimumMinor || rate.amount > range.maximumMinor)
    throw new BadRequestException('Tutor rate is outside the configured bounds');
  return bounds;
}

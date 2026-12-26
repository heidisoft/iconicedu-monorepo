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

/**
 * Refuses a rate outside the policy in force on its start date, and returns
 * that policy. The subject is required so no caller skips its policy by
 * leaving it out; null means there is none, which leaves only an
 * organization-wide range published before ranges were per subject.
 */
export async function assertTutorRateWithinBounds(
  reader: RateBoundsReader,
  rate: {
    orgId: string;
    subjectId: string | null;
    currency: string;
    effectiveFrom: Date;
    amount: number;
  },
) {
  const read = (subjectId: string | null) =>
    reader.findFirst({
      where: {
        orgId: rate.orgId,
        subjectId,
        currency: rate.currency,
        effectiveFrom: { lte: rate.effectiveFrom },
      },
      orderBy: { effectiveFrom: 'desc' },
      select: {
        minimum: true,
        maximum: true,
        allowTutorSubmission: true,
        requireStaffApproval: true,
      },
    });
  const bounds = rate.subjectId
    ? ((await read(rate.subjectId)) ?? (await read(null)))
    : await read(null);
  if (bounds && (rate.amount < bounds.minimum || rate.amount > bounds.maximum)) {
    throw new BadRequestException('Tutor rate is outside the configured bounds');
  }
  return bounds;
}

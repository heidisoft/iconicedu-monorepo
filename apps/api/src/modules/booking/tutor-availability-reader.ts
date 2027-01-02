import { Prisma, type PrismaClient } from '@prisma/client';
import { DAY_KEYS, type DayAvailability } from '@iconicedu/shared-types';
import { isValidTimezone } from '@iconicedu/utils';
import { subjectKeySql } from '@iconicedu/api/lib/subjects/subject-key-sql';

interface AvailabilityScope {
  orgId: string;
  subjectId: string;
  gradeId: string;
  tutorProfileId?: string;
  afterTutorProfileId?: string;
}

interface AvailabilityRow {
  tutorProfileId: string;
  tutorDisplayName: string;
  timezone: string;
  availability: unknown;
  /** Hours a week the tutor said they can teach; 0 means not set. */
  weeklyCommitmentHours: number | null;
}

const PAGE_SIZE = 50;

export function parseAvailability(value: unknown): DayAvailability | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const availability = {} as DayAvailability;
  for (const day of DAY_KEYS) {
    const hours = source[day];
    availability[day] = Array.isArray(hours)
      ? [
          ...new Set(
            hours.filter(
              (hour): hour is number =>
                typeof hour === 'number' &&
                Number.isInteger(hour) &&
                hour >= 0 &&
                hour < 24,
            ),
          ),
        ].sort((a, b) => a - b)
      : [];
  }
  return DAY_KEYS.some((day) => availability[day].length) ? availability : null;
}

/** Internal read. The caller verifies the learner and derives the grade before searching. */
export async function readTutorAvailability(
  prisma: Pick<PrismaClient, '$queryRaw'>,
  scope: AvailabilityScope,
) {
  const tutorFilter = scope.tutorProfileId
    ? Prisma.sql`and profile.id = ${scope.tutorProfileId}::uuid`
    : Prisma.empty;
  const cursorFilter = scope.afterTutorProfileId
    ? Prisma.sql`and profile.id > ${scope.afterTutorProfileId}::uuid`
    : Prisma.empty;
  const rows = await prisma.$queryRaw<AvailabilityRow[]>`
    select profile.id as "tutorProfileId", profile.display_name as "tutorDisplayName",
           profile.timezone, availability.availability,
           availability.weekly_commitment as "weeklyCommitmentHours"
    from public.org_subject_catalog subject
    join public.educator_profile_subjects qualification
      on qualification.org_id = subject.org_id
     and ${subjectKeySql('qualification.subject')} = subject.subject_key
     and qualification.deleted_at is null
    join public.educator_profiles tutor on tutor.org_id = qualification.org_id
      and tutor.profile_id = qualification.profile_id and tutor.deleted_at is null
    join public.profiles profile on profile.org_id = tutor.org_id and profile.id = tutor.profile_id
      and profile.kind = 'educator' and profile.deleted_at is null
    join public.accounts account on account.org_id = profile.org_id and account.id = profile.account_id
      and account.status = 'active' and account.deleted_at is null
    join public.educator_availabilities availability on availability.org_id = tutor.org_id
      and availability.profile_id = tutor.profile_id and availability.deleted_at is null
      and 'one-one' = any(availability.class_types)
    where subject.org_id = ${scope.orgId}::uuid and subject.id = ${scope.subjectId}::uuid
      and subject.is_active and subject.deleted_at is null
      and exists (
        select 1 from public.educator_profile_grade_levels grade
        where grade.org_id = tutor.org_id and grade.profile_id = tutor.profile_id
          and grade.grade_id = ${scope.gradeId} and grade.deleted_at is null
      )
      ${tutorFilter}
      ${cursorFilter}
    group by profile.id, availability.profile_id
    order by profile.id
    limit ${PAGE_SIZE + 1}
  `;

  const page = rows.slice(0, PAGE_SIZE);
  const tutors = page.flatMap((row) => {
    const availability = parseAvailability(row.availability);
    return availability && isValidTimezone(row.timezone)
      ? [{ ...row, availability }]
      : [];
  });
  return {
    tutors,
    nextTutorProfileId:
      rows.length > PAGE_SIZE ? page[PAGE_SIZE - 1]!.tutorProfileId : null,
  };
}

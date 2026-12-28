import type { PrismaClient } from '@prisma/client';
import { subjectKeySql } from '@iconicedu/api/lib/subjects/subject-key-sql';

/**
 * The active catalog subjects a tutor teaches, with the lesson length each
 * hourly rate is scaled to (the subject's offering, else the academy's).
 */
export async function readTeachingSubjects(
  db: Pick<PrismaClient, '$queryRaw'>,
  orgId: string,
  tutorProfileId: string,
  onDate: Date,
) {
  return db.$queryRaw<
    Array<{ subjectId: string; subject: string; baseMinutes: number | null }>
  >`
    select subject.id as "subjectId", subject.subject,
           coalesce(
             (select offering.base_minutes from public.tutoring_class_offerings offering
               where offering.org_id = subject.org_id and offering.subject_id = subject.id
                 and offering.effective_from <= ${onDate}::date
               order by offering.effective_from desc limit 1),
             (select offering.base_minutes from public.tutoring_class_offerings offering
               where offering.org_id = subject.org_id and offering.subject_id is null
                 and offering.effective_from <= ${onDate}::date
               order by offering.effective_from desc limit 1)
           ) as "baseMinutes"
      from public.org_subject_catalog subject
     where subject.org_id = ${orgId}::uuid and subject.is_active
       and subject.deleted_at is null
       and exists (
         select 1 from public.educator_profile_subjects qualification
          where qualification.org_id = subject.org_id
            and qualification.profile_id = ${tutorProfileId}::uuid
            and qualification.deleted_at is null
            and ${subjectKeySql('qualification.subject')} = subject.subject_key)
     order by subject.subject
  `;
}

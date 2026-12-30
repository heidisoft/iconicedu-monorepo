import { Prisma, type PrismaClient } from '@prisma/client';

/**
 * Whose answers about a session count for one enrolled student's lesson (ADR-044):
 * the student, their own parents, and the tutor. One answer is enough, so a parent's
 * "complete" releases the lesson. In a group class a parent speaks only for their child.
 */

/** For a query joining `completion` (session completions) to `enrollment`. */
export const ANSWERS_THIS_LESSON = Prisma.sql`(
  completion.profile_id in (enrollment.learner_profile_id, enrollment.tutor_profile_id)
  -- TASK-016: a tutor who took the classroom over from a date.
  or exists (
    select 1 from public.tutoring_enrollment_changes change
     where change.org_id = enrollment.org_id and change.enrollment_id = enrollment.id
       and change.kind = 'tutor' and change.tutor_profile_id = completion.profile_id)
  or exists (
    select 1 from public.profiles learner
      join public.family_links link
        on link.org_id = learner.org_id and link.child_account_id = learner.account_id
       and link.deleted_at is null
      join public.profiles guardian
        on guardian.org_id = link.org_id and guardian.account_id = link.guardian_account_id
       and guardian.kind = 'guardian' and guardian.deleted_at is null
     where learner.org_id = enrollment.org_id and learner.id = enrollment.learner_profile_id
       and guardian.id = completion.profile_id)
)`;

/** The parents linked to a student. */
export async function guardianProfileIdsOf(
  prisma: Pick<PrismaClient, '$queryRaw'>,
  orgId: string,
  learnerProfileId: string,
): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    select distinct guardian.id
      from public.profiles learner
      join public.family_links link
        on link.org_id = learner.org_id and link.child_account_id = learner.account_id
       and link.deleted_at is null
      join public.profiles guardian
        on guardian.org_id = link.org_id and guardian.account_id = link.guardian_account_id
       and guardian.kind = 'guardian' and guardian.deleted_at is null
     where learner.org_id = ${orgId}::uuid and learner.id = ${learnerProfileId}::uuid
  `;
  return rows.map((row) => row.id);
}

type AttendanceAnswer = {
  outcome: string;
  absentEnrollmentIds: readonly string[];
  verifiedMinutes: number | null;
  withdrawn: boolean;
};

/**
 * Whether attendance staff's answer keeps this student's lesson waiting for billing staff.
 * When only classmates missed a full lesson, the others' lessons go ahead.
 */
export function holdsLesson(answer: AttendanceAnswer, enrollmentId: string) {
  if (answer.withdrawn) return false;
  const onlyClassmatesMissed =
    answer.outcome === 'completed' &&
    answer.verifiedMinutes === null &&
    answer.absentEnrollmentIds.length > 0 &&
    !answer.absentEnrollmentIds.includes(enrollmentId);
  return !onlyClassmatesMissed;
}

import { Prisma, type PrismaClient } from '@prisma/client';
import { ANSWERS_THIS_LESSON } from './lesson-answers';

/**
 * Every lesson with something billing must read, as the CTEs `inputs` and `latest`:
 * answers since billing started, staff decisions, attendance staff's answers and lesson
 * changes. The sweep and the wait before a bill (ADR-045 §5) share it, so they always
 * agree on what is still to be charged.
 */
export function lessonInputs(
  only: (enrollmentId: Prisma.Sql) => Prisma.Sql = () => Prisma.sql`true`,
) {
  return Prisma.sql`inputs as (
    select enrollment.org_id as "orgId", enrollment.id as "enrollmentId",
           schedule.id as "scheduleId", completion.occurrence_key as "occurrenceKey",
           max(completion.updated_at) as changed_at,
           bool_or(completion.status <> 'pending') as answered
      from public.class_session_completions completion
      join public.class_schedules schedule
        on schedule.org_id = completion.org_id and schedule.id = completion.schedule_id
      join public.tutoring_enrollments enrollment
        on enrollment.org_id = schedule.org_id
       and enrollment.classroom_id = schedule.source_learning_space_id
     where completion.deleted_at is null
       and schedule.deleted_at is null
       and schedule.source_kind = 'class_session'
       and enrollment.provisioning_status = 'provisioned'
       and ${ANSWERS_THIS_LESSON}
       and ${only(Prisma.sql`enrollment.id`)}
       -- Never charge lessons from before billing started (plan §1.2); the exact
       -- billing-date check happens per lesson in the billing timezone.
       and completion.occurrence_key >= enrollment.billing_start_date - interval '1 day'
     group by 1, 2, 3, 4
    union all
    select resolution.org_id, resolution.enrollment_id, state.schedule_id,
           resolution.occurrence_key, 
           max(greatest(resolution.created_at, resolution.undone_at)), true
      from public.lesson_billing_resolutions resolution
      join public.lesson_billing_states state
        on state.org_id = resolution.org_id
       and state.enrollment_id = resolution.enrollment_id
       and state.occurrence_key = resolution.occurrence_key
     where ${only(Prisma.sql`resolution.enrollment_id`)}
     group by 1, 2, 3, 4
    union all
    -- ADR-044: attendance staff's answer holds the lesson until billing staff decide.
    select proposal.org_id, enrollment.id, proposal.schedule_id,
           proposal.occurrence_key, max(proposal.created_at), true
      from public.session_attendance_proposals proposal
      join public.class_schedules schedule
        on schedule.org_id = proposal.org_id and schedule.id = proposal.schedule_id
      join public.tutoring_enrollments enrollment
        on enrollment.org_id = schedule.org_id
       and enrollment.classroom_id = schedule.source_learning_space_id
     where schedule.deleted_at is null and schedule.source_kind = 'class_session'
       and enrollment.provisioning_status = 'provisioned'
       and ${only(Prisma.sql`enrollment.id`)}
       and proposal.occurrence_key >= enrollment.billing_start_date - interval '1 day'
     group by 1, 2, 3, 4
    union all
    -- TASK-014: staff cancellations and make-ups change a lesson's outcome.
    select change.org_id, change.enrollment_id, change.schedule_id,
           change.occurrence_key, max(change.created_at), true
      from public.tutoring_lesson_changes change
     where ${only(Prisma.sql`change.enrollment_id`)}
     group by 1, 2, 3, 4
  ), latest as (
    select "orgId", "enrollmentId", "scheduleId", "occurrenceKey",
           max(changed_at) as changed_at, bool_or(answered) as answered
      from inputs group by 1, 2, 3, 4
  )`;
}

/**
 * ADR-045 §5: families with a past lesson the sweep has not charged yet. A bill or top-up
 * made now would miss it, or take the credit meant for it. A lesson that failed to post
 * doesn't hold the family back; staff see it in the list of failed lessons.
 */
export async function familiesAwaitingPastLessons(
  db: Pick<PrismaClient, '$queryRaw'>,
  orgId: string,
  /** Leaves this classroom out: it is being activated now. */
  exceptClassroomId?: string,
): Promise<Set<string>> {
  const rows = await db.$queryRaw<Array<{ familyId: string }>>`
    with ${lessonInputs(
      (enrollmentId) => Prisma.sql`${enrollmentId} in (
        select id from public.tutoring_enrollments
         where org_id = ${orgId}::uuid and regular_billing_from is not null
           and classroom_id is distinct from ${exceptClassroomId ?? null}::uuid)`,
    )}
    select distinct enrollment.billing_family_id as "familyId"
      from latest
      join public.tutoring_enrollments enrollment
        on enrollment.org_id = latest."orgId" and enrollment.id = latest."enrollmentId"
      left join public.lesson_billing_states state
        on state.org_id = latest."orgId"
       and state.enrollment_id = latest."enrollmentId"
       and state.occurrence_key = latest."occurrenceKey"
     where latest."occurrenceKey" < enrollment.regular_billing_from + interval '1 day'
       and ((state.org_id is null and latest.answered)
            -- About to be read again: an undo window, or a start date moved back.
            or (state.next_check_at is not null and state.last_error is null))
  `;
  return new Set(rows.map((row) => row.familyId));
}

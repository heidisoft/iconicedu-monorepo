import type { PrismaClient } from '@prisma/client';

/**
 * The booking a calendar schedule teaches, if it is a booked classroom's; null otherwise.
 * The schedule may be named by its own id or its recurrence's.
 */
export async function findBookedEnrollment(
  db: Pick<PrismaClient, '$queryRaw'>,
  orgId: string,
  scheduleId: string,
): Promise<string | null> {
  const [booking] = await db.$queryRaw<Array<{ id: string }>>`
    select enrollment.id
      from public.class_schedules schedule
      join public.tutoring_enrollments enrollment
        on enrollment.org_id = schedule.org_id
       and enrollment.classroom_id = schedule.source_learning_space_id
     where schedule.org_id = ${orgId}::uuid and schedule.id = coalesce(
             (select recurrence.schedule_id from public.class_schedule_recurrence recurrence
               where recurrence.org_id = ${orgId}::uuid and recurrence.id = ${scheduleId}::uuid),
             ${scheduleId}::uuid)
       and schedule.source_kind = 'class_session' and schedule.deleted_at is null
       and enrollment.status in ('active', 'paused')
     order by enrollment.created_at desc
     limit 1
  `;
  return booking?.id ?? null;
}

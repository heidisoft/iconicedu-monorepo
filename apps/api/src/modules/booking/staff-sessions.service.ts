import { Injectable, NotFoundException } from '@nestjs/common';
import type { StaffSessionVM } from '@iconicedu/shared-types';
import { requireOrgPermissionOn } from '@iconicedu/api/lib/auth/team-access';
import {
  findOccurrenceByKey,
  listScheduledOccurrences,
  type OccurrenceLister,
} from '@iconicedu/api/modules/billing/lesson-charge.reader';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { findBookedEnrollment } from './booked-session';
import { readClassroomContext } from './lesson-change-context';
import { LessonChangesService } from './lesson-changes.service';

/**
 * One calendar session as staff change it from a session tile or the calendar:
 * its time now, which edits its schedule allows and, for a booked lesson, whether
 * the family would be charged if the family cancelled it.
 */
@Injectable()
export class StaffSessionsService {
  /** Test seam. */
  listOccurrences: OccurrenceLister = listScheduledOccurrences;

  constructor(
    private readonly prisma: PrismaService,
    private readonly lessons: LessonChangesService,
  ) {}

  async read(
    authUserId: string,
    orgId: string,
    scheduleId: string,
    occurrence: string,
  ): Promise<StaffSessionVM> {
    // ADR-037: the role, or a team that looks after the session's classroom.
    const access = await requireOrgPermissionOn(
      authUserId,
      orgId,
      'classrooms.schedule',
      {
        scheduleId,
      },
    );
    const [schedule] = await this.prisma.$queryRaw<
      Array<{
        title: string;
        timezone: string | null;
        classroomId: string | null;
        recurring: boolean;
        simpleWeekly: boolean;
        minutes: number;
      }>
    >`
      select schedule.title, coalesce(schedule.timezone, recurrence.timezone) as timezone,
             schedule.source_learning_space_id as "classroomId",
             recurrence.id is not null as recurring,
             -- The shape the series edits accept (SchedulesService.assertSimpleWeeklyRecurrence).
             coalesce(recurrence.frequency = 'weekly' and cardinality(recurrence.byday) = 1, false)
               as "simpleWeekly",
             (extract(epoch from schedule.end_at - schedule.start_at) / 60)::int as minutes
        from public.class_schedules schedule
        left join public.class_schedule_recurrence recurrence
          on recurrence.org_id = schedule.org_id and recurrence.schedule_id = schedule.id
         and recurrence.deleted_at is null
       where schedule.org_id = ${orgId}::uuid and schedule.id = ${scheduleId}::uuid
         and schedule.source_kind = 'class_session' and schedule.deleted_at is null
    `;
    const lesson = schedule
      ? await findOccurrenceByKey(
          this.listOccurrences,
          orgId,
          [scheduleId],
          new Date(occurrence),
        )
      : null;
    if (!schedule || !lesson)
      throw new NotFoundException('That session is no longer on the calendar.');
    const enrollmentId = await findBookedEnrollment(this.prisma, orgId, scheduleId);
    const canCancel = access.permissions.includes('billing.operate');
    const group = enrollmentId
      ? (await readClassroomContext(this.prisma, orgId, enrollmentId)).shared
      : false;
    return {
      scheduleId,
      occurrenceKey: lesson.occurrenceKey.toISOString(),
      title: schedule.title,
      startAt: lesson.startAt.toISOString(),
      endAt: lesson.endAt.toISOString(),
      originalEndAt: new Date(
        lesson.occurrenceKey.getTime() + schedule.minutes * 60_000,
      ).toISOString(),
      timezone: schedule.timezone ?? 'UTC',
      classroomId: schedule.classroomId,
      recurring: schedule.recurring,
      simpleWeekly: schedule.simpleWeekly,
      booking: enrollmentId
        ? {
            enrollmentId,
            ...(group ? { group } : {}),
            canCancel,
            // One family can't cancel everyone's lesson.
            familyCancellation:
              canCancel && !group
                ? await this.lessons.previewFamilyCancellation(
                    orgId,
                    enrollmentId,
                    lesson,
                  )
                : null,
          }
        : null,
    };
  }
}

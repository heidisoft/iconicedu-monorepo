import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type {
  AttendanceCorrection,
  RecordSessionAttendancePayload,
  RecordSessionAttendanceResultVM,
  SessionAttendanceBillingVM,
  SessionAttendanceDecisionVM,
} from '@iconicedu/shared-types';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { requireBillingStaff } from '@iconicedu/api/modules/billing/require-billing-staff';
import { SessionCompletionsService } from '@iconicedu/api/modules/session-completions/session-completions.service';
import { LessonChangesService } from './lesson-changes.service';
import { cancellationPolicyOf } from './lesson-change-policy';

/** Completed sessions go back three months; one more covers lessons moved to later. */
const WINDOW_MONTHS = 4;

const NOT_HELD = {
  no_show: 'student_absent',
  tutor_absent: 'teacher_absent',
  did_not_happen: 'did_not_happen',
} as const satisfies Record<Exclude<AttendanceCorrection, 'completed'>, string>;

type BilledStudent = {
  scheduleId: string;
  enrollmentId: string;
  learnerName: string | null;
  billingStartDate: string;
  policySnapshot: Record<string, unknown>;
};

/**
 * What happened at a finished session, recorded once for both records that hold it:
 * the session's confirmations (everybody's answers) and, per billed student, the staff
 * decision billing follows. A full lesson nobody missed needs only the confirmation,
 * which billing already charges from and which staff can undo.
 */
@Injectable()
export class SessionAttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly completions: SessionCompletionsService,
    private readonly lessons: LessonChangesService,
  ) {}

  /** The billed students of every class, and staff's latest decision on each lesson. */
  async billing(
    authUserId: string,
    orgId: string,
    now = new Date(),
  ): Promise<SessionAttendanceBillingVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.operate');
    const since = new Date(now);
    since.setUTCMonth(since.getUTCMonth() - WINDOW_MONTHS);
    const [students, decisions] = await Promise.all([
      this.billedStudents(orgId),
      this.prisma.$queryRaw<
        Array<
          Omit<SessionAttendanceDecisionVM, 'occurrenceKey' | 'recordedAt'> & {
            occurrenceKey: Date;
            recordedAt: Date;
          }
        >
      >`
        select latest.*, schedule.id as "scheduleId"
          from (
            select distinct on (enrollment_id, occurrence_key)
                   org_id, enrollment_id as "enrollmentId", occurrence_key as "occurrenceKey",
                   decision, verified_minutes as "verifiedMinutes", reason,
                   created_at as "recordedAt"
              from public.lesson_billing_resolutions
             where org_id = ${orgId}::uuid and occurrence_key >= ${since}
             order by enrollment_id, occurrence_key, created_at desc
          ) latest
          join public.tutoring_enrollments enrollment
            on enrollment.org_id = latest.org_id and enrollment.id = latest."enrollmentId"
          join public.class_schedules schedule
            on schedule.org_id = enrollment.org_id
           and schedule.source_learning_space_id = enrollment.classroom_id
           and schedule.source_kind = 'class_session' and schedule.deleted_at is null
      `,
    ]);
    const studentsBySchedule: SessionAttendanceBillingVM['studentsBySchedule'] = {};
    for (const student of students)
      (studentsBySchedule[student.scheduleId] ??= []).push({
        enrollmentId: student.enrollmentId,
        learnerName: student.learnerName ?? 'Student',
        billingStartDate: student.billingStartDate,
        noShowBillable: cancellationPolicyOf(student.policySnapshot).noShowBillable,
      });
    return {
      studentsBySchedule,
      decisions: decisions.map((row) => ({
        enrollmentId: row.enrollmentId,
        scheduleId: row.scheduleId,
        occurrenceKey: row.occurrenceKey.toISOString(),
        decision: row.decision,
        verifiedMinutes: row.verifiedMinutes,
        reason: row.reason,
        recordedAt: row.recordedAt.toISOString(),
      })),
    };
  }

  async record(
    authUserId: string,
    orgId: string,
    input: RecordSessionAttendancePayload,
  ): Promise<RecordSessionAttendanceResultVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.operate');
    const { scheduleId, outcome } = input;
    const occurrenceKey = new Date(input.occurrenceKey);
    const session = await this.prisma.classSessionCompletion.findFirst({
      where: { orgId, scheduleId, occurrenceKey, deletedAt: null },
      select: { sessionEndAt: true },
    });
    if (!session) throw new NotFoundException('Session not found');
    const students = (await this.billedStudents(orgId, scheduleId)).map(
      (student) => student.enrollmentId,
    );
    if (!students.length)
      throw new BadRequestException('Nobody is billed for this session.');

    const absent = new Set(input.absentEnrollmentIds ?? []);
    if (absent.size && outcome !== 'completed')
      throw new BadRequestException('Choose who missed it only when it took place.');
    if ([...absent].some((id) => !students.includes(id)))
      throw new BadRequestException('A student chosen is not billed for this session.');
    if (absent.size === students.length)
      throw new BadRequestException(
        'If nobody attended, record that the student did not attend.',
      );

    const scheduled = Math.round(
      (session.sessionEndAt.getTime() - occurrenceKey.getTime()) / 60_000,
    );
    const minutes = input.verifiedMinutes ?? scheduled;
    const reason = input.reason?.trim();
    if (!reason && (outcome !== 'completed' || absent.size || minutes !== scheduled))
      throw new BadRequestException('Give a reason.');

    const occurrence = { orgId, scheduleId, occurrenceKey: input.occurrenceKey };
    // The confirmations go first: a decision closes only a report made before it.
    if (outcome === 'completed') {
      const { confirmedCount } = await this.completions.adminConfirm(authUserId, {
        ...occurrence,
        verifiedMinutes: minutes,
        verificationNote: reason,
      });
      // Billing charges a confirmed lesson by itself, unless staff decided otherwise before.
      if (confirmedCount && !absent.size) {
        const decided = await this.prisma.lessonBillingResolution.count({
          where: { orgId, occurrenceKey, enrollmentId: { in: students } },
        });
        if (!decided) return { undoable: true };
      }
    } else {
      await this.completions.adminDispute(
        authUserId,
        { ...occurrence, disputeCategory: NOT_HELD[outcome], disputeReason: reason },
        { settled: true },
      );
    }
    for (const enrollmentId of students) {
      const correction = absent.has(enrollmentId) ? 'no_show' : outcome;
      await this.lessons.correctAttendance(
        authUserId,
        orgId,
        enrollmentId,
        {
          occurrenceKey: input.occurrenceKey,
          correction,
          verifiedMinutes: correction === 'completed' ? minutes : undefined,
          reason: reason ?? 'Attended in full',
        },
        scheduleId,
      );
    }
    return { undoable: false };
  }

  private billedStudents(orgId: string, scheduleId?: string) {
    return this.prisma.$queryRaw<BilledStudent[]>`
      select schedule.id as "scheduleId", enrollment.id as "enrollmentId",
             coalesce(nullif(learner.display_name, ''), learner.first_name) as "learnerName",
             enrollment.billing_start_date::text as "billingStartDate",
             enrollment.policy_snapshot as "policySnapshot"
        from public.tutoring_enrollments enrollment
        join public.class_schedules schedule
          on schedule.org_id = enrollment.org_id
         and schedule.source_learning_space_id = enrollment.classroom_id
         and schedule.source_kind = 'class_session' and schedule.deleted_at is null
        left join public.profiles learner
          on learner.org_id = enrollment.org_id and learner.id = enrollment.learner_profile_id
       where enrollment.org_id = ${orgId}::uuid
         and enrollment.provisioning_status = 'provisioned'
         and (${scheduleId ?? null}::uuid is null or schedule.id = ${scheduleId ?? null}::uuid)
       order by "learnerName", enrollment.id
    `;
  }
}

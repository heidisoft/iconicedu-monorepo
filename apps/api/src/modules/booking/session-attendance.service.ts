import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { ClassSessionCompletionStatus, Prisma } from '@prisma/client';
import type {
  AttendanceCorrection,
  RecordSessionAttendancePayload,
  RecordSessionAttendanceResultVM,
  SessionAttendanceBillingVM,
  SessionAttendanceDecisionVM,
  SessionAttendanceProposalVM,
} from '@iconicedu/shared-types';
import {
  requireOrgPermissionOn,
  requireOrgPermissionScope,
} from '@iconicedu/api/lib/auth/team-access';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  ANYONE_CHANGES_MONTHS,
  assertMayChangeSession,
} from '@iconicedu/api/modules/session-completions/attendance-window';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';
import { SessionCompletionsService } from '@iconicedu/api/modules/session-completions/session-completions.service';
import { LessonChangesService } from './lesson-changes.service';
import { cancellationPolicyOf } from './lesson-change-policy';

/** One more month than the sessions shown covers lessons moved to later. */
const WINDOW_MONTHS = ANYONE_CHANGES_MONTHS + 1;

const NOT_HELD = {
  no_show: 'student_absent',
  tutor_absent: 'teacher_absent',
  did_not_happen: 'did_not_happen',
} as const satisfies Record<Exclude<AttendanceCorrection, 'completed'>, string>;

/** What a decision changes on somebody's answer, and undoing it puts back. */
const ANSWER = {
  status: true,
  disputeCategory: true,
  disputeReason: true,
  rescheduleRequested: true,
  verifiedMinutes: true,
  verificationNote: true,
  confirmedBy: true,
  confirmedAt: true,
  disputedAt: true,
  resolvedAt: true,
} as const;

/** As stored: dates are ISO strings. */
type ChangedAnswer = {
  id: string;
  changedAt: string;
  before: {
    status: ClassSessionCompletionStatus;
    disputeCategory: string | null;
    disputeReason: string | null;
    rescheduleRequested: boolean;
    verifiedMinutes: number | null;
    verificationNote: string | null;
    confirmedBy: string | null;
    confirmedAt: string | null;
    disputedAt: string | null;
    resolvedAt: string | null;
  };
};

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
 *
 * Anyone with `classrooms.attendance` on the class records it. Only
 * `classrooms.approve_attendance` decides a charge, so without it an absence or a short
 * lesson is saved as a proposal that holds the lesson until an approver decides (ADR-044).
 */
@Injectable()
export class SessionAttendanceService {
  private readonly logger = new Logger(SessionAttendanceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly completions: SessionCompletionsService,
    private readonly lessons: LessonChangesService,
  ) {}

  /**
   * The billed students of the classes the caller records attendance for, staff's latest
   * decision on each lesson, and answers still waiting for one. For one class, `since`
   * goes back further than the usual window.
   */
  async billing(
    authUserId: string,
    orgId: string,
    filter: { classroomId?: string; since?: string } = {},
    now = new Date(),
  ): Promise<SessionAttendanceBillingVM> {
    const { access, scope } = await requireOrgPermissionScope(
      authUserId,
      orgId,
      'classrooms.attendance',
      'classroom',
    );
    const canDecide = access.permissions.includes('classrooms.approve_attendance');
    const classroomIds = filter.classroomId
      ? [filter.classroomId].filter((id) => scope.all || scope.ids.includes(id))
      : scope.all
        ? null
        : scope.ids;
    if (classroomIds && !classroomIds.length)
      return { studentsBySchedule: {}, decisions: [], proposals: [], canDecide };
    const since =
      filter.classroomId && filter.since ? new Date(filter.since) : new Date(now);
    since.setUTCMonth(
      since.getUTCMonth() - (filter.classroomId && filter.since ? 1 : WINDOW_MONTHS),
    );
    const [students, decisions, proposals] = await Promise.all([
      this.billedStudents(orgId, { classroomIds }),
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
               and undone_at is null
             order by enrollment_id, occurrence_key, created_at desc
          ) latest
          join public.tutoring_enrollments enrollment
            on enrollment.org_id = latest.org_id and enrollment.id = latest."enrollmentId"
          join public.class_schedules schedule
            on schedule.org_id = enrollment.org_id
           and schedule.source_learning_space_id = enrollment.classroom_id
           and schedule.source_kind = 'class_session' and schedule.deleted_at is null
         where (${classroomIds}::uuid[] is null
                or enrollment.classroom_id = any(${classroomIds}::uuid[]))
      `,
      this.openProposals(orgId, { classroomIds, since }),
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
      proposals,
      canDecide,
    };
  }

  async record(
    authUserId: string,
    orgId: string,
    input: RecordSessionAttendancePayload,
  ): Promise<RecordSessionAttendanceResultVM> {
    const { scheduleId, outcome } = input;
    // ADR-037: the role, or a team that looks after the session's classroom.
    const access = await requireOrgPermissionOn(
      authUserId,
      orgId,
      'classrooms.attendance',
      { scheduleId },
    );
    const canDecide = access.permissions.includes('classrooms.approve_attendance');
    const occurrenceKey = new Date(input.occurrenceKey);
    const session = await this.prisma.classSessionCompletion.findFirst({
      where: { orgId, scheduleId, occurrenceKey, deletedAt: null },
      select: { sessionEndAt: true },
    });
    if (!session) throw new NotFoundException('Session not found');
    assertMayChangeSession(access, session.sessionEndAt);
    const students = (await this.billedStudents(orgId, { scheduleId })).map(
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

    if (!canDecide)
      return this.hand(authUserId, access.accountId, orgId, {
        ...input,
        occurrenceKey,
        students,
        absent: [...absent],
        shortMinutes: outcome === 'completed' && minutes !== scheduled ? minutes : null,
        scheduled,
        reason,
      });

    const occurrence = { orgId, scheduleId, occurrenceKey: input.occurrenceKey };
    const before = await this.answers(orgId, scheduleId, occurrenceKey);
    // The confirmations go first: a decision closes only a report made before it.
    if (outcome === 'completed') {
      const { confirmedCount } = await this.completions.adminConfirm(authUserId, {
        ...occurrence,
        verifiedMinutes: minutes,
        verificationNote: reason,
      });
      // Billing charges a confirmed lesson by itself, unless staff decided otherwise before.
      if (confirmedCount && !absent.size) {
        const [decided, [waiting]] = await Promise.all([
          this.prisma.lessonBillingResolution.count({
            where: {
              orgId,
              occurrenceKey,
              enrollmentId: { in: students },
              undoneAt: null,
            },
          }),
          this.openProposals(orgId, { scheduleId, occurrenceKey }),
        ]);
        if (!decided && !waiting)
          return { undoable: true, waitingForBilling: false, undoId: null };
      }
    } else {
      await this.completions.adminDispute(
        authUserId,
        { ...occurrence, disputeCategory: NOT_HELD[outcome], disputeReason: reason },
        { settled: true },
      );
    }
    const resolutionIds: string[] = [];
    for (const enrollmentId of students) {
      const correction = absent.has(enrollmentId) ? 'no_show' : outcome;
      const { changeId } = await this.lessons.decideAttendance(
        access.accountId,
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
      resolutionIds.push(changeId);
    }
    const undoId = await this.keepForUndo(access.accountId, {
      orgId,
      scheduleId,
      occurrenceKey,
      resolutionIds,
      before,
    });
    return { undoable: false, waitingForBilling: false, undoId };
  }

  /**
   * What undoing needs. The decision is already saved, so if this fails it still stands
   * and only can't be undone.
   */
  private async keepForUndo(
    accountId: string,
    decision: {
      orgId: string;
      scheduleId: string;
      occurrenceKey: Date;
      resolutionIds: string[];
      before: Awaited<ReturnType<SessionAttendanceService['answers']>>;
    },
  ): Promise<string | null> {
    const { orgId, scheduleId, occurrenceKey, resolutionIds, before } = decision;
    try {
      const changedAt = new Map(
        (await this.answers(orgId, scheduleId, occurrenceKey)).map((row) => [
          row.id,
          row.updatedAt.getTime(),
        ]),
      );
      const { id } = await this.prisma.sessionAttendanceDecision.create({
        data: {
          orgId,
          scheduleId,
          occurrenceKey,
          resolutionIds,
          completions: before.flatMap(({ id: answerId, updatedAt, ...answer }) => {
            const changed = changedAt.get(answerId);
            return changed === undefined || changed === updatedAt.getTime()
              ? []
              : [
                  {
                    id: answerId,
                    changedAt: new Date(changed).toISOString(),
                    before: answer,
                  },
                ];
          }) as unknown as Prisma.InputJsonValue,
          decidedByAccountId: accountId,
        },
        select: { id: true },
      });
      return id;
    } catch (error) {
      this.logger.error(
        `Attendance decision for ${scheduleId}@${occurrenceKey.toISOString()} can't be undone: ` +
          (error instanceof Error ? error.message : String(error)),
      );
      return null;
    }
  }

  /**
   * Takes a decision back within a minute, by whoever made it. Billing hasn't applied it
   * yet, so no credit or charge moved: the answers people gave return, and with them the
   * decision before it, or the answer that was waiting for approval.
   */
  async undo(authUserId: string, orgId: string, decisionId: string): Promise<void> {
    const decision = await this.prisma.sessionAttendanceDecision.findFirst({
      where: { orgId, id: decisionId },
    });
    if (!decision) throw new NotFoundException('Decision not found');
    const access = await requireOrgPermissionOn(
      authUserId,
      orgId,
      'classrooms.attendance',
      { scheduleId: decision.scheduleId },
    );
    if (
      !access.permissions.includes('classrooms.approve_attendance') ||
      decision.decidedByAccountId !== access.accountId
    )
      throw new ForbiddenException('Only the person who decided this can undo it.');

    const { occurrenceKey, resolutionIds } = decision;
    await this.prisma.$transaction(async (tx) => {
      const undone = await tx.$queryRaw<Array<{ id: string; enrollmentId: string }>>`
        update public.lesson_billing_resolutions
           set undone_at = now(), undone_by_account_id = ${access.accountId}::uuid
         where org_id = ${orgId}::uuid and id = any(${resolutionIds}::uuid[])
           and undone_at is null and created_at > now() - interval '1 minute'
        returning id, enrollment_id as "enrollmentId"
      `;
      if (undone.length !== resolutionIds.length)
        throw new BadRequestException(
          'It is too late to undo this. Use Change to correct it.',
        );
      const enrollmentIds = undone.map((row) => row.enrollmentId);
      const newer = await tx.lessonBillingResolution.count({
        where: {
          orgId,
          occurrenceKey,
          enrollmentId: { in: enrollmentIds },
          undoneAt: null,
          createdAt: { gte: decision.createdAt },
        },
      });
      const restored = await Promise.all(
        (decision.completions as unknown as ChangedAnswer[]).map((answer) =>
          tx.classSessionCompletion.updateMany({
            where: {
              id: answer.id,
              orgId,
              updatedAt: new Date(answer.changedAt),
              deletedAt: null,
            },
            data: { ...answer.before, updatedAt: new Date() },
          }),
        ),
      );
      if (newer || restored.some(({ count }) => !count))
        throw new ConflictException(
          'This session has changed since. Use Change to correct it.',
        );
      // Look at the lessons again now rather than when the decision would have applied.
      await tx.lessonBillingState.updateMany({
        where: { orgId, occurrenceKey, enrollmentId: { in: enrollmentIds } },
        data: { nextCheckAt: new Date() },
      });
      for (const { id, enrollmentId } of undone)
        await recordBillingAudit(tx, {
          orgId,
          actorKind: 'staff',
          actorId: access.accountId,
          action: 'lesson_outcome_undone',
          targetId: id,
          reason: 'Undone within a minute',
          requestSource: 'billing-api',
          afterValues: { enrollmentId, occurrenceKey: occurrenceKey.toISOString() },
        });
    });
  }

  private answers(orgId: string, scheduleId: string, occurrenceKey: Date) {
    return this.prisma.classSessionCompletion.findMany({
      where: { orgId, scheduleId, occurrenceKey, deletedAt: null },
      select: { id: true, updatedAt: true, ...ANSWER },
    });
  }

  /**
   * Attendance staff's answer. A full lesson is confirmed as always; anything that could
   * change what a family pays waits for approval.
   */
  private async hand(
    authUserId: string,
    accountId: string,
    orgId: string,
    input: {
      scheduleId: string;
      occurrenceKey: Date;
      outcome: AttendanceCorrection;
      students: string[];
      absent: string[];
      shortMinutes: number | null;
      scheduled: number;
      reason: string | undefined;
    },
  ): Promise<RecordSessionAttendanceResultVM> {
    const { scheduleId, occurrenceKey, outcome, absent, shortMinutes } = input;
    const [decision, report, [waiting], short] = await Promise.all([
      this.prisma.lessonBillingResolution.findFirst({
        where: {
          orgId,
          occurrenceKey,
          enrollmentId: { in: input.students },
          undoneAt: null,
        },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      }),
      this.prisma.classSessionCompletion.findFirst({
        where: { orgId, scheduleId, occurrenceKey, status: 'disputed', deletedAt: null },
        orderBy: { disputedAt: 'desc' },
        select: { disputedAt: true },
      }),
      this.openProposals(orgId, { scheduleId, occurrenceKey }),
      this.prisma.classSessionCompletion.count({
        where: {
          orgId,
          scheduleId,
          occurrenceKey,
          deletedAt: null,
          status: 'confirmed',
          verifiedMinutes: { not: null },
          NOT: { verifiedMinutes: input.scheduled },
        },
      }),
    ]);
    const reopened =
      decision && report?.disputedAt && report.disputedAt >= decision.createdAt;
    if (decision && !reopened)
      throw new ConflictException(
        'This session was already decided. Ask someone who approves attendance to change it.',
      );

    const full = outcome === 'completed' && !absent.length && shortMinutes === null;
    // An earlier decision or a verified shorter length outranks a plain confirmation.
    const confirms = full && !decision && !short;
    if (!confirms || waiting)
      await this.prisma.sessionAttendanceProposal.create({
        data: {
          orgId,
          scheduleId,
          occurrenceKey,
          outcome,
          absentEnrollmentIds: absent,
          verifiedMinutes: shortMinutes,
          reason: input.reason ?? 'Attended in full',
          withdrawn: confirms,
          proposedByAccountId: accountId,
        },
      });
    if (!confirms) return { undoable: false, waitingForBilling: true, undoId: null };
    const { confirmedCount } = await this.completions.adminConfirm(authUserId, {
      orgId,
      scheduleId,
      occurrenceKey: occurrenceKey.toISOString(),
      verificationNote: input.reason,
    });
    return {
      undoable: confirmedCount > 0 && !waiting,
      waitingForBilling: false,
      undoId: null,
    };
  }

  /** The newest answer of each session, unless it was withdrawn or decided since. */
  private async openProposals(
    orgId: string,
    filter: {
      classroomIds?: string[] | null;
      since?: Date;
      scheduleId?: string;
      occurrenceKey?: Date;
    },
  ): Promise<SessionAttendanceProposalVM[]> {
    const rows = await this.prisma.$queryRaw<
      Array<
        Omit<SessionAttendanceProposalVM, 'occurrenceKey' | 'recordedAt'> & {
          occurrenceKey: Date;
          recordedAt: Date;
        }
      >
    >`
      select latest.schedule_id as "scheduleId", latest.occurrence_key as "occurrenceKey",
             latest.outcome, latest.absent_enrollment_ids as "absentEnrollmentIds",
             latest.verified_minutes as "verifiedMinutes", latest.reason,
             (select coalesce(nullif(person.display_name, ''), person.first_name)
                from public.profiles person
               where person.org_id = latest.org_id
                 and person.account_id = latest.proposed_by_account_id
                 and person.deleted_at is null
               order by (person.kind = 'staff') desc limit 1) as "recordedByName",
             latest.created_at as "recordedAt"
        from (
          select distinct on (schedule_id, occurrence_key) *
            from public.session_attendance_proposals
           where org_id = ${orgId}::uuid
             and (${filter.since ?? null}::timestamptz is null
                  or occurrence_key >= ${filter.since ?? null}::timestamptz)
             and (${filter.scheduleId ?? null}::uuid is null
                  or schedule_id = ${filter.scheduleId ?? null}::uuid)
             and (${filter.occurrenceKey ?? null}::timestamptz is null
                  or occurrence_key = ${filter.occurrenceKey ?? null}::timestamptz)
           order by schedule_id, occurrence_key, created_at desc
        ) latest
        join public.class_schedules schedule
          on schedule.org_id = latest.org_id and schedule.id = latest.schedule_id
         and schedule.deleted_at is null
       where not latest.withdrawn
         and (${filter.classroomIds ?? null}::uuid[] is null
              or schedule.source_learning_space_id = any(${filter.classroomIds ?? null}::uuid[]))
         and not exists (
           select 1 from public.lesson_billing_resolutions resolution
             join public.tutoring_enrollments enrollment
               on enrollment.org_id = resolution.org_id and enrollment.id = resolution.enrollment_id
            where resolution.org_id = latest.org_id
              and enrollment.classroom_id = schedule.source_learning_space_id
              and resolution.occurrence_key = latest.occurrence_key
              and resolution.undone_at is null
              and resolution.created_at >= latest.created_at)
    `;
    return rows.map((row) => ({
      ...row,
      occurrenceKey: row.occurrenceKey.toISOString(),
      recordedAt: row.recordedAt.toISOString(),
    }));
  }

  private billedStudents(
    orgId: string,
    {
      scheduleId = null,
      classroomIds = null,
    }: { scheduleId?: string | null; classroomIds?: string[] | null },
  ) {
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
         and (${scheduleId}::uuid is null or schedule.id = ${scheduleId}::uuid)
         and (${classroomIds}::uuid[] is null
              or enrollment.classroom_id = any(${classroomIds}::uuid[]))
       order by "learnerName", enrollment.id
    `;
  }
}

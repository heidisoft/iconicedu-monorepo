import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { JoinCoverageVM } from '@iconicedu/shared-types';
import { getLocalDate } from '@iconicedu/utils';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { readOpenItems } from './family-billing.service';
import { planJoinCoverage } from './join-coverage';
import { listScheduledOccurrences, type OccurrenceLister } from './lesson-charge.reader';
import { requireBillingStaff } from './require-billing-staff';
import { readUpcomingCreditLessons } from './upcoming-lessons.reader';

/** A lesson can be joined from this long before it starts. */
const JOIN_LEAD_MS = 60 * 60_000;
const NO_ACCOUNT = '00000000-0000-0000-0000-000000000000';

const NOT_APPLICABLE: JoinCoverageVM = {
  status: 'not_applicable',
  familyId: null,
  currency: null,
  amountMinor: 0,
  allowanceEndsOn: null,
  lessonStartAt: null,
  overridden: false,
};

interface EnrollmentRow {
  id: string;
  status: string;
  familyId: string;
  classroomId: string;
  currency: string;
  timezone: string | null;
}

/**
 * TASK-032 (REQ-021): the pay-before-join check. Every join route calls
 * `assertLearnerMayJoin` for learners. Only a booked lesson-credit classroom
 * is ever checked: tutors, staff, guardians, pay-after classrooms and meetings
 * outside a scheduled lesson join as before. If billing cannot be read, the
 * learner is let in and the failure is logged (ALT-018): a system problem
 * never cancels a lesson.
 */
@Injectable()
export class JoinCoverageService {
  private readonly logger = new Logger(JoinCoverageService.name);
  /** Tests replace the occurrence source. */
  listOccurrences: OccurrenceLister = listScheduledOccurrences;

  constructor(private readonly prisma: PrismaService) {}

  async assertLearnerMayJoin(input: {
    orgId: string;
    channelId: string;
    profileId: string;
    profileKind: string | null | undefined;
    now?: Date;
  }) {
    if (input.profileKind !== 'child') return;
    let coverage: JoinCoverageVM;
    try {
      coverage = await this.forLearner(
        input.orgId,
        input.channelId,
        input.profileId,
        input.now,
      );
    } catch (error) {
      if (error instanceof ForbiddenException) throw error;
      this.logger.error(
        `Join coverage check failed for learner ${input.profileId} in channel ${input.channelId}; letting them in: ${String(error)}`,
      );
      return;
    }
    if (coverage.status === 'payment_needed')
      throw new HttpException(
        {
          code: 'payment_needed',
          message: 'Credit is needed before joining this lesson.',
          coverage,
        },
        HttpStatus.PAYMENT_REQUIRED,
      );
  }

  /** The coverage of the lesson a learner would join in this classroom channel now. */
  async forLearner(
    orgId: string,
    channelId: string,
    learnerProfileId: string,
    now = new Date(),
  ): Promise<JoinCoverageVM> {
    const [enrollment] = await this.prisma.$queryRaw<EnrollmentRow[]>`
      select enrollment.id, enrollment.status, enrollment.billing_family_id as "familyId",
             enrollment.classroom_id as "classroomId", hold.currency,
             enrollment.policy_snapshot ->> 'billingTimezone' as timezone
        from public.learning_space_channels link
        join public.tutoring_enrollments enrollment
          on enrollment.org_id = link.org_id and enrollment.classroom_id = link.learning_space_id
        join public.booking_holds hold
          on hold.org_id = enrollment.org_id and hold.id = enrollment.hold_id
       where link.org_id = ${orgId}::uuid and link.channel_id = ${channelId}::uuid
         and enrollment.learner_profile_id = ${learnerProfileId}::uuid
         and enrollment.status in ('active', 'paused') and enrollment.provisioning_status = 'provisioned'
       order by enrollment.created_at desc
       limit 1
    `;
    if (!enrollment) return NOT_APPLICABLE;
    if (enrollment.status === 'paused')
      throw new ForbiddenException({
        code: 'classroom_paused',
        message: 'This classroom is paused. Contact the academy to resume lessons.',
      });
    const lesson = await this.currentLesson(orgId, enrollment, now);
    if (!lesson) return NOT_APPLICABLE;
    const account = await this.prisma.familyBillingAccount.findFirst({
      where: { orgId, familyId: enrollment.familyId, currency: enrollment.currency },
    });
    const occurrenceKey = lesson.occurrenceKey;
    const [credit] = (
      await readUpcomingCreditLessons(
        this.prisma,
        {
          orgId,
          billingAccountId: account?.id ?? NO_ACCOUNT,
          familyId: enrollment.familyId,
          currency: enrollment.currency,
          from: lesson.startAt,
          to: new Date(lesson.startAt.getTime() + 1),
          now,
        },
        async () => [lesson],
      )
    ).filter((row) => row.enrollmentId === enrollment.id);
    const lessonDate =
      getLocalDate(lesson.startAt.toISOString(), enrollment.timezone ?? 'UTC') ??
      lesson.startAt.toISOString().slice(0, 10);
    const owed = account
      ? (await readOpenItems(this.prisma, account))
          .filter((item) => item.kind === 'owed_lesson')
          .map((item) => ({ date: item.dueDate, amountMinor: item.outstandingMinor }))
      : [];
    const overridden = Boolean(
      await this.prisma.lessonJoinOverride.findUnique({
        where: {
          orgId_enrollmentId_occurrenceKey: {
            orgId,
            enrollmentId: enrollment.id,
            occurrenceKey,
          },
        },
        select: { id: true },
      }),
    );
    return planJoinCoverage({
      lessonCredit: Boolean(credit),
      lessonDate,
      lessonStartAt: lesson.startAt.toISOString(),
      priceMinor: credit?.priceMinor ?? 0,
      reservedMinor: credit?.reservedMinor ?? 0,
      owed,
      allowanceWeeks: await this.allowanceWeeks(orgId, enrollment, now),
      overridden,
      familyId: enrollment.familyId,
      currency: enrollment.currency,
    });
  }

  /** For the join screens: the learner, a guardian linked to them, or billing staff. */
  async forViewer(
    authUserId: string,
    orgId: string,
    channelId: string,
    learnerProfileId: string,
  ) {
    const [viewer] = await this.prisma.$queryRaw<Array<{ id: string }>>`
      select viewer.id from public.accounts viewer
        join public.profiles learner on learner.org_id = viewer.org_id
         and learner.id = ${learnerProfileId}::uuid and learner.deleted_at is null
       where viewer.org_id = ${orgId}::uuid and viewer.auth_user_id = ${authUserId}::uuid
         and viewer.deleted_at is null
         and (learner.account_id = viewer.id or exists (
           select 1 from public.family_links link
            where link.org_id = viewer.org_id and link.guardian_account_id = viewer.id
              and link.child_account_id = learner.account_id and link.deleted_at is null
         ))
       limit 1
    `;
    if (!viewer)
      await requireBillingStaff(authUserId, orgId, 'billing.view').catch(() => {
        throw new ForbiddenException(
          'Only the learner, their guardians or staff can see this.',
        );
      });
    return this.forLearner(orgId, channelId, learnerProfileId);
  }

  /** Staff let a learner join one lesson that is not covered (REQ-021). */
  async overrideLesson(
    authUserId: string,
    orgId: string,
    enrollmentId: string,
    input: { occurrenceKey: string; reason: string },
  ) {
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.operate');
    const enrollment = await this.prisma.tutoringEnrollment.findFirst({
      where: { orgId, id: enrollmentId },
      select: { id: true },
    });
    if (!enrollment) throw new NotFoundException('Classroom booking not found');
    const occurrenceKey = new Date(input.occurrenceKey);
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.lessonJoinOverride.findUnique({
        where: {
          orgId_enrollmentId_occurrenceKey: { orgId, enrollmentId, occurrenceKey },
        },
      });
      if (existing) return;
      const override = await tx.lessonJoinOverride.create({
        data: {
          orgId,
          enrollmentId,
          occurrenceKey,
          reason: input.reason.trim(),
          actorAccountId: staffId,
        },
      });
      await tx.billingAuditEvent.create({
        data: {
          orgId,
          actorKind: 'staff',
          actorId: staffId,
          action: 'lesson_join_overridden',
          targetId: enrollmentId,
          reason: input.reason.trim(),
          requestSource: 'billing-api',
          beforeValues: {},
          afterValues: {
            occurrenceKey: occurrenceKey.toISOString(),
            overrideId: override.id,
          },
        },
      });
    });
    return { enrollmentId, occurrenceKey: occurrenceKey.toISOString(), overridden: true };
  }

  /** Staff change the allowance for one classroom or one family (REQ-021). */
  async overrideAllowance(
    authUserId: string,
    orgId: string,
    input: {
      enrollmentId?: string;
      familyId?: string;
      allowanceWeeks: number;
      reason: string;
    },
  ) {
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.operate');
    if (Boolean(input.enrollmentId) === Boolean(input.familyId))
      throw new HttpException(
        'Name a classroom or a family, not both.',
        HttpStatus.BAD_REQUEST,
      );
    return this.prisma.$transaction(async (tx) => {
      const override = await tx.paymentAllowanceOverride.create({
        data: {
          orgId,
          enrollmentId: input.enrollmentId ?? null,
          familyId: input.familyId ?? null,
          allowanceWeeks: input.allowanceWeeks,
          reason: input.reason.trim(),
          actorAccountId: staffId,
        },
      });
      await tx.billingAuditEvent.create({
        data: {
          orgId,
          actorKind: 'staff',
          actorId: staffId,
          action: 'payment_allowance_overridden',
          targetId: (input.enrollmentId ?? input.familyId)!,
          reason: input.reason.trim(),
          requestSource: 'billing-api',
          beforeValues: {},
          afterValues: {
            scope: input.enrollmentId ? 'classroom' : 'family',
            allowanceWeeks: input.allowanceWeeks,
            overrideId: override.id,
          },
        },
      });
      return { overrideId: override.id, allowanceWeeks: override.allowanceWeeks };
    });
  }

  /** The scheduled lesson open for joining now: started, or starting within the lead. */
  private async currentLesson(orgId: string, enrollment: EnrollmentRow, now: Date) {
    const schedules = await this.prisma.$queryRaw<Array<{ id: string }>>`
      select id from public.class_schedules
       where org_id = ${orgId}::uuid and source_kind = 'class_session' and deleted_at is null
         and source_learning_space_id = ${enrollment.classroomId}::uuid
    `;
    if (!schedules.length) return null;
    const occurrences = await this.listOccurrences(
      orgId,
      schedules.map((row) => row.id),
      new Date(now.getTime() - 6 * 60 * 60_000),
      new Date(now.getTime() + JOIN_LEAD_MS),
    );
    return (
      occurrences
        .filter(
          (row) =>
            row.startAt.getTime() - JOIN_LEAD_MS <= now.getTime() &&
            now.getTime() <= row.endAt.getTime(),
        )
        .sort((a, b) => a.startAt.getTime() - b.startAt.getTime())[0] ?? null
    );
  }

  private async allowanceWeeks(orgId: string, enrollment: EnrollmentRow, now: Date) {
    const override =
      (await this.prisma.paymentAllowanceOverride.findFirst({
        where: { orgId, enrollmentId: enrollment.id },
        orderBy: { createdAt: 'desc' },
        select: { allowanceWeeks: true },
      })) ??
      (await this.prisma.paymentAllowanceOverride.findFirst({
        where: { orgId, familyId: enrollment.familyId },
        orderBy: { createdAt: 'desc' },
        select: { allowanceWeeks: true },
      }));
    if (override) return override.allowanceWeeks;
    const settings = await this.prisma.orgBillingSetting.findFirst({
      where: { orgId, effectiveFrom: { lte: now } },
      orderBy: { effectiveFrom: 'desc' },
      select: { paymentAllowanceWeeks: true },
    });
    return settings?.paymentAllowanceWeeks ?? 1;
  }
}

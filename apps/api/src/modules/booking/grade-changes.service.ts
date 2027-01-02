import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { parseGradeLevel } from '@iconicedu/shared-types';
import type {
  AcceptGradeChangesPayload,
  AcceptGradeChangesResultVM,
  StudentGradeChangeVM,
} from '@iconicedu/shared-types';
import { getLocalDate } from '@iconicedu/utils';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { noticeEffectiveFrom } from '@iconicedu/api/modules/billing/classroom-rate-change';
import {
  hourlyPriceOf,
  readStudentMoney,
} from '@iconicedu/api/modules/billing/classroom-money';
import { requireBillingStaff } from '@iconicedu/api/modules/billing/require-billing-staff';
import { hasStaffProfile } from '@iconicedu/api/modules/billing/staff-profile';
import { readUsualPrice } from '@iconicedu/api/modules/billing/usual-price';
import { EnrollmentChangesService } from './enrollment-changes.service';
import { classmateKey } from './lesson-change-context';

/** How many classes are priced or changed at once: a whole school year can move together. */
const AT_ONCE = 5;

interface MovedStudent {
  enrollmentId: string;
  classroomId: string;
  classroomTitle: string | null;
  learnerProfileId: string;
  learnerName: string | null;
  tutorName: string | null;
  recordedGradeId: string | null;
  profileGradeId: string;
  baseMinutes: number | null;
  timezone: string | null;
}

/**
 * ADR-043 §5: a price doesn't move by itself when a student's grade goes up. Staff see
 * every class whose new grade costs something else, and take the new price or keep the
 * old one for all of them at once.
 */
@Injectable()
export class GradeChangesService {
  private readonly logger = new Logger(GradeChangesService.name);
  /** Test seam. */
  now: () => Date = () => new Date();

  constructor(
    private readonly prisma: PrismaService,
    private readonly changes: EnrollmentChangesService,
  ) {}

  async list(authUserId: string, orgId: string): Promise<StudentGradeChangeVM[]> {
    await this.requireStaff(authUserId, orgId);
    return this.read(orgId);
  }

  async accept(
    authUserId: string,
    orgId: string,
    input: AcceptGradeChangesPayload,
  ): Promise<AcceptGradeChangesResultVM> {
    const staffId = await this.requireStaff(authUserId, orgId);
    const waiting = new Map(
      (
        await this.read(
          orgId,
          input.items.map((item) => item.enrollmentId),
        )
      ).map((row) => [row.enrollmentId, row]),
    );
    const settings = await this.prisma.orgBillingSetting.findFirst({
      where: { orgId, effectiveFrom: { lte: this.now() } },
      orderBy: { effectiveFrom: 'desc' },
      select: { rateChangeNoticeDays: true, billingTimezone: true },
    });
    const today = getLocalDate(
      this.now().toISOString(),
      settings?.billingTimezone ?? 'UTC',
    )!;
    const starts: string[] = [];
    const failed: AcceptGradeChangesResultVM['failed'] = [];
    let changed = 0;
    await inBatches(input.items, async (item) => {
      const row = waiting.get(item.enrollmentId);
      // Already recorded, by a retry or by someone else.
      if (!row) return;
      try {
        if (row.gradeId !== item.gradeId)
          throw new ConflictException(
            'The student’s grade changed again. Reload the list and check the price.',
          );
        const usesNew = item.choice === 'new' && !row.hasClassPrice;
        // ADR-018: a family gets notice before it pays more.
        const effectiveFrom = noticeEffectiveFrom({
          requestedFrom: today,
          today,
          noticeDays: settings?.rateChangeNoticeDays ?? 0,
          increases:
            usesNew && (row.usualHourlyMinor ?? 0) > (row.currentHourlyMinor ?? 0),
        });
        await this.changes.recordGrade(orgId, item.enrollmentId, staffId, {
          gradeId: item.gradeId,
          applyNewRate: usesNew,
          effectiveFrom,
          reason: usesNew
            ? 'The student changed grade: use the new grade’s price'
            : 'The student changed grade: keep the class’s price',
          operationKey: classmateKey(input.operationKey, item),
        });
        changed += 1;
        if (usesNew) starts.push(effectiveFrom);
      } catch (error) {
        if (!(error instanceof HttpException))
          this.logger.error(
            `Grade change not recorded for ${item.enrollmentId}: ${error instanceof Error ? error.message : String(error)}`,
          );
        failed.push({
          enrollmentId: item.enrollmentId,
          message:
            error instanceof HttpException
              ? error.message
              : 'This class could not be changed. Try again.',
        });
      }
    });
    starts.sort();
    return {
      startsFrom: starts[0] ?? null,
      startsBy: starts.at(-1) ?? null,
      changed,
      failed,
    };
  }

  private async requireStaff(authUserId: string, orgId: string) {
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.operate');
    if (!(await hasStaffProfile(this.prisma, orgId, staffId)))
      throw new ForbiddenException('Only staff can see what families pay.');
    return staffId;
  }

  private async read(
    orgId: string,
    enrollmentIds?: string[],
  ): Promise<StudentGradeChangeVM[]> {
    const rows = await this.prisma.$queryRaw<MovedStudent[]>`
      select * from (
        select enrollment.id as "enrollmentId", space.id as "classroomId",
               space.title as "classroomTitle",
               learner.id as "learnerProfileId", learner.display_name as "learnerName",
               tutor.display_name as "tutorName",
               coalesce((
                 select change.grade_id from public.tutoring_enrollment_changes change
                  where change.org_id = enrollment.org_id
                    and change.enrollment_id = enrollment.id and change.kind = 'grade'
                  order by change.effective_from desc, change.created_at desc limit 1
               ), enrollment.grade_id) as "recordedGradeId",
               grade.grade_id as "profileGradeId",
               (enrollment.policy_snapshot ->> 'baseMinutes')::int as "baseMinutes",
               enrollment.policy_snapshot ->> 'billingTimezone' as timezone
          from public.tutoring_enrollments enrollment
          join public.learning_spaces space
            on space.org_id = enrollment.org_id and space.id = enrollment.classroom_id
           and space.deleted_at is null and space.archived_at is null
          join public.profiles learner
            on learner.org_id = enrollment.org_id and learner.id = enrollment.learner_profile_id
          join public.child_profile_grade_level grade
            on grade.org_id = enrollment.org_id and grade.profile_id = learner.id
           and grade.deleted_at is null
          left join public.profiles tutor
            on tutor.org_id = enrollment.org_id and tutor.id = enrollment.tutor_profile_id
         where enrollment.org_id = ${orgId}::uuid
           and enrollment.status in ('active', 'paused')
           and (${enrollmentIds ?? null}::uuid[] is null
                or enrollment.id = any(${enrollmentIds ?? null}::uuid[]))
      ) moved
       where "recordedGradeId" is distinct from "profileGradeId"
       order by "learnerName", "classroomTitle", "enrollmentId"
    `;
    // The same grade can be saved in more than one spelling.
    const moved = rows.filter(
      (row) =>
        gradeOf(row.profileGradeId) !== null &&
        gradeOf(row.profileGradeId) !== gradeOf(row.recordedGradeId),
    );
    const academyCurrency = (
      await this.prisma.orgBillingSetting.findFirst({
        where: { orgId, effectiveFrom: { lte: this.now() } },
        orderBy: { effectiveFrom: 'desc' },
        select: { currency: true },
      })
    )?.currency;
    if (!academyCurrency) return [];
    const priced = await inBatches(moved, (row) =>
      this.price(orgId, academyCurrency, row),
    );
    return priced.filter((row) => row !== null);
  }

  /** Null when the new grade costs the same: there is nothing for staff to decide. */
  private async price(
    orgId: string,
    academyCurrency: string,
    row: MovedStudent,
  ): Promise<StudentGradeChangeVM | null> {
    const now = this.now();
    const gradeId = gradeOf(row.profileGradeId)!;
    const money = await readStudentMoney(this.prisma, {
      orgId,
      classroomId: row.classroomId,
      learnerProfileId: row.learnerProfileId,
      academyCurrency,
      tutorProfileId: null,
      subjectId: null,
      baseMinutes: row.baseMinutes ?? 60,
      asOf: getLocalDate(now.toISOString(), row.timezone ?? 'UTC')!,
      now,
    });
    const at = async (grade: string | null) =>
      money.usualRequest
        ? hourlyPriceOf(
            await readUsualPrice(this.prisma, { ...money.usualRequest, gradeId: grade }),
          )
        : null;
    const [before, after] = [await at(money.gradeId), await at(gradeId)];
    if (
      before?.familyMinor === after?.familyMinor &&
      before?.tutorPayMinor === after?.tutorPayMinor
    )
      return null;
    return {
      enrollmentId: row.enrollmentId,
      classroomId: row.classroomId,
      classroomTitle: row.classroomTitle,
      learnerName: row.learnerName,
      tutorName: row.tutorName,
      previousGradeId: gradeOf(row.recordedGradeId),
      gradeId,
      currency: money.billingCurrency,
      currentHourlyMinor: money.hourlyPrice?.familyMinor ?? null,
      usualHourlyMinor: after?.familyMinor ?? null,
      hasClassPrice:
        money.hourlyPrice?.source === 'student_family_price' ||
        money.hourlyPrice?.source === 'classroom_family_price',
    };
  }
}

const gradeOf = (gradeId: string | null) => parseGradeLevel(gradeId) ?? gradeId;

async function inBatches<T, R>(items: readonly T[], run: (item: T) => Promise<R>) {
  const results: R[] = [];
  for (let from = 0; from < items.length; from += AT_ONCE)
    results.push(...(await Promise.all(items.slice(from, from + AT_ONCE).map(run))));
  return results;
}

import {
  assertFamilyCurrencyAvailable,
  familyBillingCurrency,
  familyPricingFor,
} from '@iconicedu/api/modules/billing/family-currency';
import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  earliestBillingStart,
  type ActivateClassroomPayload,
  type ActivateStudentPayload,
  type ActivatedClassroomVM,
  type AddEarlierLessonsPayload,
  type ClassroomActivationDryRunVM,
  type ClassroomActivationResultVM,
  type PastLessonsBlocker,
  type PastLessonsPreviewVM,
  type PastLessonsStudentVM,
  type PreviewPastLessonsPayload,
  type TutoringPaymentOption,
} from '@iconicedu/shared-types';
import { FxRatesService } from '@iconicedu/api/modules/fx/fx-rates.service';
import { getLocalDate, getLocalTime, toUtcFromLocal } from '@iconicedu/utils';
import {
  ensureBillingAccount,
  postLedgerOperation,
} from '@iconicedu/api/modules/billing/credit-ledger.repository';
import {
  listScheduledOccurrences,
  type OccurrenceLister,
  type ScheduledOccurrence,
} from '@iconicedu/api/modules/billing/lesson-charge.reader';
import {
  agreedHourlyOf,
  readUsualPrice,
} from '@iconicedu/api/modules/billing/usual-price';
import { readEffectiveLessonQuotes } from '@iconicedu/api/modules/billing/tutoring-pricing-reader';
import { familyPayableMinor } from '@iconicedu/api/modules/billing/effective-lesson-quote';
import { requireBillingStaff } from '@iconicedu/api/modules/billing/require-billing-staff';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { policySnapshotOf, readBookingConfiguration } from './booking-configuration';
import {
  activationBlockedMessage,
  activationBlockers,
  classroomActivationIssues,
  projectedFirstDocument,
  activationDates,
  proposedBillingStartDate,
  weekdayOfLocalDate,
  type ClassroomActivationIssue,
} from './classroom-activation';
import { utcDay } from './booking-slots.service';
import { subjectKeySql } from '@iconicedu/api/lib/subjects/subject-key-sql';
import {
  readTutorPay,
  serviceFxLookup,
} from '@iconicedu/api/modules/billing/tutor-pay-fx';
import { reviewPastLessons, type PastLessonsStudent } from './past-lessons';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';

export type ClassroomActivationInput = ActivateClassroomPayload;

interface ClassroomRow {
  learningSpaceId: string;
  title: string;
  subject: string | null;
  subjectId: string | null;
  learnerProfileIds: string[];
  /** Students of the class already in billing, counted for the split of the tutor's pay. */
  billedLearnerIds: string[];
  tutorProfileIds: string[];
  scheduleCount: number;
  lessonMinutes: number | null;
}

export interface ClassroomActivationPreview {
  learningSpaceId: string;
  title: string;
  learnerProfileId: string | null;
  learnerName: string | null;
  /** ADR-043: the student's grade, which decides their price. */
  gradeId: string | null;
  group: boolean;
  tutorProfileId: string | null;
  subjectId: string | null;
  billingFamilyIds: string[];
  currency: string | null;
  paymentOption: TutoringPaymentOption | null;
  proposedBillingStartDate: string | null;
  lessonMinutes: number | null;
  /** Price of one lesson on the proposed start date, with the tutor's pay. Staff only. */
  lessonPrice: { familyPriceMinor: number; tutorPayMinor: number } | null;
  issues: ClassroomActivationIssue[];
  ready: boolean;
}

/** One student as they will be enrolled. */
interface PlannedStudent extends Omit<PastLessonsStudent, 'enrollmentId'> {
  gradeId: string | null;
  agreedHourlyMinor: number | null;
  paymentOption: TutoringPaymentOption;
  payingGuardianAccountId?: string;
  termsVersion?: string;
  creditReference?: string;
}

interface PlanCommon {
  orgId: string;
  learningSpaceId: string;
  today: string;
  timezone: string;
  billingStartDate: string;
  /** Null when no lesson before today is billed (ADR-045). */
  regularBillingFrom: string | null;
  completionCutoffDays: number;
  /** The class's lessons between the two dates. */
  occurrences: ScheduledOccurrence[];
}

interface ActivationPlan extends PlanCommon {
  tutorProfileId: string;
  subjectId: string;
  offeringId: string;
  policy: ReturnType<typeof policySnapshotOf>;
  weekday: string;
  tutorLocalTime: string;
  tutorTimezone: string;
  students: PlannedStudent[];
}

interface EarlierPlan extends PlanCommon {
  students: Array<
    PastLessonsStudent & {
      paymentOption: TutoringPaymentOption;
      creditReference?: string;
    }
  >;
  moves: Array<{ enrollmentId: string; from: string; regularBillingFrom: string }>;
}

/** Undoes a preview's writes, carrying what it found. */
class PreviewDone extends Error {
  constructor(readonly preview: PastLessonsPreviewVM) {
    super('Preview only');
  }
}

/** Three months of a large class takes a while to price, lesson by lesson. */
const REVIEW_TRANSACTION = { timeout: 60_000, maxWait: 10_000 };

const utcDate = (date: string) => new Date(`${date}T00:00:00.000Z`);

function requirePastDate(date: string, today: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date >= today)
    throw new BadRequestException('Choose a date before today.');
  if (date < earliestBillingStart(today))
    throw new BadRequestException(
      `Lessons can be billed from ${earliestBillingStart(today)} at the earliest.`,
    );
}

function creditOf(
  student: Pick<ActivateStudentPayload, 'openingCreditMinor' | 'openingCreditReference'>,
) {
  const creditMinor = student.openingCreditMinor ?? 0;
  if (creditMinor < 0 || !Number.isSafeInteger(creditMinor))
    throw new BadRequestException('Opening credit must be a whole number of minor units');
  return {
    creditMinor,
    creditReference: student.openingCreditReference?.trim() || undefined,
  };
}

function requireNoBlockers(blockers: readonly PastLessonsBlocker[]) {
  if (!blockers.length) return;
  // The reasons are in the message: the exception filter sends clients nothing else.
  throw new ConflictException({
    code: 'past_lessons_blocked',
    message: [...new Set(blockers.map((blocker) => blocker.message))].join(' '),
  });
}

function chargedCount(review: { students: PastLessonsStudentVM[] } | null) {
  return review?.students.reduce((sum, student) => sum + student.chargedCount, 0) ?? 0;
}

function pastAudit(
  regularBillingFrom: string | null,
  totals: PastLessonsStudentVM | undefined,
  pastPaymentsReviewed: boolean | undefined,
) {
  return regularBillingFrom && totals
    ? {
        regularBillingFrom,
        pastLessonsPayment: totals.payment,
        pastLessons: totals.chargedCount,
        pastLessonsMinor: totals.chargedMinor,
        pastLessonsOpen: totals.openCount,
        pastPaymentsReviewed: pastPaymentsReviewed ?? false,
      }
    : {};
}

const LIMIT = 500;
const ALREADY_BILLED = 'This student is already billed monthly in this classroom.';

/**
 * TASK-041 dry run. Lists the students of active classrooms who are not yet
 * enrolled in billing there (one per one-to-one class, each student of a group), with the billing family, currency, rate,
 * payment option and start date each would use, and every issue staff must
 * resolve first. Read-only: it writes nothing and activates nothing.
 */
@Injectable()
export class ClassroomActivationService {
  private listOccurrences: OccurrenceLister = listScheduledOccurrences;

  constructor(
    private readonly prisma: PrismaService,
    // Locks a past month's exchange rate as the lesson sweep does (ADR-026).
    @Optional() private readonly fx?: FxRatesService,
  ) {}

  /** Test seam for the schedule expansion, which otherwise calls Supabase. */
  useOccurrenceLister(lister: OccurrenceLister) {
    this.listOccurrences = lister;
  }

  async dryRun(authUserId: string, orgId: string): Promise<ClassroomActivationDryRunVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const now = new Date();
    const { previews, truncated } = await this.previews(orgId, now);
    const settings = await this.prisma.orgBillingSetting.findFirst({
      where: { orgId, effectiveFrom: { lte: now } },
      orderBy: { effectiveFrom: 'desc' },
      select: { billingTimezone: true },
    });
    const waiting = new Set(previews.map((preview) => preview.learningSpaceId));
    return {
      generatedAt: now.toISOString(),
      today: settings ? getLocalDate(now.toISOString(), settings.billingTimezone) : null,
      truncated,
      summary: {
        classrooms: previews.length,
        ready: previews.filter((preview) => preview.ready).length,
      },
      /** Checks the app cannot make: legacy balances and payment links live outside it. */
      manualChecks: [
        'Confirm each family has no open legacy payment link or balance before activation.',
      ],
      classrooms: previews,
      // A class with students still to start is finished above first.
      activated: (await this.activatedClassrooms(orgId)).filter(
        (classroom) => !waiting.has(classroom.learningSpaceId),
      ),
    };
  }

  /**
   * Shadow check (TASK-041): what monthly billing would charge for this
   * classroom in a month, from its real schedule and the rates in effect,
   * without enrolling or charging anything.
   */
  async projection(
    authUserId: string,
    orgId: string,
    learningSpaceId: string,
    input: {
      month?: string;
      paymentOption?: TutoringPaymentOption;
      learnerProfileId?: string;
    },
  ) {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const now = new Date();
    const preview = await this.preview(
      orgId,
      learningSpaceId,
      now,
      input.learnerProfileId,
    );
    if (!preview.subjectId)
      throw new ConflictException('The classroom has no subject in the catalog.');
    const config = await readBookingConfiguration(this.prisma, {
      orgId,
      subjectId: preview.subjectId,
      onDate: utcDay(now),
    });
    if (!config)
      throw new ConflictException('No class offering is published for this subject.');
    const timezone = config.settings.billingTimezone;
    const month = `${(input.month ?? preview.proposedBillingStartDate ?? '').slice(0, 7)}-01`;
    if (!/^\d{4}-\d{2}-01$/.test(month))
      throw new BadRequestException('Month must be YYYY-MM');
    const [year, monthIndex] = month.split('-').map(Number) as [number, number];
    const nextMonth = new Date(Date.UTC(year, monthIndex, 1)).toISOString().slice(0, 10);
    const occurrences = await this.occurrencesBetween(
      orgId,
      learningSpaceId,
      month,
      nextMonth,
      timezone,
    );
    const billingDates = occurrences.map(
      (occurrence) => getLocalDate(occurrence.startAt.toISOString(), timezone)!,
    );
    // ADR-035 phase 3: priced in the family's currency when one family pays.
    const currency = await familyBillingCurrency(this.prisma, {
      orgId,
      familyId:
        preview.billingFamilyIds.length === 1 ? preview.billingFamilyIds[0]! : null,
      academyCurrency: config.settings.currency,
    });
    const lessonDates = [...new Set(billingDates)];
    const quotes = await readEffectiveLessonQuotes(
      this.prisma.tutoringPricingSetting,
      {
        orgId,
        ...(await familyPricingFor(this.prisma, {
          orgId,
          currency,
          academyCurrency: config.settings.currency,
          lessonDates,
          now,
        })),
        subjectId: preview.subjectId,
        gradeId: preview.gradeId,
        qualifiedTutorProfileId: preview.tutorProfileId ?? undefined,
        classroomId: learningSpaceId,
        learnerProfileId: preview.learnerProfileId ?? undefined,
        quotedAt: now,
        baseMinutes: config.offering.baseMinutes,
        lessonMinutes: preview.lessonMinutes ?? config.offering.durationMinutes,
        pay: preview.tutorProfileId
          ? await readTutorPay(this.prisma, {
              orgId,
              tutorProfileId: preview.tutorProfileId,
              billingCurrency: currency,
              academyCurrency: config.settings.currency,
              lessonDates,
              now,
            })
          : undefined,
      },
      [...new Set(billingDates)],
    );
    const lessons = occurrences
      .map((occurrence, index) => ({
        startAt: occurrence.startAt.toISOString(),
        billingDate: billingDates[index]!,
        priceMinor: (() => {
          const snapshot = quotes.get(billingDates[index]!)?.snapshot;
          return snapshot ? familyPayableMinor(snapshot) : null;
        })(),
      }))
      .sort((a, b) => a.startAt.localeCompare(b.startAt));
    const paymentOption =
      input.paymentOption ??
      (config.offering.defaultPaymentOption as TutoringPaymentOption);
    return {
      learningSpaceId,
      month: month.slice(0, 7),
      currency,
      paymentOption,
      lessons,
      unpricedLessons: lessons.filter((lesson) => lesson.priceMinor === null).length,
      totalMinor: lessons.reduce((total, lesson) => total + (lesson.priceMinor ?? 0), 0),
      firstDocument: projectedFirstDocument(month, paymentOption, config.settings),
      issues: preview.issues,
    };
  }

  /**
   * TASK-041: starts monthly billing for an existing classroom. Records a
   * staff-confirmed booking and an enrollment for the classroom as it is (no
   * new schedule), carries any unused legacy credit over as paid credit, and
   * audits the staff member, the choices and the legacy reconciliation.
   *
   * ADR-045: with a start before today, the lessons since then are billed too. Every
   * student of a group class starts together, so each lesson is split correctly the
   * first time, and nothing is saved while a past lesson can't be charged rightly.
   */
  async activate(
    authUserId: string,
    orgId: string,
    learningSpaceId: string,
    input: ClassroomActivationInput,
  ): Promise<ClassroomActivationResultVM> {
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.operate');
    const reason = this.requireLegacyClosed(input);
    const now = new Date();
    const plan = await this.plan(orgId, learningSpaceId, input, now);
    for (const student of plan.students) this.requireTerms(student);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const enrolled = await this.enroll(tx, plan, staffId, now);
        const review = await this.review(tx, plan, enrolled, input, now);
        if (review) requireNoBlockers(review.blockers);
        for (const student of enrolled) {
          await this.postOpeningCredit(tx, {
            orgId,
            staffId,
            reason,
            operationKey: `activation:${student.enrollmentId}:opening-credit`,
            ...student,
          });
          const totals = review?.students.find(
            (row) => row.learnerProfileId === student.learnerProfileId,
          );
          await recordBillingAudit(tx, {
            orgId,
            actorKind: 'staff',
            actorId: staffId,
            action: 'classroom_billing_activated',
            targetId: student.enrollmentId,
            reason,
            requestSource: 'billing-api',
            beforeValues: { learningSpaceId, enrolled: false },
            afterValues: {
              learningSpaceId,
              learnerProfileId: student.learnerProfileId,
              billingFamilyId: student.familyId,
              paymentOption: student.paymentOption,
              billingStartDate: plan.billingStartDate,
              currency: student.currency,
              payingGuardianAccountId: student.payingGuardianAccountId ?? null,
              termsVersion: student.termsVersion ?? null,
              openingCreditMinor: student.creditMinor,
              openingCreditReference: student.creditReference ?? null,
              legacyCollectionClosed: true,
              ...pastAudit(plan.regularBillingFrom, totals, input.pastPaymentsReviewed),
            },
          });
        }
        const first = enrolled[0]!;
        return {
          enrollmentId: first.enrollmentId,
          learningSpaceId,
          paymentOption: first.paymentOption,
          billingStartDate: plan.billingStartDate,
          regularBillingFrom: plan.regularBillingFrom,
          openingCreditMinor: first.creditMinor,
          pastLessons: chargedCount(review),
        };
      }, REVIEW_TRANSACTION);
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002')
        throw new ConflictException({
          code: 'already_activated',
          message: ALREADY_BILLED,
        });
      throw error;
    }
  }

  /**
   * ADR-045 §4: every lesson a past start date would charge, and what to fix first. It
   * does the real work and then undoes it, so the figures are the ones families and
   * tutors will get. Works for a classroom awaiting activation and for one activated
   * already, whose first day would move back.
   */
  async previewPastLessons(
    authUserId: string,
    orgId: string,
    learningSpaceId: string,
    input: PreviewPastLessonsPayload,
  ): Promise<PastLessonsPreviewVM> {
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.operate');
    const now = new Date();
    const activated = await this.prisma.tutoringEnrollment.count({
      where: {
        orgId,
        classroomId: learningSpaceId,
        learnerProfileId: { in: input.students.map((row) => row.learnerProfileId) },
      },
    });
    const [first, ...classmates] = input.students;
    if (!first) throw new BadRequestException('Choose at least one student.');
    const plan = activated
      ? await this.planEarlier(orgId, learningSpaceId, input, now)
      : // How the class pays later doesn't change its past lessons.
        await this.plan(
          orgId,
          learningSpaceId,
          {
            ...first,
            paymentOption: 'lesson_credit',
            classmates: classmates.map((row) => ({
              ...row,
              paymentOption: 'lesson_credit' as const,
            })),
            billingStartDate: input.billingStartDate,
            regularBillingFrom: input.regularBillingFrom,
          },
          now,
        );
    if (!plan.regularBillingFrom)
      throw new BadRequestException('Choose a date before today to see past lessons.');
    try {
      await this.prisma.$transaction(async (tx) => {
        const students =
          'moves' in plan
            ? await this.moveStart(tx, plan)
            : await this.enroll(tx, plan, staffId, now);
        const review = (await this.review(tx, plan, students, input, now))!;
        throw new PreviewDone({
          learningSpaceId,
          billingStartDate: plan.billingStartDate,
          regularBillingFrom: plan.regularBillingFrom!,
          ...review,
        });
      }, REVIEW_TRANSACTION);
    } catch (error) {
      if (error instanceof PreviewDone) return error.preview;
      throw error;
    }
    throw new Error('The preview was not undone');
  }

  /**
   * ADR-045 §8: moves the first day billed back for a classroom activated from the list
   * that has not charged anything yet.
   */
  async addEarlierLessons(
    authUserId: string,
    orgId: string,
    learningSpaceId: string,
    input: AddEarlierLessonsPayload,
  ): Promise<ClassroomActivationResultVM> {
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.operate');
    const reason = this.requireLegacyClosed(input);
    const now = new Date();
    const plan = await this.planEarlier(orgId, learningSpaceId, input, now);
    for (const student of plan.students) this.requireCreditReference(student);
    return this.prisma.$transaction(async (tx) => {
      const students = await this.moveStart(tx, plan);
      const review = (await this.review(tx, plan, students, input, now))!;
      requireNoBlockers(review.blockers);
      for (const student of students) {
        await this.postOpeningCredit(tx, {
          orgId,
          staffId,
          reason,
          operationKey: `activation:${student.enrollmentId}:earlier-credit:${plan.billingStartDate}`,
          ...student,
        });
        const move = plan.moves.find((row) => row.enrollmentId === student.enrollmentId)!;
        await recordBillingAudit(tx, {
          orgId,
          actorKind: 'staff',
          actorId: staffId,
          action: 'classroom_past_lessons_added',
          targetId: student.enrollmentId,
          reason,
          requestSource: 'billing-api',
          beforeValues: { learningSpaceId, billingStartDate: move.from },
          afterValues: {
            learningSpaceId,
            learnerProfileId: student.learnerProfileId,
            billingStartDate: plan.billingStartDate,
            openingCreditMinor: student.creditMinor,
            openingCreditReference: student.creditReference ?? null,
            legacyCollectionClosed: true,
            ...pastAudit(
              move.regularBillingFrom,
              review.students.find(
                (row) => row.learnerProfileId === student.learnerProfileId,
              ),
              input.pastPaymentsReviewed,
            ),
          },
        });
      }
      const first = students[0]!;
      return {
        enrollmentId: first.enrollmentId,
        learningSpaceId,
        paymentOption: first.paymentOption,
        billingStartDate: plan.billingStartDate,
        regularBillingFrom: plan.regularBillingFrom,
        openingCreditMinor: first.creditMinor,
        pastLessons: chargedCount(review),
      };
    }, REVIEW_TRANSACTION);
  }

  /** Checks the choices for an activation and prices them, without writing anything. */
  private async plan(
    orgId: string,
    learningSpaceId: string,
    input: Omit<ClassroomActivationInput, 'legacyCollectionClosed' | 'reason'>,
    now: Date,
  ): Promise<ActivationPlan> {
    const { previews } = await this.previews(orgId, now, learningSpaceId);
    const chosen = [input, ...(input.classmates ?? [])].map((student) => ({
      student,
      preview: this.previewOf(previews, student.learnerProfileId),
    }));
    if (new Set(chosen.map((row) => row.preview.learnerProfileId)).size < chosen.length)
      throw new BadRequestException('Each student can be started only once.');
    const blockers = chosen.map(({ student, preview }) => ({
      preview,
      issues: activationBlockers(preview.issues, {
        billingFamilyId: student.billingFamilyId,
        billingFamilyIds: preview.billingFamilyIds,
      }),
    }));
    const blocked = blockers.flatMap((row) => row.issues);
    if (blocked.length)
      throw new ConflictException({
        code: 'activation_blocked',
        message: activationBlockedMessage(blocked),
        issues: blocked,
      });
    const { preview } = chosen[0]!;
    const config = (await readBookingConfiguration(this.prisma, {
      orgId,
      subjectId: preview.subjectId!,
      onDate: utcDay(now),
    }))!;
    const { settings, offering } = config;
    const today = getLocalDate(now.toISOString(), settings.billingTimezone)!;
    const { billingStartDate, regularBillingFrom } = activationDates(
      input,
      today,
      preview.proposedBillingStartDate!,
    );
    if (
      regularBillingFrom &&
      previews.some(
        (row) =>
          row.learnerProfileId &&
          !chosen.some((one) => one.preview.learnerProfileId === row.learnerProfileId),
      )
    )
      throw new BadRequestException(
        'Start every student of this class together to bill lessons from before today, so each lesson is split correctly.',
      );

    const [schedule] = await this.prisma.$queryRaw<
      Array<{ startAt: Date; timezone: string | null }>
    >`
      select start_at as "startAt", timezone from public.class_schedules
       where org_id = ${orgId}::uuid and source_learning_space_id = ${learningSpaceId}::uuid
         and source_kind = 'class_session' and deleted_at is null and status <> 'cancelled'
       order by created_at limit 1
    `;
    const tutorTimezone = schedule?.timezone?.trim() || settings.billingTimezone;
    const startIso = (schedule?.startAt ?? now).toISOString();

    const students: PlannedStudent[] = [];
    for (const { student, preview: row } of chosen) {
      await assertFamilyCurrencyAvailable(this.prisma, {
        orgId,
        familyId: student.billingFamilyId,
        academyCurrency: settings.currency,
        forStaff: true,
      });
      // ADR-035 phase 3: the class is billed in the family's currency, and any
      // opening credit is entered in it.
      const currency = await familyBillingCurrency(this.prisma, {
        orgId,
        familyId: student.billingFamilyId,
        academyCurrency: settings.currency,
      });
      // ADR-043 §5: from now the family pays this for an hour, whatever happens to the
      // prices it came from. A price set for the class still comes before it.
      const agreedHourlyMinor = agreedHourlyOf(
        (
          await readUsualPrice(this.prisma, {
            orgId,
            currency,
            subjectId: row.subjectId!,
            tutorProfileId: row.tutorProfileId!,
            gradeId: row.gradeId,
            baseMinutes: offering.baseMinutes,
            lessonMinutes: row.lessonMinutes ?? offering.durationMinutes,
            date: billingStartDate,
            now,
          })
        )?.snapshot,
        { group: row.group },
      );
      students.push({
        ...creditOf(student),
        learnerProfileId: row.learnerProfileId!,
        learnerName: row.learnerName,
        familyId: student.billingFamilyId,
        currency,
        gradeId: row.gradeId,
        agreedHourlyMinor,
        paymentOption:
          student.paymentOption ??
          (offering.defaultPaymentOption as TutoringPaymentOption),
        payingGuardianAccountId: student.payingGuardianAccountId,
        termsVersion: student.termsVersion?.trim() || undefined,
        payment: student.pastLessonsPayment ?? 'bill',
      });
    }
    return {
      orgId,
      learningSpaceId,
      tutorProfileId: preview.tutorProfileId!,
      subjectId: preview.subjectId!,
      offeringId: offering.id,
      policy: policySnapshotOf(config),
      weekday: weekdayOfLocalDate(getLocalDate(startIso, tutorTimezone)!),
      tutorLocalTime: getLocalTime(startIso, tutorTimezone)!,
      tutorTimezone,
      today,
      timezone: settings.billingTimezone,
      billingStartDate,
      regularBillingFrom,
      completionCutoffDays: settings.completionCutoffDays,
      occurrences: regularBillingFrom
        ? await this.occurrencesBetween(
            orgId,
            learningSpaceId,
            billingStartDate,
            regularBillingFrom,
            settings.billingTimezone,
          )
        : [],
      students,
    };
  }

  /** Checks the choices for moving an activated classroom's first day back. */
  private async planEarlier(
    orgId: string,
    learningSpaceId: string,
    input: Pick<PreviewPastLessonsPayload, 'billingStartDate' | 'students'>,
    now: Date,
  ): Promise<EarlierPlan> {
    const enrollments = await this.prisma.tutoringEnrollment.findMany({
      where: { orgId, classroomId: learningSpaceId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    if (
      !enrollments.length ||
      enrollments.some(
        (row) =>
          row.confirmationMethod !== 'staff_activation' || row.status === 'withdrawn',
      )
    )
      throw new NotFoundException('No classroom started from this list was found.');
    const { previews } = await this.previews(orgId, now, learningSpaceId);
    if (previews.some((row) => row.learnerProfileId))
      throw new ConflictException(
        'Activate the other students of this class first, so each lesson is split correctly.',
      );
    const settings = await this.prisma.orgBillingSetting.findFirst({
      where: { orgId, effectiveFrom: { lte: now } },
      orderBy: { effectiveFrom: 'desc' },
      select: { billingTimezone: true, completionCutoffDays: true },
    });
    if (!settings) throw new ConflictException('Billing is not set up yet.');
    const today = getLocalDate(now.toISOString(), settings.billingTimezone)!;
    const { billingStartDate } = input;
    requirePastDate(billingStartDate, today);
    const names = new Map(
      (
        await this.prisma.$queryRaw<Array<{ id: string; name: string | null }>>`
          select id, display_name as name from public.profiles
           where org_id = ${orgId}::uuid
             and id = any(${enrollments.map((row) => row.learnerProfileId)}::uuid[])
        `
      ).map((row) => [row.id, row.name] as const),
    );
    if (input.students.length !== enrollments.length)
      throw new BadRequestException('Answer for every student of this class.');
    const moves: EarlierPlan['moves'] = [];
    const students = enrollments.map((enrollment) => {
      const from = enrollment.billingStartDate.toISOString().slice(0, 10);
      if (billingStartDate >= from)
        throw new BadRequestException(
          `This class is already billed from ${from}. Choose an earlier date.`,
        );
      const student = input.students.find(
        (row) => row.learnerProfileId === enrollment.learnerProfileId,
      );
      if (!student)
        throw new BadRequestException('Answer for every student of this class.');
      moves.push({
        enrollmentId: enrollment.id,
        from,
        regularBillingFrom:
          enrollment.regularBillingFrom?.toISOString().slice(0, 10) ?? from,
      });
      return {
        ...creditOf(student),
        learnerProfileId: enrollment.learnerProfileId,
        learnerName: names.get(enrollment.learnerProfileId) ?? null,
        familyId: enrollment.billingFamilyId,
        currency: enrollment.billingCurrency,
        paymentOption: enrollment.paymentOption as TutoringPaymentOption,
        payment: student.pastLessonsPayment,
        enrollmentId: enrollment.id,
      };
    });
    const regularBillingFrom = moves
      .map((move) => move.regularBillingFrom)
      .reduce((latest, date) => (date > latest ? date : latest));
    return {
      orgId,
      learningSpaceId,
      today,
      timezone: settings.billingTimezone,
      billingStartDate,
      regularBillingFrom,
      completionCutoffDays: settings.completionCutoffDays,
      occurrences: await this.occurrencesBetween(
        orgId,
        learningSpaceId,
        billingStartDate,
        regularBillingFrom,
        settings.billingTimezone,
      ),
      students,
      moves,
    };
  }

  /** Saves a booking and an enrollment for each student of the plan. */
  private async enroll(
    tx: Prisma.TransactionClient,
    plan: ActivationPlan,
    staffId: string,
    now: Date,
  ) {
    const { orgId, learningSpaceId, billingStartDate, regularBillingFrom } = plan;
    await this.lockClassroom(tx, orgId, learningSpaceId);
    if (regularBillingFrom) {
      const [charged] = await tx.$queryRaw<Array<{ id: string }>>`
        select id from public.lesson_charges
         where org_id = ${orgId}::uuid and classroom_id = ${learningSpaceId}::uuid
           and billing_date >= ${billingStartDate}::date
         limit 1
      `;
      if (charged)
        throw new ConflictException(
          'A classmate was already charged for lessons since that date. Start this student from today or later.',
        );
    }
    const enrolled: Array<PlannedStudent & { enrollmentId: string }> = [];
    for (const student of plan.students) {
      const { learnerProfileId, paymentOption } = student;
      const existing = await tx.tutoringEnrollment.findFirst({
        where: { orgId, classroomId: learningSpaceId, learnerProfileId },
        select: { id: true },
      });
      if (existing)
        throw new ConflictException({
          code: 'already_activated',
          message: ALREADY_BILLED,
        });
      if (paymentOption === 'pay_after')
        await this.requirePayer(
          tx,
          orgId,
          student.familyId,
          student.payingGuardianAccountId!,
        );
      const quote = {
        lessons: [],
        firstPurchaseOptions: [],
        payAfterEstimate: null,
        payAfterTerms: null,
        skippedForClosure: [],
        slotQuoteVersion: 'activation',
        policy: plan.policy,
        activation: { learningSpaceId, learnerProfileId, billingStartDate },
      };
      const firstPurchase = paymentOption === 'lesson_credit' ? 'first_lesson' : null;
      const common = {
        orgId,
        billingFamilyId: student.familyId,
        learnerProfileId,
        tutorProfileId: plan.tutorProfileId,
        subjectId: plan.subjectId,
        offeringId: plan.offeringId,
        paymentOption,
        firstPurchase,
      };
      const hold = await tx.bookingHold.create({
        data: {
          ...common,
          operationKey: `activation:${learningSpaceId}:${learnerProfileId}`,
          weekday: plan.weekday,
          tutorLocalTime: plan.tutorLocalTime,
          tutorTimezone: plan.tutorTimezone,
          currency: student.currency,
          gradeId: student.gradeId,
          agreedHourlyMinor: student.agreedHourlyMinor,
          quoteVersion: createHash('sha256').update(JSON.stringify(quote)).digest('hex'),
          quote: quote as unknown as Prisma.InputJsonValue,
          status: 'confirmed',
          createdAt: now,
          expiresAt: new Date(now.getTime() + 1000),
          resolvedAt: now,
          createdByKind: 'staff',
          createdByAccountId: staffId,
        },
      });
      const enrollment = await tx.tutoringEnrollment.create({
        data: {
          ...common,
          holdId: hold.id,
          billingCurrency: hold.currency,
          billingStartDate: utcDate(billingStartDate),
          regularBillingFrom: regularBillingFrom ? utcDate(regularBillingFrom) : null,
          pastLessonsPayment: regularBillingFrom ? student.payment : null,
          policySnapshot: plan.policy as unknown as Prisma.InputJsonValue,
          quote: {},
          payingGuardianAccountId:
            paymentOption === 'pay_after' ? student.payingGuardianAccountId! : null,
          acceptedTermsVersion:
            paymentOption === 'pay_after' ? student.termsVersion! : null,
          confirmedByKind: 'staff',
          confirmedByAccountId: staffId,
          confirmationMethod: 'staff_activation',
          classroomId: learningSpaceId,
          provisioningStatus: 'provisioned',
          provisionedAt: now,
        },
        select: { id: true },
      });
      enrolled.push({ ...student, enrollmentId: enrollment.id });
    }
    return enrolled;
  }

  private async moveStart(tx: Prisma.TransactionClient, plan: EarlierPlan) {
    const { orgId, learningSpaceId } = plan;
    await this.lockClassroom(tx, orgId, learningSpaceId);
    const charged = await tx.lessonCharge.findFirst({
      where: { orgId, classroomId: learningSpaceId },
      select: { id: true },
    });
    if (charged)
      throw new ConflictException(
        'Lessons of this class were already charged, so its first day can’t move.',
      );
    for (const move of plan.moves) {
      const student = plan.students.find(
        (row) => row.enrollmentId === move.enrollmentId,
      )!;
      const { count } = await tx.tutoringEnrollment.updateMany({
        where: { id: move.enrollmentId, orgId, billingStartDate: utcDate(move.from) },
        data: {
          billingStartDate: utcDate(plan.billingStartDate),
          regularBillingFrom: utcDate(move.regularBillingFrom),
          pastLessonsPayment: student.payment,
        },
      });
      if (!count)
        throw new ConflictException('This class changed meanwhile. Check it again.');
      // The day before the old start was read once as "not billed yet": read it again.
      await tx.$executeRaw`
        update public.lesson_billing_states set next_check_at = now()
         where org_id = ${orgId}::uuid and enrollment_id = ${move.enrollmentId}::uuid
           and status = 'outside_billing'
      `;
    }
    return plan.students;
  }

  private async review(
    tx: Prisma.TransactionClient,
    plan: PlanCommon,
    students: PastLessonsStudent[],
    input: { pastPaymentsReviewed?: boolean },
    now: Date,
  ) {
    if (!plan.regularBillingFrom) return null;
    return reviewPastLessons(tx, {
      orgId: plan.orgId,
      learningSpaceId: plan.learningSpaceId,
      billingStartDate: plan.billingStartDate,
      regularBillingFrom: plan.regularBillingFrom,
      today: plan.today,
      timezone: plan.timezone,
      completionCutoffDays: plan.completionCutoffDays,
      occurrences: plan.occurrences,
      students,
      pastPaymentsReviewed: input.pastPaymentsReviewed ?? false,
      now,
      fxLookup: this.fx
        ? serviceFxLookup((base, at, org) => this.fx!.ratesFor(base, at, org))
        : undefined,
    });
  }

  private async occurrencesBetween(
    orgId: string,
    learningSpaceId: string,
    from: string,
    to: string,
    timezone: string,
  ) {
    const start = new Date(toUtcFromLocal(from, '00:00', timezone)!);
    const end = new Date(toUtcFromLocal(to, '00:00', timezone)!);
    const occurrences = await this.listOccurrences(
      orgId,
      await this.scheduleIds(orgId, learningSpaceId),
      start,
      end,
    );
    return occurrences
      .filter((occurrence) => occurrence.startAt >= start && occurrence.startAt < end)
      .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  }

  private async scheduleIds(orgId: string, learningSpaceId: string) {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      select id from public.class_schedules
       where org_id = ${orgId}::uuid and source_learning_space_id = ${learningSpaceId}::uuid
         and source_kind = 'class_session' and deleted_at is null
    `;
    return rows.map((row) => row.id);
  }

  private async lockClassroom(
    tx: Prisma.TransactionClient,
    orgId: string,
    learningSpaceId: string,
  ) {
    await tx.$queryRaw`
      select id from public.learning_spaces
       where org_id = ${orgId}::uuid and id = ${learningSpaceId}::uuid for update
    `;
  }

  private requireLegacyClosed(input: {
    legacyCollectionClosed: boolean;
    reason: string;
  }) {
    if (!input.legacyCollectionClosed)
      throw new BadRequestException(
        'Close the legacy payment link and balance before activating, so the family is not charged twice.',
      );
    const reason = input.reason.trim();
    if (!reason) throw new BadRequestException('A reason is required');
    return reason;
  }

  private requireTerms(student: PlannedStudent) {
    if (
      student.paymentOption === 'pay_after' &&
      (!student.payingGuardianAccountId || !student.termsVersion)
    )
      throw new BadRequestException(
        'Pay after lessons needs the paying guardian and the terms they accepted.',
      );
    this.requireCreditReference(student);
  }

  private requireCreditReference(student: {
    creditMinor: number;
    creditReference?: string;
  }) {
    if (student.creditMinor > 0 && !student.creditReference)
      throw new BadRequestException('Opening credit needs its legacy reference');
  }

  private async postOpeningCredit(
    tx: Prisma.TransactionClient,
    input: {
      orgId: string;
      staffId: string;
      reason: string;
      operationKey: string;
      familyId: string;
      currency: string;
      creditMinor: number;
      creditReference?: string;
    },
  ) {
    if (input.creditMinor <= 0) return;
    const { orgId, familyId, currency } = input;
    const account = await ensureBillingAccount(tx, { orgId, familyId, currency });
    await postLedgerOperation(tx, {
      orgId,
      billingAccountId: account.id,
      operationKey: input.operationKey,
      operation: {
        type: 'staff_adjustment',
        credit: 'paid',
        deltaMinor: input.creditMinor,
      },
      actor: { kind: 'staff', id: input.staffId },
      reason: `Opening credit carried over from legacy billing: ${input.reason}`,
      externalReference: input.creditReference,
      requestSource: 'classroom-activation',
    });
  }

  /** Activated classrooms with nothing charged, whose first day can still move back. */
  private async activatedClassrooms(orgId: string): Promise<ActivatedClassroomVM[]> {
    const rows = await this.prisma.$queryRaw<
      Array<
        ActivatedClassroomVM['students'][number] & {
          learningSpaceId: string;
          title: string;
          billingStartDate: string;
        }
      >
    >`
      select space.id as "learningSpaceId", space.title,
             to_char(enrollment.billing_start_date, 'YYYY-MM-DD') as "billingStartDate",
             enrollment.learner_profile_id as "learnerProfileId",
             learner.display_name as "learnerName",
             enrollment.billing_family_id as "billingFamilyId",
             enrollment.billing_currency as currency,
             enrollment.past_lessons_payment as "pastLessonsPayment"
        from public.tutoring_enrollments enrollment
        join public.learning_spaces space
          on space.org_id = enrollment.org_id and space.id = enrollment.classroom_id
        left join public.profiles learner
          on learner.org_id = enrollment.org_id and learner.id = enrollment.learner_profile_id
       where enrollment.org_id = ${orgId}::uuid
         and space.deleted_at is null and space.archived_at is null
         and not exists (
           select 1 from public.tutoring_enrollments other
            where other.org_id = space.org_id and other.classroom_id = space.id
              and (other.confirmation_method <> 'staff_activation'
                   or other.status = 'withdrawn'))
         and not exists (
           select 1 from public.lesson_charges charge
            where charge.org_id = space.org_id and charge.classroom_id = space.id)
       order by space.title, space.id, learner.display_name
       limit ${LIMIT}
    `;
    const classrooms = new Map<string, ActivatedClassroomVM>();
    for (const { learningSpaceId, title, billingStartDate, ...student } of rows) {
      const classroom = classrooms.get(learningSpaceId) ?? {
        learningSpaceId,
        title,
        billingStartDate,
        students: [],
      };
      // A new first day must come before every student's.
      if (billingStartDate < classroom.billingStartDate)
        classroom.billingStartDate = billingStartDate;
      classroom.students.push(student);
      classrooms.set(learningSpaceId, classroom);
    }
    return [...classrooms.values()];
  }

  /** The paying guardian must hold billing permission in the chosen family. */
  private async requirePayer(
    tx: Prisma.TransactionClient,
    orgId: string,
    familyId: string,
    accountId: string,
  ) {
    const [payer] = await tx.$queryRaw<Array<{ id: string }>>`
      select guardian.id from public.accounts guardian
        join public.family_links link on link.org_id = guardian.org_id
         and link.guardian_account_id = guardian.id and link.deleted_at is null
         and (link.permissions_scope is null or 'billing' = any(link.permissions_scope))
       where guardian.org_id = ${orgId}::uuid and guardian.id = ${accountId}::uuid
         and link.family_id = ${familyId}::uuid and guardian.deleted_at is null
       limit 1
    `;
    if (!payer)
      throw new BadRequestException(
        'The paying guardian must manage billing for that family.',
      );
  }

  private async preview(
    orgId: string,
    learningSpaceId: string,
    now: Date,
    learnerProfileId?: string,
  ) {
    const { previews } = await this.previews(orgId, now, learningSpaceId);
    return this.previewOf(previews, learnerProfileId);
  }

  private previewOf(previews: ClassroomActivationPreview[], learnerProfileId?: string) {
    if (!learnerProfileId && previews.length > 1)
      throw new BadRequestException('Choose which student of this class to start.');
    const preview = learnerProfileId
      ? previews.find((row) => row.learnerProfileId === learnerProfileId)
      : previews[0];
    if (!preview)
      throw new NotFoundException('No active classroom awaiting activation was found.');
    return preview;
  }

  private async previews(orgId: string, now: Date, learningSpaceId?: string) {
    const rows = await this.prisma.$queryRaw<ClassroomRow[]>`
      select space.id as "learningSpaceId", space.title,
             space.subject, catalog.id as "subjectId",
             coalesce(array_agg(distinct profile.id) filter (where profile.kind = 'child'), '{}')
               as "learnerProfileIds",
             array(select enrollment.learner_profile_id from public.tutoring_enrollments enrollment
                    where enrollment.org_id = space.org_id and enrollment.classroom_id = space.id)
               as "billedLearnerIds",
             coalesce(array_agg(distinct profile.id) filter (where profile.kind = 'educator'), '{}')
               as "tutorProfileIds",
             (select count(*)::int from public.class_schedules schedule
               where schedule.org_id = space.org_id and schedule.source_learning_space_id = space.id
                 and schedule.source_kind = 'class_session' and schedule.deleted_at is null
                 and schedule.status <> 'cancelled') as "scheduleCount",
             (select (extract(epoch from (schedule.end_at - schedule.start_at)) / 60)::int
                from public.class_schedules schedule
               where schedule.org_id = space.org_id and schedule.source_learning_space_id = space.id
                 and schedule.source_kind = 'class_session' and schedule.deleted_at is null
               order by schedule.created_at limit 1) as "lessonMinutes"
        from public.learning_spaces space
        left join public.learning_space_participants participant
          on participant.org_id = space.org_id and participant.learning_space_id = space.id
         and participant.deleted_at is null
        left join public.profiles profile
          on profile.org_id = participant.org_id and profile.id = participant.profile_id
         and profile.deleted_at is null
        left join public.org_subject_catalog catalog
          on catalog.org_id = space.org_id and catalog.deleted_at is null
         and catalog.subject_key = ${subjectKeySql('space.subject')}
       where space.org_id = ${orgId}::uuid and space.deleted_at is null
         and space.archived_at is null and space.status = 'active'
         and (${learningSpaceId ?? null}::uuid is null or space.id = ${learningSpaceId ?? null}::uuid)
       group by space.id, catalog.id
      -- A class with no student is listed until it has one, unless billing once covered it.
      having not exists (
               select 1 from public.tutoring_enrollments enrollment
                where enrollment.org_id = space.org_id and enrollment.classroom_id = space.id)
          or count(*) filter (where profile.kind = 'child' and not exists (
               select 1 from public.tutoring_enrollments enrollment
                where enrollment.org_id = space.org_id and enrollment.classroom_id = space.id
                  and enrollment.learner_profile_id = profile.id)) > 0
       order by space.title, space.id
       limit ${LIMIT}
    `;
    const learnerIds = [...new Set(rows.flatMap((row) => row.learnerProfileIds))];
    const families = learnerIds.length
      ? await this.prisma.$queryRaw<
          Array<{ learnerProfileId: string; familyId: string }>
        >`
          select distinct learner.id as "learnerProfileId", link.family_id as "familyId"
            from public.profiles learner
            join public.family_links link
              on link.org_id = learner.org_id and link.child_account_id = learner.account_id
             and link.deleted_at is null
             and (link.permissions_scope is null or 'billing' = any(link.permissions_scope))
            join public.families family
              on family.org_id = link.org_id and family.id = link.family_id and family.deleted_at is null
           where learner.org_id = ${orgId}::uuid and learner.id = any(${learnerIds}::uuid[])
        `
      : [];

    const learners = new Map(
      learnerIds.length
        ? (
            await this.prisma.$queryRaw<
              Array<{ id: string; name: string | null; gradeId: string | null }>
            >`
              select profile.id, profile.display_name as name, grade.grade_id as "gradeId"
                from public.profiles profile
                left join public.child_profile_grade_level grade
                  on grade.org_id = profile.org_id and grade.profile_id = profile.id
                 and grade.deleted_at is null
               where profile.org_id = ${orgId}::uuid and profile.id = any(${learnerIds}::uuid[])`
          ).map((row) => [row.id, row] as const)
        : [],
    );

    const previews: ClassroomActivationPreview[] = [];
    const students = rows.flatMap((row) => {
      const waiting = row.learnerProfileIds.filter(
        (id) => !row.billedLearnerIds.includes(id),
      );
      const names = waiting.sort((a, b) =>
        (learners.get(a)?.name ?? '').localeCompare(learners.get(b)?.name ?? ''),
      );
      return (names.length ? names : [null]).map((learnerProfileId) => ({
        row,
        learnerProfileId,
      }));
    });
    for (const { row, learnerProfileId } of students) {
      const gradeId =
        (learnerProfileId && learners.get(learnerProfileId)?.gradeId) || null;
      const tutorProfileId =
        row.tutorProfileIds.length === 1 ? row.tutorProfileIds[0]! : null;
      const billingFamilyIds = learnerProfileId
        ? families
            .filter((family) => family.learnerProfileId === learnerProfileId)
            .map((family) => family.familyId)
            .sort()
        : [];
      const config = row.subjectId
        ? await readBookingConfiguration(this.prisma, {
            orgId,
            subjectId: row.subjectId,
            onDate: utcDay(now),
          })
        : null;
      const startDate = config
        ? proposedBillingStartDate(now, config.settings.billingTimezone)
        : null;
      let lessonPrice: ClassroomActivationPreview['lessonPrice'] = null;
      // ADR-035 phase 3: priced in the family's currency when one family pays.
      const currency = config
        ? await familyBillingCurrency(this.prisma, {
            orgId,
            familyId: billingFamilyIds.length === 1 ? billingFamilyIds[0]! : null,
            academyCurrency: config.settings.currency,
          })
        : null;
      if (config && currency && startDate && row.subjectId) {
        const quotes = await readEffectiveLessonQuotes(
          this.prisma.tutoringPricingSetting,
          {
            orgId,
            ...(await familyPricingFor(this.prisma, {
              orgId,
              currency,
              academyCurrency: config.settings.currency,
              lessonDates: [startDate],
              now,
            })),
            subjectId: row.subjectId,
            gradeId,
            qualifiedTutorProfileId: tutorProfileId ?? undefined,
            classroomId: row.learningSpaceId,
            learnerProfileId: learnerProfileId ?? undefined,
            // The tutor's pay for a class is split with the students already in billing.
            ...(row.billedLearnerIds.length
              ? {
                  payShares: new Map([
                    [
                      startDate,
                      {
                        count: row.billedLearnerIds.length + 1,
                        index: row.billedLearnerIds.length,
                      },
                    ],
                  ]),
                }
              : {}),
            quotedAt: now,
            baseMinutes: config.offering.baseMinutes,
            lessonMinutes: row.lessonMinutes ?? config.offering.durationMinutes,
            pay: tutorProfileId
              ? await readTutorPay(this.prisma, {
                  orgId,
                  tutorProfileId,
                  billingCurrency: currency,
                  academyCurrency: config.settings.currency,
                  lessonDates: [startDate],
                  now,
                })
              : undefined,
          },
          [startDate],
        );
        const quote = quotes.get(startDate);
        if (quote)
          lessonPrice = {
            familyPriceMinor: familyPayableMinor(quote.snapshot),
            tutorPayMinor: quote.snapshot.tutorPayMinor,
          };
      }
      const issues = classroomActivationIssues({
        learnerProfileId,
        gradeId,
        tutorProfileIds: row.tutorProfileIds,
        billingFamilyIds,
        scheduleCount: row.scheduleCount,
        subjectId: row.subjectId,
        offered: Boolean(config),
        priced: Boolean(lessonPrice),
      });
      previews.push({
        learningSpaceId: row.learningSpaceId,
        title: row.title,
        learnerProfileId,
        learnerName: (learnerProfileId && learners.get(learnerProfileId)?.name) || null,
        gradeId,
        group: new Set([...row.learnerProfileIds, ...row.billedLearnerIds]).size > 1,
        tutorProfileId,
        subjectId: row.subjectId,
        billingFamilyIds,
        currency,
        paymentOption:
          (config?.offering.defaultPaymentOption as TutoringPaymentOption) ?? null,
        proposedBillingStartDate: startDate,
        lessonMinutes: row.lessonMinutes,
        lessonPrice,
        issues,
        ready: issues.length === 0,
      });
    }
    return { previews, truncated: rows.length === LIMIT };
  }
}

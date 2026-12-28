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
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  ClassroomActivationDryRunVM,
  ClassroomActivationResultVM,
  TutoringPaymentOption,
} from '@iconicedu/shared-types';
import { getLocalDate, getLocalTime, toUtcFromLocal } from '@iconicedu/utils';
import {
  ensureBillingAccount,
  postLedgerOperation,
} from '@iconicedu/api/modules/billing/credit-ledger.repository';
import {
  listScheduledOccurrences,
  type OccurrenceLister,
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
  proposedBillingStartDate,
  weekdayOfLocalDate,
  type ClassroomActivationIssue,
} from './classroom-activation';
import { utcDay } from './booking-slots.service';
import { subjectKeySql } from '@iconicedu/api/lib/subjects/subject-key-sql';
import { readTutorPay } from '@iconicedu/api/modules/billing/tutor-pay-fx';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';

export interface ClassroomActivationInput {
  /** The student to start; needed when several of the class await billing (ADR-042 §4). */
  learnerProfileId?: string;
  billingFamilyId: string;
  paymentOption?: TutoringPaymentOption;
  /** YYYY-MM-DD in the billing timezone; lessons before it are never charged. */
  billingStartDate?: string;
  /** Pay-after only: the guardian who agreed to pay and the terms they accepted. */
  payingGuardianAccountId?: string;
  termsVersion?: string;
  /** Unused legacy credit carried over as paid credit, with its legacy reference. */
  openingCreditMinor?: number;
  openingCreditReference?: string;
  /** Staff confirm the legacy payment link and balance are closed (no double collection). */
  legacyCollectionClosed: boolean;
  reason: string;
}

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

  constructor(private readonly prisma: PrismaService) {}

  /** Test seam for the schedule expansion, which otherwise calls Supabase. */
  useOccurrenceLister(lister: OccurrenceLister) {
    this.listOccurrences = lister;
  }

  async dryRun(authUserId: string, orgId: string): Promise<ClassroomActivationDryRunVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const now = new Date();
    const { previews, truncated } = await this.previews(orgId, now);
    return {
      generatedAt: now.toISOString(),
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
    const from = new Date(toUtcFromLocal(month, '00:00', timezone)!);
    const to = new Date(toUtcFromLocal(nextMonth, '00:00', timezone)!);
    const schedules = await this.prisma.$queryRaw<Array<{ id: string }>>`
      select id from public.class_schedules
       where org_id = ${orgId}::uuid and source_learning_space_id = ${learningSpaceId}::uuid
         and source_kind = 'class_session' and deleted_at is null
    `;
    const occurrences = (
      await this.listOccurrences(
        orgId,
        schedules.map((row) => row.id),
        from,
        to,
      )
    ).filter((occurrence) => occurrence.startAt >= from && occurrence.startAt < to);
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
   * Lessons before the billing start date are never charged.
   */
  async activate(
    authUserId: string,
    orgId: string,
    learningSpaceId: string,
    input: ClassroomActivationInput,
  ): Promise<ClassroomActivationResultVM> {
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.operate');
    if (!input.legacyCollectionClosed)
      throw new BadRequestException(
        'Close the legacy payment link and balance before activating, so the family is not charged twice.',
      );
    const reason = input.reason.trim();
    if (!reason) throw new BadRequestException('A reason is required');
    const now = new Date();
    const preview = await this.preview(
      orgId,
      learningSpaceId,
      now,
      input.learnerProfileId,
    );
    const blockers = activationBlockers(preview.issues, {
      billingFamilyId: input.billingFamilyId,
      billingFamilyIds: preview.billingFamilyIds,
    });
    if (blockers.length)
      throw new ConflictException({
        code: 'activation_blocked',
        message: activationBlockedMessage(blockers),
        issues: blockers,
      });
    const config = (await readBookingConfiguration(this.prisma, {
      orgId,
      subjectId: preview.subjectId!,
      onDate: utcDay(now),
    }))!;
    const { settings, offering } = config;
    await assertFamilyCurrencyAvailable(this.prisma, {
      orgId,
      familyId: input.billingFamilyId,
      academyCurrency: settings.currency,
      forStaff: true,
    });
    const paymentOption =
      input.paymentOption ?? (offering.defaultPaymentOption as TutoringPaymentOption);
    const today = getLocalDate(now.toISOString(), settings.billingTimezone)!;
    const billingStartDate = input.billingStartDate ?? preview.proposedBillingStartDate!;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(billingStartDate) || billingStartDate < today)
      throw new BadRequestException('The billing start date must be today or later.');
    const termsVersion = input.termsVersion?.trim();
    if (
      paymentOption === 'pay_after' &&
      (!input.payingGuardianAccountId || !termsVersion)
    )
      throw new BadRequestException(
        'Pay after lessons needs the paying guardian and the terms they accepted.',
      );
    const openingCredit = input.openingCreditMinor ?? 0;
    const openingReference = input.openingCreditReference?.trim();
    if (openingCredit < 0 || !Number.isSafeInteger(openingCredit))
      throw new BadRequestException(
        'Opening credit must be a whole number of minor units',
      );
    if (openingCredit > 0 && !openingReference)
      throw new BadRequestException('Opening credit needs its legacy reference');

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
    const weekday = weekdayOfLocalDate(getLocalDate(startIso, tutorTimezone)!);
    const tutorLocalTime = getLocalTime(startIso, tutorTimezone)!;
    const policy = policySnapshotOf(config);
    const quote = {
      lessons: [],
      firstPurchaseOptions: [],
      payAfterEstimate: null,
      payAfterTerms: null,
      skippedForClosure: [],
      slotQuoteVersion: 'activation',
      policy,
      activation: {
        learningSpaceId,
        learnerProfileId: preview.learnerProfileId,
        billingStartDate,
      },
    };
    const quoteVersion = createHash('sha256').update(JSON.stringify(quote)).digest('hex');

    // ADR-035 phase 3: the class is billed in the family's currency, and any
    // opening credit is entered in it.
    const currency = await familyBillingCurrency(this.prisma, {
      orgId,
      familyId: input.billingFamilyId,
      academyCurrency: settings.currency,
    });
    // ADR-043 §5: from now the family pays this for an hour, whatever happens to the
    // prices it came from. A price set for the class still comes before it.
    const agreedHourlyMinor = agreedHourlyOf(
      (
        await readUsualPrice(this.prisma, {
          orgId,
          currency,
          subjectId: preview.subjectId!,
          tutorProfileId: preview.tutorProfileId!,
          gradeId: preview.gradeId,
          baseMinutes: offering.baseMinutes,
          lessonMinutes: preview.lessonMinutes ?? offering.durationMinutes,
          date: billingStartDate,
          now,
        })
      )?.snapshot,
      { group: preview.group },
    );
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          select id from public.learning_spaces
           where org_id = ${orgId}::uuid and id = ${learningSpaceId}::uuid for update
        `;
        const existing = await tx.tutoringEnrollment.findFirst({
          where: {
            orgId,
            classroomId: learningSpaceId,
            learnerProfileId: preview.learnerProfileId!,
          },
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
            input.billingFamilyId,
            input.payingGuardianAccountId!,
          );
        const firstPurchase = paymentOption === 'lesson_credit' ? 'first_lesson' : null;
        const hold = await tx.bookingHold.create({
          data: {
            orgId,
            operationKey: `activation:${learningSpaceId}:${preview.learnerProfileId!}`,
            billingFamilyId: input.billingFamilyId,
            learnerProfileId: preview.learnerProfileId!,
            tutorProfileId: preview.tutorProfileId!,
            subjectId: preview.subjectId!,
            offeringId: offering.id,
            paymentOption,
            firstPurchase,
            weekday,
            tutorLocalTime,
            tutorTimezone,
            currency: currency,
            gradeId: preview.gradeId,
            agreedHourlyMinor,
            quoteVersion,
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
            orgId,
            holdId: hold.id,
            billingCurrency: hold.currency,
            billingFamilyId: input.billingFamilyId,
            learnerProfileId: preview.learnerProfileId!,
            tutorProfileId: preview.tutorProfileId!,
            subjectId: preview.subjectId!,
            offeringId: offering.id,
            paymentOption,
            firstPurchase,
            billingStartDate: new Date(`${billingStartDate}T00:00:00.000Z`),
            policySnapshot: policy as unknown as Prisma.InputJsonValue,
            quote: {},
            payingGuardianAccountId:
              paymentOption === 'pay_after' ? input.payingGuardianAccountId! : null,
            acceptedTermsVersion: paymentOption === 'pay_after' ? termsVersion! : null,
            confirmedByKind: 'staff',
            confirmedByAccountId: staffId,
            confirmationMethod: 'staff_activation',
            classroomId: learningSpaceId,
            provisioningStatus: 'provisioned',
            provisionedAt: now,
          },
          select: { id: true },
        });
        if (openingCredit > 0) {
          const account = await ensureBillingAccount(tx, {
            orgId,
            familyId: input.billingFamilyId,
            currency: currency,
          });
          await postLedgerOperation(tx, {
            orgId,
            billingAccountId: account.id,
            operationKey: `activation:${enrollment.id}:opening-credit`,
            operation: {
              type: 'staff_adjustment',
              credit: 'paid',
              deltaMinor: openingCredit,
            },
            actor: { kind: 'staff', id: staffId },
            reason: `Opening credit carried over from legacy billing: ${reason}`,
            externalReference: openingReference,
            requestSource: 'classroom-activation',
          });
        }
        await recordBillingAudit(tx, {
          orgId,
          actorKind: 'staff',
          actorId: staffId,
          action: 'classroom_billing_activated',
          targetId: enrollment.id,
          reason,
          requestSource: 'billing-api',
          beforeValues: { learningSpaceId, enrolled: false },
          afterValues: {
            learningSpaceId,
            learnerProfileId: preview.learnerProfileId,
            billingFamilyId: input.billingFamilyId,
            paymentOption,
            billingStartDate,
            currency: currency,
            payingGuardianAccountId: input.payingGuardianAccountId ?? null,
            termsVersion: termsVersion ?? null,
            openingCreditMinor: openingCredit,
            openingCreditReference: openingReference ?? null,
            legacyCollectionClosed: true,
          },
        });
        return {
          enrollmentId: enrollment.id,
          learningSpaceId,
          paymentOption,
          billingStartDate,
          openingCreditMinor: openingCredit,
        };
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002')
        throw new ConflictException({
          code: 'already_activated',
          message: ALREADY_BILLED,
        });
      throw error;
    }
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

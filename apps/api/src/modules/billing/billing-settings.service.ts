import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isValidTimezone } from '@iconicedu/utils';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { requireBillingStaff } from './require-billing-staff';
import { parsePricingDate } from './tutoring-pricing-reader';

export interface BillingSettingsSubmission {
  effectiveFrom: string;
  currency: string;
  billingTimezone: string;
  reason: string;
  selfHoldMinutes?: number;
  staffHoldHours?: number;
  noticeWindowDays?: number;
  completionCutoffDays?: number;
  dueWindowDays?: number;
  gracePeriodDays?: number;
  refundTargetBusinessDays?: number;
  paymentAllowanceWeeks?: number;
  newClassNoticeDays?: number;
  /** Days of notice before a classroom rate change raises an enrolled family's price. */
  rateChangeNoticeDays?: number;
  monthEndReview?: 'auto_send' | 'staff_review';
  /** TASK-030 */
  tutorPayTiming?: 'on_delivery' | 'on_collection';
  shortLessonPolicy?: 'cover_up' | 'prorate';
  coverUpDeadlineDays?: number;
  tutorsSeeFamilyPrice?: boolean;
  /** Stripe Checkout Adaptive Pricing for families paying in another currency. */
  adaptivePricing?: boolean;
  /** Bounds families choose credit top-ups and auto-reload within. */
  creditTopUpMinMinor?: number;
  creditTopUpMaxMinor?: number;
  autoReloadWeeklyCapMaxMinor?: number;
  autoReloadMaxPerDay?: number;
}

export interface ClassOfferingSubmission {
  effectiveFrom: string;
  reason: string;
  subjectId?: string;
  durationMinutes: number;
  baseMinutes: number;
  bookingHorizonWeeks?: number;
  newClassNoticeDays?: number;
  cancellationCutoffHours?: number;
  lateCancellationBillable?: boolean;
  /** #370: late cancellations forgiven per class and month, the make-up window and the tutor's share. */
  lateCancelAllowancePerMonth?: number;
  lateCancelMakeUpDays?: number;
  lateCancelTutorShareBps?: number;
  /** Hours from now before the earliest time a family can move a lesson to. */
  familyMoveNoticeHours?: number;
  noShowBillable?: boolean;
  defaultPaymentOption: 'lesson_credit' | 'pay_after';
  allowedFirstPurchases: Array<
    'first_lesson' | 'rest_of_month' | 'this_and_next_month' | 'lesson_count'
  >;
  defaultFirstPurchase: ClassOfferingSubmission['allowedFirstPurchases'][number];
  firstPurchaseLessonCount?: number;
  /** Hosted meeting provider for classrooms booked under this offering. */
  meetingProvider: 'daily' | 'zoom';
  meetingMode?: 'video' | 'audio';
  /** TASK-033: one trial lesson per learner and subject; free unless a price is set. */
  trialEnabled?: boolean;
  trialPriceMinor?: number;
  introductoryOffer?: 'none' | 'first_recurring_lesson_free' | 'first_week_free';
}

function requireEffectiveDate(date: string) {
  try {
    return parsePricingDate(date);
  } catch {
    throw new BadRequestException('Invalid effective date');
  }
}

const optionalBigInt = (value: number | undefined) =>
  value === undefined ? undefined : BigInt(value);

function rethrowConflict(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    throw new ConflictException('A setting already exists for this effective date');
  }
  throw error;
}

/** Effective-dated tenant billing rules and class offerings (REQ-013, TASK-001, TASK-027). */
@Injectable()
export class BillingSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async publishSettings(
    authUserId: string,
    orgId: string,
    input: BillingSettingsSubmission,
  ) {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.settings');
    const effectiveFrom = requireEffectiveDate(input.effectiveFrom);
    if (!isValidTimezone(input.billingTimezone))
      throw new BadRequestException('Invalid billing timezone');
    const minTopUp = input.creditTopUpMinMinor ?? 1000;
    const maxTopUp = input.creditTopUpMaxMinor ?? 100_000;
    if (maxTopUp < minTopUp)
      throw new BadRequestException('The largest top-up must be at least the smallest');
    if ((input.autoReloadWeeklyCapMaxMinor ?? 200_000) < minTopUp)
      throw new BadRequestException(
        'The highest weekly auto-reload maximum must allow the smallest top-up',
      );
    const { reason } = input;
    const values = {
      currency: input.currency,
      billingTimezone: input.billingTimezone,
      selfHoldMinutes: input.selfHoldMinutes,
      staffHoldHours: input.staffHoldHours,
      noticeWindowDays: input.noticeWindowDays,
      completionCutoffDays: input.completionCutoffDays,
      dueWindowDays: input.dueWindowDays,
      gracePeriodDays: input.gracePeriodDays,
      refundTargetBusinessDays: input.refundTargetBusinessDays,
      paymentAllowanceWeeks: input.paymentAllowanceWeeks,
      newClassNoticeDays: input.newClassNoticeDays,
      rateChangeNoticeDays: input.rateChangeNoticeDays,
      monthEndReview: input.monthEndReview,
      tutorPayTiming: input.tutorPayTiming,
      shortLessonPolicy: input.shortLessonPolicy,
      coverUpDeadlineDays: input.coverUpDeadlineDays,
      tutorsSeeFamilyPrice: input.tutorsSeeFamilyPrice,
      adaptivePricing: input.adaptivePricing,
      creditTopUpMinMinor: input.creditTopUpMinMinor,
      creditTopUpMaxMinor: input.creditTopUpMaxMinor,
      autoReloadWeeklyCapMaxMinor: input.autoReloadWeeklyCapMaxMinor,
      autoReloadMaxPerDay: input.autoReloadMaxPerDay,
    };
    try {
      return await this.prisma.$transaction(async (tx) => {
        const setting = await tx.orgBillingSetting.create({
          data: {
            orgId,
            effectiveFrom,
            createdByAccountId: actorId,
            ...values,
            creditTopUpMinMinor: optionalBigInt(values.creditTopUpMinMinor),
            creditTopUpMaxMinor: optionalBigInt(values.creditTopUpMaxMinor),
            autoReloadWeeklyCapMaxMinor: optionalBigInt(
              values.autoReloadWeeklyCapMaxMinor,
            ),
          },
        });
        await tx.billingAuditEvent.create({
          data: {
            orgId,
            actorKind: 'staff',
            actorId,
            action: 'billing_settings_published',
            targetId: setting.id,
            reason: reason.trim(),
            requestSource: 'billing-api',
            beforeValues: {},
            afterValues: { ...values, effectiveFrom: input.effectiveFrom },
          },
        });
        return { id: setting.id };
      });
    } catch (error) {
      rethrowConflict(error);
    }
  }

  async publishOffering(
    authUserId: string,
    orgId: string,
    input: ClassOfferingSubmission,
  ) {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.settings');
    const effectiveFrom = requireEffectiveDate(input.effectiveFrom);
    const allowed = [...new Set(input.allowedFirstPurchases)];
    if (!allowed.includes(input.defaultFirstPurchase)) {
      throw new BadRequestException(
        'The default first purchase must be one of the allowed options',
      );
    }
    if (
      allowed.includes('lesson_count') !==
      (input.firstPurchaseLessonCount !== undefined)
    ) {
      throw new BadRequestException(
        'A set number of lessons needs a lesson count, and only then',
      );
    }
    if (input.trialPriceMinor !== undefined && !input.trialEnabled) {
      throw new BadRequestException('A trial price needs trials turned on');
    }
    const offer = input.introductoryOffer ?? 'none';
    if (offer !== 'none' && input.trialEnabled) {
      throw new BadRequestException(
        'An introductory offer replaces trials. Turn trials off to offer it.',
      );
    }
    if (
      offer !== 'none' &&
      input.defaultPaymentOption === 'lesson_credit' &&
      !allowed.some((option) => option !== 'first_lesson')
    ) {
      throw new BadRequestException(
        'An introductory offer on lesson credit needs a purchase option covering later lessons',
      );
    }
    const { reason } = input;
    const values = {
      subjectId: input.subjectId,
      durationMinutes: input.durationMinutes,
      baseMinutes: input.baseMinutes,
      bookingHorizonWeeks: input.bookingHorizonWeeks,
      newClassNoticeDays: input.newClassNoticeDays ?? null,
      cancellationCutoffHours: input.cancellationCutoffHours,
      lateCancellationBillable: input.lateCancellationBillable,
      lateCancelAllowancePerMonth: input.lateCancelAllowancePerMonth,
      lateCancelMakeUpDays: input.lateCancelMakeUpDays,
      lateCancelTutorShareBps: input.lateCancelTutorShareBps,
      familyMoveNoticeHours: input.familyMoveNoticeHours,
      noShowBillable: input.noShowBillable,
      defaultPaymentOption: input.defaultPaymentOption,
      defaultFirstPurchase: input.defaultFirstPurchase,
      firstPurchaseLessonCount: input.firstPurchaseLessonCount,
      meetingProvider: input.meetingProvider,
      meetingMode: input.meetingMode,
      trialEnabled: input.trialEnabled ?? false,
      trialPriceMinor:
        input.trialPriceMinor === undefined ? null : BigInt(input.trialPriceMinor),
      introductoryOffer: input.introductoryOffer ?? 'none',
    };
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (input.subjectId) {
          const [subject] = await tx.$queryRaw<Array<{ id: string }>>`
            select id from public.org_subject_catalog
             where org_id = ${orgId}::uuid and id = ${input.subjectId}::uuid and is_active and deleted_at is null
          `;
          if (!subject) throw new BadRequestException('Active subject required');
        }
        const offering = await tx.tutoringClassOffering.create({
          data: {
            orgId,
            effectiveFrom,
            createdByAccountId: actorId,
            allowedFirstPurchases: allowed,
            ...values,
          },
        });
        await tx.billingAuditEvent.create({
          data: {
            orgId,
            actorKind: 'staff',
            actorId,
            action: 'class_offering_published',
            targetId: offering.id,
            reason: reason.trim(),
            requestSource: 'billing-api',
            beforeValues: {},
            afterValues: {
              ...values,
              trialPriceMinor: input.trialPriceMinor ?? null,
              allowedFirstPurchases: allowed,
              effectiveFrom: input.effectiveFrom,
            },
          },
        });
        return { id: offering.id };
      });
    } catch (error) {
      rethrowConflict(error);
    }
  }
}

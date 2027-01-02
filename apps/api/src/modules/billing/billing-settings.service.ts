import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  AcademyCurrencyVM,
  SetAcademyCurrencyPayload,
} from '@iconicedu/shared-types';
import { isCurrencyCode, isValidTimezone } from '@iconicedu/utils';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { requireBillingStaff } from './require-billing-staff';
import { parsePricingDate } from './tutoring-pricing-reader';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';
import { ACADEMY_CURRENCY_LOCKED, academyCurrencyLocked } from './academy-currency';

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
      adaptivePricing: input.adaptivePricing,
      creditTopUpMinMinor: input.creditTopUpMinMinor,
      creditTopUpMaxMinor: input.creditTopUpMaxMinor,
      autoReloadWeeklyCapMaxMinor: input.autoReloadWeeklyCapMaxMinor,
      autoReloadMaxPerDay: input.autoReloadMaxPerDay,
    };
    try {
      return await this.prisma.$transaction(async (tx) => {
        // ADR-040 §9: the academy currency changes only under Settings → General,
        // which moves every setting and family with it. Here it stays as it is.
        const latest = await tx.orgBillingSetting.findFirst({
          where: { orgId },
          orderBy: { effectiveFrom: 'desc' },
          select: { currency: true },
        });
        if (latest && latest.currency !== input.currency)
          throw new BadRequestException(
            'Change the academy currency under Settings → General.',
          );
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
        await recordBillingAudit(tx, {
          orgId,
          actorKind: 'staff',
          actorId,
          action: 'billing_settings_published',
          targetId: setting.id,
          reason: reason.trim(),
          requestSource: 'billing-api',
          beforeValues: {},
          afterValues: { ...values, effectiveFrom: input.effectiveFrom },
        });
        return { id: setting.id };
      });
    } catch (error) {
      rethrowConflict(error);
    }
  }

  /** ADR-040 §9: the academy currency, for Settings → General. Any staff member may read it. */
  async academyCurrency(authUserId: string, orgId: string): Promise<AcademyCurrencyVM> {
    const access = await loadOrgAccess(authUserId, orgId);
    if (access.permissions.length === 0)
      throw new ForbiddenException('Staff access required');
    return this.academyCurrencyView(
      this.prisma,
      orgId,
      access.permissions.includes('billing.settings'),
    );
  }

  /**
   * ADR-040 §9: change the academy currency before anything is booked or paid.
   * Every billing setting moves to it (none has priced anything yet), and so does
   * each family that had chosen the old one.
   */
  async setAcademyCurrency(
    authUserId: string,
    orgId: string,
    input: SetAcademyCurrencyPayload,
  ): Promise<AcademyCurrencyVM> {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.settings');
    const currency = input.currency.toUpperCase();
    if (!isCurrencyCode(currency)) throw new BadRequestException('Unknown currency');
    const reason = input.reason.trim();
    if (!reason) throw new BadRequestException('A reason is required');
    return this.prisma.$transaction(async (tx) => {
      // One change at a time.
      await tx.$executeRaw`select pg_advisory_xact_lock(hashtext(${'academy-currency:' + orgId}))`;
      const latest = await tx.orgBillingSetting.findFirst({
        where: { orgId },
        orderBy: { effectiveFrom: 'desc' },
        select: { currency: true },
      });
      if (!latest)
        throw new ConflictException('Set up billing under Settings → Payments first.');
      if (await academyCurrencyLocked(tx, orgId))
        throw new ConflictException(ACADEMY_CURRENCY_LOCKED);
      if (latest.currency !== currency) {
        const settings = await tx.orgBillingSetting.updateMany({
          where: { orgId },
          data: { currency },
        });
        const families = await tx.$executeRaw`
          insert into public.family_billing_currencies
            (org_id, family_id, currency, changed_by_kind, reason, created_by_account_id)
          select latest.org_id, latest.family_id, ${currency}, 'staff', ${reason}, ${actorId}::uuid
            from (
              select distinct on (choice.family_id) choice.org_id, choice.family_id, choice.currency
                from public.family_billing_currencies choice
               where choice.org_id = ${orgId}::uuid
               order by choice.family_id, choice.created_at desc, choice.id desc
            ) latest
           where latest.currency = ${latest.currency}
        `;
        await recordBillingAudit(tx, {
          orgId,
          actorKind: 'staff',
          actorId,
          action: 'academy_currency_changed',
          targetId: orgId,
          reason,
          requestSource: 'billing-api',
          beforeValues: { currency: latest.currency },
          afterValues: { currency, settings: settings.count, families },
        });
      }
      return this.academyCurrencyView(tx, orgId, true);
    });
  }

  private async academyCurrencyView(
    db: Pick<Prisma.TransactionClient, 'orgBillingSetting' | '$queryRaw'>,
    orgId: string,
    canEdit: boolean,
  ): Promise<AcademyCurrencyVM> {
    const [latest, locked] = await Promise.all([
      db.orgBillingSetting.findFirst({
        where: { orgId },
        orderBy: { effectiveFrom: 'desc' },
        select: { currency: true },
      }),
      academyCurrencyLocked(db, orgId),
    ]);
    const currency = latest?.currency ?? null;
    return { currency, locked, canChange: canEdit && !locked && currency !== null };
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
    const offer = input.introductoryOffer ?? 'none';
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
        await recordBillingAudit(tx, {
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
            allowedFirstPurchases: allowed,
            effectiveFrom: input.effectiveFrom,
          },
        });
        return { id: offering.id };
      });
    } catch (error) {
      rethrowConflict(error);
    }
  }
}

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Prisma, type PrismaClient } from '@prisma/client';
import {
  MAX_CARD_FEE_RATE_BASIS_POINTS,
  type PublishCardFeeSettingPayload,
} from '@iconicedu/shared-types';
import type {
  BillingDocumentIssuerVM,
  BillingSettingsOverviewVM,
  DiscountScopeVM,
  PriceAdjustmentUnit,
  PricingDefaultRowVM,
} from '@iconicedu/shared-types';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { requireBillingStaff } from './require-billing-staff';
import { bookableTutorExistsSql, subjectSetupGaps } from './subject-setup';
import { parsePricingDate } from './tutoring-pricing-reader';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';
import { cardFeeFlagOn } from './card-fee';
import { academyCurrencyOf, familyCurrenciesFlagOn } from './family-currency';
import { readFamilyCurrenciesVM } from './family-currencies.service';

export interface DiscountSubmission {
  scope: DiscountScopeVM;
  /** Subject, classroom or billing family id; omitted for the organization. */
  scopeId?: string;
  currency: string;
  effectiveFrom: string;
  unit: PriceAdjustmentUnit;
  /** Minor units when fixed, basis points when a percentage. Zero ends the discount. */
  amount: number;
  /** Shown to families on quotes and documents, such as "Sibling discount". */
  label?: string;
  reason: string;
}

export interface TaxRateSubmission {
  currency: string;
  effectiveFrom: string;
  /** Zero means no tax from this date. */
  basisPoints: number;
  inclusive: boolean;
  label: string;
  reason: string;
}

export interface ReceiptIdentitySubmission {
  effectiveFrom: string;
  legalName: string;
  address: string;
  taxId?: string;
  supportEmail: string;
  logoUrl?: string;
  reason: string;
}

const DISCOUNT_KINDS: Record<DiscountScopeVM, string> = {
  organization: 'organization_discount',
  subject: 'subject_discount',
  classroom: 'classroom_discount',
  family: 'family_discount',
};
const SCOPE_OF_KIND = Object.fromEntries(
  Object.entries(DISCOUNT_KINDS).map(([scope, kind]) => [kind, scope as DiscountScopeVM]),
);

function requireDate(date: string) {
  try {
    return parsePricingDate(date);
  } catch {
    throw new BadRequestException('Invalid effective date');
  }
}

function rethrowConflict(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    throw new ConflictException('A setting already exists for this effective date');
  }
  throw error;
}

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

/**
 * Keeps, for each key, the row in effect today and every row scheduled after
 * it, newest first. Older superseded rows stay in the audit log only.
 */
export function currentAndScheduled<T extends { effectiveFrom: string }>(
  rows: readonly T[],
  keyOf: (row: T) => string,
  today: string,
): Array<T & { current: boolean }> {
  const groups = new Map<string, T[]>();
  for (const row of rows)
    groups.set(keyOf(row), [...(groups.get(keyOf(row)) ?? []), row]);
  const kept: Array<T & { current: boolean }> = [];
  for (const group of groups.values()) {
    const sorted = [...group].sort((a, b) =>
      b.effectiveFrom.localeCompare(a.effectiveFrom),
    );
    const current = sorted.find((row) => row.effectiveFrom <= today);
    for (const row of sorted) {
      if (row.effectiveFrom > today) kept.push({ ...row, current: false });
      else if (row === current) kept.push({ ...row, current: true });
    }
  }
  return kept.sort(
    (a, b) =>
      keyOf(a).localeCompare(keyOf(b)) || b.effectiveFrom.localeCompare(a.effectiveFrom),
  );
}

/** Discounts (REQ-014), tax (REQ-017) and receipt identity (REQ-013) for TASK-027. */
type PricingDefaultKind = PricingDefaultRowVM['kind'];
const PRICING_DEFAULT_KINDS: readonly PricingDefaultKind[] = [
  'subject_rate',
  'subject_margin',
  'organization_margin',
  'subject_family_price',
  'organization_family_price',
];

@Injectable()
export class BillingAdjustmentsService {
  constructor(private readonly prisma: PrismaService) {}

  async publishDiscount(authUserId: string, orgId: string, input: DiscountSubmission) {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.settings');
    const effectiveFrom = requireDate(input.effectiveFrom);
    const kind = DISCOUNT_KINDS[input.scope];
    if (!kind) throw new BadRequestException('Unknown discount scope');
    if ((input.scope === 'organization') === !!input.scopeId)
      throw new BadRequestException(
        'Organization discounts apply to everyone; other discounts need the subject, classroom or family',
      );
    if (input.unit === 'percentage' && input.amount > 10_000)
      throw new BadRequestException('A percentage discount cannot exceed 100%');
    const label = input.label?.trim() || null;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const scopeId = input.scopeId ?? null;
        if (input.scope === 'subject') {
          const [row] = await tx.$queryRaw<Array<{ id: string }>>`
            select id from public.org_subject_catalog
             where org_id = ${orgId}::uuid and id = ${scopeId}::uuid and deleted_at is null
          `;
          if (!row) throw new BadRequestException('Subject not found');
        } else if (input.scope === 'classroom') {
          const [row] = await tx.$queryRaw<Array<{ id: string }>>`
            select id from public.learning_spaces
             where org_id = ${orgId}::uuid and id = ${scopeId}::uuid and deleted_at is null
          `;
          if (!row) throw new BadRequestException('Classroom not found');
        } else if (input.scope === 'family') {
          const [row] = await tx.$queryRaw<Array<{ id: string }>>`
            select id from public.families
             where org_id = ${orgId}::uuid and id = ${scopeId}::uuid and deleted_at is null
          `;
          if (!row) throw new BadRequestException('Family not found');
        }
        const setting = await tx.tutoringPricingSetting.create({
          data: {
            orgId,
            kind,
            currency: input.currency,
            effectiveFrom,
            amount: input.amount,
            marginUnit: input.unit,
            label,
            subjectId: input.scope === 'subject' ? scopeId : null,
            classroomId: input.scope === 'classroom' ? scopeId : null,
            billingFamilyId: input.scope === 'family' ? scopeId : null,
          },
          select: { id: true },
        });
        await recordBillingAudit(tx, {
          orgId,
          actorId,
          actorKind: 'staff',
          action: 'discount_published',
          targetId: setting.id,
          reason: input.reason.trim(),
          requestSource: 'billing-api',
          beforeValues: {},
          afterValues: {
            scope: input.scope,
            scopeId,
            currency: input.currency,
            unit: input.unit,
            amount: input.amount,
            label,
            effectiveFrom: input.effectiveFrom,
          },
        });
        return setting;
      });
    } catch (error) {
      rethrowConflict(error);
    }
  }

  async publishTaxRate(authUserId: string, orgId: string, input: TaxRateSubmission) {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.settings');
    const effectiveFrom = requireDate(input.effectiveFrom);
    if (input.basisPoints < 0 || input.basisPoints > 10_000)
      throw new BadRequestException('Tax rate must be between 0% and 100%');
    const label = input.label.trim();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const setting = await tx.tutoringPricingSetting.create({
          data: {
            orgId,
            kind: 'tax_rate',
            currency: input.currency,
            effectiveFrom,
            amount: input.basisPoints,
            taxInclusive: input.inclusive,
            label,
          },
          select: { id: true },
        });
        await recordBillingAudit(tx, {
          orgId,
          actorId,
          actorKind: 'staff',
          action: 'tax_rate_published',
          targetId: setting.id,
          reason: input.reason.trim(),
          requestSource: 'billing-api',
          beforeValues: {},
          afterValues: {
            currency: input.currency,
            basisPoints: input.basisPoints,
            inclusive: input.inclusive,
            label,
            effectiveFrom: input.effectiveFrom,
          },
        });
        return setting;
      });
    } catch (error) {
      rethrowConflict(error);
    }
  }

  /**
   * ADR-035 phase 2: the card processing fee passed on to families in a
   * currency, from a date. A rate above 10% is refused: the fee only recovers
   * what the processor charges.
   */
  async publishCardFee(
    authUserId: string,
    orgId: string,
    input: PublishCardFeeSettingPayload,
  ) {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.settings');
    // ADR-035: refused while `enable-family-card-fee` is off, as the page is hidden.
    if (!(await cardFeeFlagOn(orgId)))
      throw new ForbiddenException('Card fees are not available for this organization');
    const effectiveFrom = requireDate(input.effectiveFrom);
    if (
      input.rateBasisPoints < 0 ||
      input.rateBasisPoints > MAX_CARD_FEE_RATE_BASIS_POINTS
    )
      throw new BadRequestException('The card fee rate must be between 0% and 10%');
    if (input.fixedMinor < 0 || input.fixedMinor > 100_000)
      throw new BadRequestException('The fixed card fee is out of range');
    if (input.enabled && input.rateBasisPoints === 0 && input.fixedMinor === 0)
      throw new BadRequestException(
        'Set a rate or a fixed amount, or switch the fee off',
      );
    return this.prisma.$transaction(async (tx) => {
      const setting = await tx.familyCardFeeSetting.create({
        data: {
          orgId,
          currency: input.currency.toUpperCase(),
          enabled: input.enabled,
          rateBasisPoints: input.rateBasisPoints,
          fixedMinor: BigInt(input.fixedMinor),
          effectiveFrom,
          createdByAccountId: actorId,
        },
        select: { id: true },
      });
      await recordBillingAudit(tx, {
        orgId,
        actorId,
        actorKind: 'staff',
        action: 'card_fee_published',
        targetId: setting.id,
        reason: input.reason.trim(),
        requestSource: 'billing-api',
        beforeValues: {},
        afterValues: {
          currency: input.currency,
          enabled: input.enabled,
          rateBasisPoints: input.rateBasisPoints,
          fixedMinor: input.fixedMinor,
          effectiveFrom: input.effectiveFrom,
        },
      });
      return setting;
    });
  }

  async publishReceiptIdentity(
    authUserId: string,
    orgId: string,
    input: ReceiptIdentitySubmission,
  ) {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.settings');
    const effectiveFrom = requireDate(input.effectiveFrom);
    const values = {
      legalName: input.legalName.trim(),
      address: input.address.trim(),
      taxId: input.taxId?.trim() || null,
      supportEmail: input.supportEmail.trim(),
      logoUrl: input.logoUrl?.trim() || null,
    };
    if (values.logoUrl && !values.logoUrl.startsWith('https://'))
      throw new BadRequestException('The logo must be an https:// address');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const identity = await tx.orgReceiptIdentity.create({
          data: { orgId, effectiveFrom, createdByAccountId: actorId, ...values },
          select: { id: true },
        });
        await recordBillingAudit(tx, {
          orgId,
          actorId,
          actorKind: 'staff',
          action: 'receipt_identity_published',
          targetId: identity.id,
          reason: input.reason.trim(),
          requestSource: 'billing-api',
          beforeValues: {},
          afterValues: { ...values, effectiveFrom: input.effectiveFrom },
        });
        return identity;
      });
    } catch (error) {
      rethrowConflict(error);
    }
  }

  async overview(
    authUserId: string,
    orgId: string,
    now = new Date(),
  ): Promise<BillingSettingsOverviewVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const today = isoDate(now);
    const [
      settings,
      offerings,
      pricing,
      bounds,
      identities,
      subjects,
      families,
      issuerDefaults,
      classroomDefaults,
      cardFees,
      familyCurrencies,
    ] = await Promise.all([
      this.prisma.orgBillingSetting.findMany({ where: { orgId } }),
      this.prisma.tutoringClassOffering.findMany({ where: { orgId } }),
      this.prisma.tutoringPricingSetting.findMany({
        where: {
          orgId,
          kind: {
            in: [
              'subject_rate',
              'subject_margin',
              'organization_margin',
              'subject_family_price',
              'organization_family_price',
              'tax_rate',
              ...Object.values(DISCOUNT_KINDS),
            ],
          },
        },
      }),
      this.prisma.tutoringRateBound.findMany({ where: { orgId } }),
      this.prisma.orgReceiptIdentity.findMany({ where: { orgId } }),
      this.prisma.$queryRaw<
        Array<{ id: string; name: string; hasBookableTutor: boolean }>
      >`
          select subject.id::text as id, subject.subject as name,
                 ${bookableTutorExistsSql()} as "hasBookableTutor"
            from public.org_subject_catalog subject
           where subject.org_id = ${orgId}::uuid and subject.is_active
             and subject.deleted_at is null
           order by subject.subject
        `,
      this.prisma.$queryRaw<Array<{ id: string; name: string }>>`
          select family.id::text as id, coalesce(family.display_name, 'Family') as name
            from public.families family
           where family.org_id = ${orgId}::uuid and family.deleted_at is null
             and exists (
               select 1 from public.family_billing_accounts account
                where account.org_id = family.org_id and account.family_id = family.id
             )
           order by 2
           limit 500
        `,
      this.prisma.$queryRaw<BillingSettingsOverviewVM['receiptDefaults'][]>`
          select name as "legalName", address, contact_email as "supportEmail"
            from public.orgs
           where id = ${orgId}::uuid and deleted_at is null
        `,
      this.prisma.orgClassroomDefaults.findUnique({
        where: { orgId },
        select: { meetingProvider: true },
      }),
      // ADR-035 phase 2: shown only while `enable-family-card-fee` is on.
      cardFeeFlagOn(orgId).then((on) =>
        on ? this.prisma.familyCardFeeSetting.findMany({ where: { orgId } }) : null,
      ),
      // ADR-035 phase 3: shown only while `enable-family-currencies` is on.
      familyCurrenciesFlagOn(orgId).then(async (on) => {
        const academy = on ? await academyCurrencyOf(this.prisma, orgId, now) : null;
        return academy ? readFamilyCurrenciesVM(this.prisma, orgId, academy) : null;
      }),
    ]);
    const settingRows = currentAndScheduled(
      settings.map((row) => ({
        id: row.id,
        effectiveFrom: isoDate(row.effectiveFrom),
        currency: row.currency,
        billingTimezone: row.billingTimezone,
        selfHoldMinutes: row.selfHoldMinutes,
        staffHoldHours: row.staffHoldHours,
        noticeWindowDays: row.noticeWindowDays,
        completionCutoffDays: row.completionCutoffDays,
        dueWindowDays: row.dueWindowDays,
        gracePeriodDays: row.gracePeriodDays,
        refundTargetBusinessDays: row.refundTargetBusinessDays,
        paymentAllowanceWeeks: row.paymentAllowanceWeeks,
        newClassNoticeDays: row.newClassNoticeDays,
        rateChangeNoticeDays: row.rateChangeNoticeDays,
        monthEndReview: row.monthEndReview as 'auto_send' | 'staff_review',
        adaptivePricing: row.adaptivePricing,
        creditTopUpMinMinor: Number(row.creditTopUpMinMinor),
        creditTopUpMaxMinor: Number(row.creditTopUpMaxMinor),
        autoReloadWeeklyCapMaxMinor: Number(row.autoReloadWeeklyCapMaxMinor),
        autoReloadMaxPerDay: row.autoReloadMaxPerDay,
      })),
      () => 'settings',
      today,
    );
    const pricingRows = pricing.map((row) => ({
      ...row,
      effectiveFrom: isoDate(row.effectiveFrom),
    }));
    const offeringRows = currentAndScheduled(
      offerings.map((row) => ({
        id: row.id,
        effectiveFrom: isoDate(row.effectiveFrom),
        subjectId: row.subjectId,
        durationMinutes: row.durationMinutes,
        baseMinutes: row.baseMinutes,
        bookingHorizonWeeks: row.bookingHorizonWeeks,
        cancellationCutoffHours: row.cancellationCutoffHours,
        lateCancellationBillable: row.lateCancellationBillable,
        lateCancelAllowancePerMonth: row.lateCancelAllowancePerMonth,
        lateCancelMakeUpDays: row.lateCancelMakeUpDays,
        lateCancelTutorShareBps: row.lateCancelTutorShareBps,
        familyMoveNoticeHours: row.familyMoveNoticeHours,
        noShowBillable: row.noShowBillable,
        defaultPaymentOption: row.defaultPaymentOption as 'lesson_credit' | 'pay_after',
        allowedFirstPurchases: row.allowedFirstPurchases,
        defaultFirstPurchase: row.defaultFirstPurchase,
        firstPurchaseLessonCount: row.firstPurchaseLessonCount,
        introductoryOffer: row.introductoryOffer as
          | 'none'
          | 'first_recurring_lesson_free'
          | 'first_week_free',
      })),
      (row) => row.subjectId ?? '',
      today,
    );
    const pricingDefaultRows = currentAndScheduled(
      pricingRows
        .filter((row) => PRICING_DEFAULT_KINDS.includes(row.kind as PricingDefaultKind))
        .map((row) => ({
          id: row.id,
          effectiveFrom: row.effectiveFrom,
          kind: row.kind as PricingDefaultKind,
          subjectId: row.subjectId,
          currency: row.currency,
          amount: row.amount,
          marginUnit: row.marginUnit as PriceAdjustmentUnit | null,
        })),
      (row) => `${row.currency}|${row.kind}|${row.subjectId ?? ''}`,
      today,
    );
    const currency = settingRows.find((row) => row.current)?.currency ?? null;
    const setup = {
      currency,
      settings: settingRows,
      offerings: offeringRows,
      pricingDefaults: pricingDefaultRows,
    };
    const hasDefaultMeetingProvider = Boolean(classroomDefaults?.meetingProvider);
    return {
      today,
      ...setup,
      subjects: subjects.map(({ hasBookableTutor, ...subject }) => ({
        ...subject,
        missing: subjectSetupGaps(
          { ...setup, hasDefaultMeetingProvider },
          { id: subject.id, hasBookableTutor },
        ),
      })),
      families,
      rateBounds: currentAndScheduled(
        bounds.map((row) => ({
          id: row.id,
          effectiveFrom: isoDate(row.effectiveFrom),
          subjectId: row.subjectId,
          currency: row.currency,
          minimum: row.minimum,
          maximum: row.maximum,
          allowTutorSubmission: row.allowTutorSubmission,
          requireStaffApproval: row.requireStaffApproval,
        })),
        (row) => `${row.currency}|${row.subjectId ?? ''}`,
        today,
      ),
      discounts: currentAndScheduled(
        pricingRows
          .filter((row) => SCOPE_OF_KIND[row.kind])
          .map((row) => ({
            id: row.id,
            effectiveFrom: row.effectiveFrom,
            scope: SCOPE_OF_KIND[row.kind]!,
            scopeId: row.subjectId ?? row.classroomId ?? row.billingFamilyId ?? null,
            currency: row.currency,
            unit: row.marginUnit as PriceAdjustmentUnit,
            amount: row.amount,
            label: row.label,
          })),
        (row) => `${row.currency}|${row.scope}|${row.scopeId ?? ''}`,
        today,
      ),
      taxRates: currentAndScheduled(
        pricingRows
          .filter((row) => row.kind === 'tax_rate')
          .map((row) => ({
            id: row.id,
            effectiveFrom: row.effectiveFrom,
            currency: row.currency,
            basisPoints: row.amount,
            inclusive: row.taxInclusive ?? false,
            label: row.label ?? 'Tax',
            source:
              row.taxSource === 'stripe' ? ('stripe' as const) : ('manual' as const),
          })),
        (row) => row.currency,
        today,
      ),
      ...(familyCurrencies ? { familyCurrencies } : {}),
      ...(cardFees
        ? {
            cardFees: currentAndScheduled(
              cardFees
                .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
                .map((row) => ({
                  id: row.id,
                  effectiveFrom: isoDate(row.effectiveFrom),
                  currency: row.currency,
                  enabled: row.enabled,
                  rateBasisPoints: row.rateBasisPoints,
                  fixedMinor: Number(row.fixedMinor),
                })),
              (row) => row.currency,
              today,
            ),
          }
        : {}),
      receiptDefaults: issuerDefaults[0] ?? null,
      receiptIdentities: currentAndScheduled(
        identities.map((row) => ({
          id: row.id,
          effectiveFrom: isoDate(row.effectiveFrom),
          legalName: row.legalName,
          address: row.address,
          taxId: row.taxId,
          supportEmail: row.supportEmail,
          logoUrl: row.logoUrl,
        })),
        () => 'identity',
        today,
      ),
    };
  }
}

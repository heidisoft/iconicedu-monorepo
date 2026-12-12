import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { StripeTaxSyncResultVM } from '@iconicedu/shared-types';
import { platformFeatureFlagKeys } from '@iconicedu/shared-types';
import { evaluateApiBooleanFlag } from '@iconicedu/api/lib/flags/posthog-openfeature';
import { PaymentProvidersService } from '@iconicedu/api/modules/payments/payment-providers.service';
import { StripePaymentProvider } from '@iconicedu/api/modules/payments/stripe/stripe-payment-provider';
import { stripeTaxRate } from '@iconicedu/api/modules/payments/stripe/stripe-tax-rate';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { requireBillingStaff } from './require-billing-staff';
import { parsePricingDate } from './tutoring-pricing-reader';

export interface StripeTaxSyncSubmission {
  currency: string;
  effectiveFrom: string;
  /** Whether lesson prices already include the tax. */
  inclusive: boolean;
  reason: string;
}

export function stripeTaxEnabled(orgId: string) {
  return evaluateApiBooleanFlag({
    flagKey: platformFeatureFlagKeys.enableStripeTax,
    distinctId: `org:${orgId}`,
    personProperties: { org_id: orgId },
  });
}

/**
 * ADR-009: publishes the organization's tax rate from Stripe Tax. One Stripe
 * Tax calculation on the organization's connected account, at its head
 * office, gives the combined rate for its registrations; that rate becomes an
 * effective-dated tax_rate setting marked as from Stripe. Every quote, charge
 * and bill then works tax out per lesson exactly as for a rate staff entered.
 */
@Injectable()
export class StripeTaxRateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentProvidersService,
    private readonly stripe: StripePaymentProvider,
  ) {}

  async sync(
    authUserId: string,
    orgId: string,
    input: StripeTaxSyncSubmission,
  ): Promise<StripeTaxSyncResultVM> {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.settings');
    if (!(await stripeTaxEnabled(orgId)))
      throw new NotFoundException('Stripe Tax is not available yet.');
    let effectiveFrom: Date;
    try {
      effectiveFrom = parsePricingDate(input.effectiveFrom);
    } catch {
      throw new BadRequestException('Invalid effective date');
    }
    const accountId = await this.payments.requireStripeCheckoutAccount(orgId);
    const gateway = this.stripe.gateway;
    if (!gateway?.readTaxSettings || !gateway.calculateReferenceTax)
      throw new ServiceUnavailableException('Stripe is not configured.');

    const settings = await gateway.readTaxSettings(accountId).catch((error: unknown) => {
      throw stripeUnavailable(error);
    });
    if (settings.status !== 'active' || !settings.headOffice)
      throw new ConflictException({
        code: 'stripe_tax_inactive',
        message:
          'Stripe Tax is not set up. In your Stripe Dashboard, turn on Stripe Tax, set your head office address and add your tax registrations.',
      });
    const calculation = await gateway
      .calculateReferenceTax({
        accountId,
        currency: input.currency,
        inclusive: input.inclusive,
        address: settings.headOffice,
      })
      .catch((error: unknown) => {
        throw stripeUnavailable(error);
      });
    const { basisPoints, label } = stripeTaxRate(calculation);
    const result = {
      basisPoints,
      inclusive: input.inclusive,
      label,
      calculationId: calculation.calculationId,
      effectiveFrom: input.effectiveFrom,
    };

    try {
      return await this.prisma.$transaction(async (tx) => {
        const inEffect = await tx.tutoringPricingSetting.findFirst({
          where: {
            orgId,
            kind: 'tax_rate',
            currency: input.currency,
            effectiveFrom: { lte: effectiveFrom },
          },
          orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
          select: { amount: true, taxInclusive: true, label: true, taxSource: true },
        });
        if (
          inEffect?.taxSource === 'stripe' &&
          inEffect.amount === basisPoints &&
          inEffect.taxInclusive === input.inclusive &&
          inEffect.label === label
        )
          return { ...result, published: false, settingId: null };
        const setting = await tx.tutoringPricingSetting.create({
          data: {
            orgId,
            kind: 'tax_rate',
            currency: input.currency,
            effectiveFrom,
            amount: basisPoints,
            taxInclusive: input.inclusive,
            label,
            taxSource: 'stripe',
            stripeTaxCalculationId: calculation.calculationId,
          },
          select: { id: true },
        });
        await tx.billingAuditEvent.create({
          data: {
            orgId,
            actorId,
            actorKind: 'staff',
            action: 'tax_rate_synced_from_stripe',
            targetId: setting.id,
            reason: input.reason.trim(),
            requestSource: 'billing-api',
            beforeValues: inEffect
              ? {
                  basisPoints: inEffect.amount,
                  inclusive: inEffect.taxInclusive,
                  label: inEffect.label,
                  source: inEffect.taxSource ?? 'manual',
                }
              : {},
            afterValues: {
              currency: input.currency,
              basisPoints,
              inclusive: input.inclusive,
              label,
              effectiveFrom: input.effectiveFrom,
              stripeTaxCalculationId: calculation.calculationId,
            },
          },
        });
        return { ...result, published: true, settingId: setting.id };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw new ConflictException({
          code: 'tax_rate_exists_for_date',
          message:
            'A tax rate was already published for this date. Choose a later effective date.',
        });
      throw error;
    }
  }
}

function stripeUnavailable(error: unknown) {
  const detail =
    error instanceof Error && error.message ? ` Stripe said: ${error.message}` : '';
  return new ServiceUnavailableException(
    `Stripe Tax could not calculate a rate.${detail}`,
  );
}

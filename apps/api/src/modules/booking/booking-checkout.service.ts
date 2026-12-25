import { cardFeeLines, readCardFeePolicy } from '@iconicedu/api/modules/billing/card-fee';
import type {
  BookingCheckoutExceptionsVM,
  CheckoutStartVM,
  CheckoutUi,
} from '@iconicedu/shared-types';
import { adaptivePricingEnabled } from '@iconicedu/api/modules/billing/adaptive-pricing';
import { acceptedAutopayConsent } from '@iconicedu/api/modules/billing/autopay-consent';
import { ensureBillingAccount } from '@iconicedu/api/modules/billing/credit-ledger.repository';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  type OnModuleInit,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PaidCheckoutObservers } from '@iconicedu/api/modules/payments/paid-checkout-observers';
import {
  checkoutUiFor,
  sessionUi,
  toCheckoutStart,
} from '@iconicedu/api/modules/payments/checkout-start';
import { PaymentProvidersService } from '@iconicedu/api/modules/payments/payment-providers.service';
import { StripePaymentProvider } from '@iconicedu/api/modules/payments/stripe/stripe-payment-provider';
import { webOrigin, webReturnUrl } from '@iconicedu/api/modules/payments/web-return-url';
import { requireBillingStaff } from '@iconicedu/api/modules/billing/require-billing-staff';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  attachBookingCheckoutSession,
  prepareBookingCheckout,
} from './booking-checkout.repository';
import { settleVerifiedCheckout } from './booking-checkout-settlement';
import { BOOKING_FUNNEL_EVENTS, BookingFunnel } from './booking-funnel';
import { toHoldVM } from './booking-holds.service';
import { bookingCheckoutBreakdown } from './checkout-price-breakdown';
import { ClassroomProvisioningService } from './classroom-provisioning.service';
import type { LessonPricingProvenance } from './weekly-slot-pricing';

/**
 * Discounts and tax of the purchase the hold selected, for Stripe's payment
 * page (ADR-009). Display only: a hold without a readable quote pays without it.
 */
function holdCheckoutBreakdown(hold: Parameters<typeof toHoldVM>[0]) {
  if (!hold.quote || typeof hold.quote !== 'object') return undefined;
  const vm = toHoldVM(hold);
  const option = vm.firstPurchaseOptions.find(
    (candidate) => candidate.option === vm.selectedFirstPurchase,
  );
  if (!option) return undefined;
  const { pricing } = hold.quote as unknown as { pricing?: LessonPricingProvenance[] };
  return bookingCheckoutBreakdown({ lessons: vm.lessons, pricing }, option);
}

/** Stripe keeps a Checkout session open for at least 30 minutes and at most 24 hours. */
const MIN_SESSION_MS = 31 * 60_000;
const MAX_SESSION_MS = 23 * 60 * 60_000;
const SWEEP_LIMIT = 25;

/**
 * Where the Checkout session stops taking payment. The hold's own expiry is
 * immutable and usually shorter than Stripe allows, so a payment can land after
 * the hold lapses; settlement then keeps it as credit instead of booking.
 */
export function checkoutSessionExpiry(holdExpiresAt: Date, now: Date) {
  const earliest = now.getTime() + MIN_SESSION_MS;
  return new Date(
    Math.min(Math.max(holdExpiresAt.getTime(), earliest), now.getTime() + MAX_SESSION_MS),
  );
}

function withQuery(url: string, params: Record<string, string>) {
  const next = new URL(url);
  for (const [key, value] of Object.entries(params)) next.searchParams.set(key, value);
  return next.toString();
}

/**
 * TASK-006 lesson-credit checkout: opens one Stripe Checkout payment for the
 * held quote, and settles each verified payment into credit and a confirmed
 * booking. Settlement runs when the webhook reports the payment and again from
 * the classroom dispatch sweep, so a failed first attempt is retried.
 */
@Injectable()
export class BookingCheckoutService implements OnModuleInit {
  private readonly logger = new Logger(BookingCheckoutService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentProvidersService,
    private readonly stripe: StripePaymentProvider,
    private readonly observers: PaidCheckoutObservers,
    private readonly classrooms: ClassroomProvisioningService,
    @Optional() private readonly funnel?: BookingFunnel,
  ) {}

  onModuleInit() {
    this.observers.register({
      onVerifiedCheckout: (attemptId) => this.settle(attemptId),
    });
  }

  /**
   * The family's Stripe customer on this organization's account, from the
   * card they saved. Checkout then offers that card, so a family with a card
   * on file pays for a new booking without typing it again; Checkout still
   * handles any card authentication on the spot.
   */
  private async savedCustomerId(input: {
    orgId: string;
    familyId: string;
    currency: string;
    stripeAccountId: string;
  }) {
    const account = await this.prisma.familyBillingAccount.findUnique({
      where: {
        orgId_familyId_currency: {
          orgId: input.orgId,
          familyId: input.familyId,
          currency: input.currency,
        },
      },
      select: { id: true },
    });
    if (!account) return undefined;
    const method = await this.prisma.familyPaymentMethod.findFirst({
      where: {
        orgId: input.orgId,
        billingAccountId: account.id,
        stripeAccountId: input.stripeAccountId,
        status: 'active',
      },
      orderBy: { createdAt: 'desc' },
      select: { stripeCustomerId: true },
    });
    return method?.stripeCustomerId ?? undefined;
  }

  /**
   * A pending card carrying the guardian's autopay consent. The paid checkout
   * activates both; a payment that never happens leaves a row nothing charges.
   */
  private async prepareCard(input: {
    orgId: string;
    familyId: string;
    currency: string;
    stripeAccountId: string;
    customerId?: string;
    email?: string;
    consentedByAccountId: string;
    consentText: string;
  }) {
    const account = await this.prisma.$transaction((tx) =>
      ensureBillingAccount(tx, {
        orgId: input.orgId,
        familyId: input.familyId,
        currency: input.currency,
      }),
    );
    const customerId =
      input.customerId ??
      (await this.stripe.gateway!.ensureCustomer({
        accountId: input.stripeAccountId,
        billingAccountId: account.id,
        email: input.email,
      }));
    const method = await this.prisma.familyPaymentMethod.create({
      data: {
        orgId: input.orgId,
        billingAccountId: account.id,
        currency: account.currency,
        provider: 'stripe',
        stripeAccountId: input.stripeAccountId,
        stripeCustomerId: customerId,
        autopayConsentedByAccountId: input.consentedByAccountId,
        autopayConsentedAt: new Date(),
        autopayConsentText: input.consentText,
      },
      select: { id: true },
    });
    return { methodId: method.id, customerId };
  }

  async start(
    authUserId: string,
    orgId: string,
    holdId: string,
    input: {
      quoteVersion: string;
      returnPath: string;
      autopayConsentText?: string;
      /** The signed-in guardian's email, to fill in at Stripe. */
      payerEmail?: string;
      /** The form on our own page, or Stripe's hosted page (default). */
      ui?: CheckoutUi;
    },
  ): Promise<CheckoutStartVM> {
    const autopayConsent = acceptedAutopayConsent(input.autopayConsentText);
    const stripeAccountId = await this.payments.requireStripeCheckoutAccount(orgId);
    const gateway = this.stripe.gateway;
    const origin = webOrigin();
    if (!gateway || !origin)
      throw new ServiceUnavailableException('Online checkout is unavailable.');
    const returnUrl = webReturnUrl(origin, input.returnPath);
    if (!returnUrl)
      throw new BadRequestException('Return path must be a path on the web app');

    // ADR-035 phase 2: read before the transaction, since it may ask PostHog.
    const heldIn = await this.prisma.bookingHold.findFirst({
      where: { orgId, id: holdId },
      select: { currency: true },
    });
    const cardFee = heldIn
      ? await readCardFeePolicy(this.prisma, orgId, heldIn.currency)
      : null;
    const attempt = await prepareBookingCheckout(this.prisma, {
      orgId,
      holdId,
      authUserId,
      quoteVersion: input.quoteVersion,
      stripeAccountId,
      cardFee,
    });
    const client = await this.payments.checkoutClient(orgId, stripeAccountId);
    const ui = checkoutUiFor(input.ui, client);
    let replacesSessionId: string | undefined;
    const savingCard = attempt.stripeSessionId
      ? await this.prisma.familyPaymentMethod.findFirst({
          where: {
            orgId,
            stripeSetupSessionId: attempt.stripeSessionId,
            status: 'pending',
          },
          select: { id: true },
        })
      : null;
    if (attempt.stripeSessionId && Boolean(savingCard) === Boolean(autopayConsent)) {
      // A repeated click returns the same payment page while it is still open.
      const open = await gateway.openCheckoutSession({
        accountId: stripeAccountId,
        sessionId: attempt.stripeSessionId,
      });
      if (!open)
        throw new ConflictException({
          code: 'checkout_closed',
          message: 'This payment page has closed. Choose a time again.',
        });
      if (sessionUi(open) === ui) return toCheckoutStart(open, client);
    }
    if (attempt.stripeSessionId) {
      // The autopay choice changed since the page opened, or the family now pays
      // on the other page (ADR-030). The open page would save (or not save) the
      // card against the family's choice, or can't load here, so a new one
      // replaces it.
      const closed = await gateway.expireCheckoutSession({
        accountId: stripeAccountId,
        sessionId: attempt.stripeSessionId,
      });
      if (!closed)
        throw new ConflictException({
          code: 'checkout_closed',
          message: 'This payment page has closed. Choose a time again.',
        });
      if (savingCard)
        await this.prisma.familyPaymentMethod.update({
          where: { id: savingCard.id },
          data: {
            status: 'removed',
            autopayConsentedByAccountId: null,
            autopayConsentedAt: null,
            autopayConsentText: null,
          },
        });
      replacesSessionId = attempt.stripeSessionId;
    }

    const [row, hold] = await Promise.all([
      this.prisma.bookingCheckoutAttempt.findUniqueOrThrow({ where: { id: attempt.id } }),
      this.prisma.bookingHold.findUniqueOrThrow({ where: { id: holdId } }),
    ]);
    const adaptivePricing = await adaptivePricingEnabled(
      this.prisma,
      orgId,
      undefined,
      hold.currency,
    );
    const savedCustomerId = await this.savedCustomerId({
      orgId,
      familyId: hold.billingFamilyId,
      currency: hold.currency,
      stripeAccountId,
    });
    const saving = autopayConsent
      ? await this.prepareCard({
          orgId,
          familyId: hold.billingFamilyId,
          currency: hold.currency,
          stripeAccountId,
          customerId: savedCustomerId,
          email: input.payerEmail,
          consentedByAccountId: row.payerAccountId,
          consentText: autopayConsent,
        })
      : null;
    const customerId = saving?.customerId ?? savedCustomerId;
    const session = await gateway.createBookingCheckoutSession({
      customerId,
      ...(customerId ? {} : { customerEmail: input.payerEmail }),
      attemptId: row.id,
      accountId: stripeAccountId,
      amountMinor: Number(row.amountMinor),
      cardFeeLines: cardFeeLines(row, cardFee?.taxLabel ?? null),
      currency: row.currency,
      successUrl: withQuery(returnUrl, { checkout: 'success', hold: holdId }),
      cancelUrl: withQuery(returnUrl, { checkout: 'cancelled', hold: holdId }),
      expiresAt: checkoutSessionExpiry(hold.expiresAt, new Date()),
      ui,
      breakdown: holdCheckoutBreakdown(hold),
      adaptivePricing,
      ...(saving ? { saveCardMethodId: saving.methodId } : {}),
      ...(replacesSessionId ? { replacesSessionId } : {}),
    });
    if (saving)
      await this.prisma.familyPaymentMethod.update({
        where: { id: saving.methodId },
        data: { stripeSetupSessionId: session.id },
      });
    await attachBookingCheckoutSession(this.prisma, {
      orgId,
      attemptId: row.id,
      stripeAccountId,
      stripeSessionId: session.id,
      ...(replacesSessionId ? { replacesSessionId } : {}),
    });
    this.funnel?.forUser(authUserId, BOOKING_FUNNEL_EVENTS.checkoutStarted, {
      orgId,
      holdId,
      amountMinor: Number(row.amountMinor),
      currency: row.currency,
    });
    return toCheckoutStart(session, client);
  }

  /** Settles one verified payment; safe to call any number of times. */
  async settle(attemptId: string) {
    const result = await settleVerifiedCheckout(this.prisma, attemptId);
    if (!result || result.alreadySettled) return result;
    this.funnel?.forOrg(result.orgId, BOOKING_FUNNEL_EVENTS.checkoutSettled, {
      attemptId,
      outcome: result.outcome,
      unreservedLessonCount:
        result.outcome === 'confirmed' ? result.unreservedLessonCount : null,
    });
    if (result.outcome === 'confirmed')
      // One immediate attempt; the provisioning worker retries failures.
      await this.classrooms.provisionNow(
        result.orgId,
        result.enrollmentId,
        'checkout-settlement',
      );
    return result;
  }

  /**
   * TASK-024 (first part): paid checkouts staff must act on. A payment kept as
   * credit needs another time or a refund; a booking with unreserved lessons
   * needs a top-up; a payment that could not be settled needs investigation.
   */
  async listExceptions(
    authUserId: string,
    orgId: string,
  ): Promise<BookingCheckoutExceptionsVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const rows = await this.prisma.bookingCheckoutAttempt.findMany({
      where: {
        orgId,
        paymentVerifiedAt: { not: null },
        OR: [
          { settledAt: null },
          { settlementOutcome: 'credit_only' },
          { unreservedLessonCount: { gt: 0 } },
        ],
      },
      orderBy: { paymentVerifiedAt: 'desc' },
      take: 200,
    });
    return {
      exceptions: rows.map((row) => ({
        attemptId: row.id,
        holdId: row.holdId,
        payerAccountId: row.payerAccountId,
        amountMinor: Number(row.amountMinor),
        currency: row.currency,
        paymentVerifiedAt: row.paymentVerifiedAt!.toISOString(),
        settledAt: row.settledAt?.toISOString() ?? null,
        kind: !row.settledAt
          ? ('settlement_failed' as const)
          : row.settlementOutcome === 'credit_only'
            ? ('paid_after_hold_ended' as const)
            : ('lessons_not_reserved' as const),
        enrollmentId: row.enrollmentId,
        unreservedLessonCount: row.unreservedLessonCount,
        settlementAttempts: row.settlementAttempts,
        lastError: row.settlementLastError,
        stripePaymentIntentId: row.stripePaymentIntentId,
      })),
    };
  }

  /** Backstop for payments whose immediate settlement failed. */
  async settleDue(limit = SWEEP_LIMIT) {
    const due = await this.prisma.bookingCheckoutAttempt.findMany({
      where: { paymentVerifiedAt: { not: null }, settledAt: null },
      orderBy: { paymentVerifiedAt: 'asc' },
      take: limit,
      select: { id: true },
    });
    let settled = 0;
    let failed = 0;
    for (const { id } of due) {
      try {
        await this.settle(id);
        settled += 1;
      } catch (error) {
        failed += 1;
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(`Checkout ${id} settlement failed: ${message}`);
        await this.prisma.bookingCheckoutAttempt.update({
          where: { id },
          data: {
            settlementAttempts: { increment: 1 },
            settlementLastError: message.slice(0, 500),
          },
        });
      }
    }
    return { due: due.length, settled, failed };
  }
}

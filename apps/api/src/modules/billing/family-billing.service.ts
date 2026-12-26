import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
  type OnModuleInit,
} from '@nestjs/common';
import { adaptivePricingEnabled } from './adaptive-pricing';
import { acceptedAutopayConsent } from './autopay-consent';
import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { getLocalDate } from '@iconicedu/utils';
import type {
  BillingDocumentVM,
  CardFeePolicyVM,
  CheckoutStartVM,
  CheckoutStateVM,
  CheckoutUi,
  FamilyBillingAccountVM,
  FamilyBillingSummaryVM,
  FamilyOpenItemVM,
  FamilyPaymentExceptionsVM,
  FamilyPaymentQuoteVM,
  FamilyPaymentSelection,
  FamilyPaymentVM,
  MyBillingFamiliesVM,
  SavedCardVM,
} from '@iconicedu/shared-types';
import { autoReloadConsentText } from '@iconicedu/shared-types';
import { grantTopUpBonus, topUpBonusRuleOn } from './topup-bonus';
import { readMonthlyProgress, readOfferRules } from './monthly-offers.reader';
import { requireGuardianForFamily } from '@iconicedu/api/modules/booking/booking-access';
import { FamilyPaymentObservers } from '@iconicedu/api/modules/payments/paid-checkout-observers';
import {
  checkoutUiFor,
  sessionUi,
  toCheckoutStart,
  type CheckoutClient,
} from '@iconicedu/api/modules/payments/checkout-start';
import { PaymentProvidersService } from '@iconicedu/api/modules/payments/payment-providers.service';
import { StripePaymentProvider } from '@iconicedu/api/modules/payments/stripe/stripe-payment-provider';
import { webOrigin, webReturnUrl } from '@iconicedu/api/modules/payments/web-return-url';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  applyPaymentToItems,
  quoteFamilyPayment,
  type OpenItem,
} from './billing-documents-plan';
import {
  documentOutstanding,
  readDocumentDetail,
  reserveTopUpLessons,
} from './billing-documents.service';
import {
  ensureBillingAccount,
  postLedgerOperation,
  readBalances,
  type LedgerActor,
} from './credit-ledger.repository';
import { requireBillingStaff } from './require-billing-staff';
import {
  sendCardExpiryReminders,
  sendCombinedPaymentReminders,
} from './family-billing-notices';
import { enqueueBillingNotice, notifyPaymentFailed } from './billing-notice-event';
import {
  autoReloadSettingsError,
  planAutoReload,
  topUpAmountError,
} from './family-credit-plan';
import {
  readAutoReloadState,
  readCreditBounds,
  readCreditVM,
} from './family-credit.repository';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';
import { inBatches, SWEEP_BATCH } from './sweep-batches';
import {
  cardFeeColumns,
  cardFeeLines,
  cardFeeOn,
  chargedMinor,
  readCardFeePolicy,
} from './card-fee';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Tx = Prisma.TransactionClient;
type Db = Pick<Tx, '$queryRaw'>;

interface Account {
  id: string;
  orgId: string;
  familyId: string;
  currency: string;
}

const CHECKOUT_LIFETIME_MS = 24 * 60 * 60_000;
const AUTOPAY_SPACING_MS = 20 * 60 * 60_000;
export const AUTOPAY_MAX_FAILURES = 3;
const SETTLE_MAX_ATTEMPTS = 10;
const SWEEP_LIMIT = 25;

const KIND_LABEL: Record<string, string> = {
  credit_top_up: 'top-up',
  catch_up_top_up: 'catch-up top-up',
  lessons_bill: 'lessons bill',
  credit_note: 'credit note',
};

function monthLabel(periodMonth: Date) {
  return periodMonth.toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
/** ADR-035: the part of a quote version that covers a card fee; empty without one. */
const feeVersion = (chargeMinor: number) =>
  chargeMinor > 0 ? `:card_fee:${chargeMinor}` : '';

function withQuery(url: string, params: Record<string, string>) {
  const next = new URL(url);
  for (const [key, value] of Object.entries(params)) next.searchParams.set(key, value);
  return next.toString();
}

/**
 * Everything the family can pay now (REQ-026): issued top-ups and bills with
 * money still outstanding, and lessons already taken that credit didn't
 * cover. Outstanding amounts count only what settled payments applied.
 */
export async function readOpenItems(db: Db, account: Account): Promise<OpenItem[]> {
  const documents = await db.$queryRaw<
    Array<{
      id: string;
      kind: string;
      number: bigint;
      periodMonth: Date;
      dueDate: Date;
      outstanding: bigint;
    }>
  >`
    select document.id, document.kind, document.number, document.period_month as "periodMonth",
           document.due_date as "dueDate",
           (document.total_due_minor - coalesce(sum(item.applied_minor), 0))::bigint as outstanding
      from public.billing_documents document
      left join public.family_payment_items item on item.document_id = document.id
       and item.applied_minor is not null
     where document.org_id = ${account.orgId}::uuid
       and document.billing_account_id = ${account.id}::uuid
       and document.status = 'issued' and document.kind <> 'credit_note'
     group by document.id
    having document.total_due_minor - coalesce(sum(item.applied_minor), 0) > 0
  `;
  const owed = await db.$queryRaw<
    Array<{
      id: string;
      billingDate: Date;
      learner: string | null;
      outstanding: bigint;
    }>
  >`
    with current_charge as (
      select distinct on (enrollment_id, occurrence_key) *
        from public.lesson_charges
       where org_id = ${account.orgId}::uuid and billing_account_id = ${account.id}::uuid
       order by enrollment_id, occurrence_key, version desc
    )
    select charge.id, charge.billing_date as "billingDate",
           coalesce(nullif(learner.display_name, ''), learner.first_name) as learner,
           (charge.owed_minor - coalesce((
             select sum(item.applied_minor) from public.family_payment_items item
               join public.lesson_charges paid on paid.id = item.lesson_charge_id
              where paid.org_id = charge.org_id and paid.enrollment_id = charge.enrollment_id
                and paid.occurrence_key = charge.occurrence_key and item.applied_minor is not null
           ), 0))::bigint as outstanding
      from current_charge charge
      left join public.profiles learner on learner.id = charge.learner_profile_id
     where charge.outcome = 'billable' and charge.owed_minor > 0
  `;
  return [
    ...documents.map((row) => ({
      kind: 'document' as const,
      id: row.id,
      outstandingMinor: Number(row.outstanding),
      dueDate: row.dueDate.toISOString().slice(0, 10),
      description: `${monthLabel(row.periodMonth)} ${KIND_LABEL[row.kind] ?? row.kind} #${row.number}`,
    })),
    ...owed
      .filter((row) => row.outstanding > 0n)
      .map((row) => {
        const date = row.billingDate.toISOString().slice(0, 10);
        return {
          kind: 'owed_lesson' as const,
          id: row.id,
          outstandingMinor: Number(row.outstanding),
          dueDate: date,
          description: `${row.learner ? `${row.learner}: ` : ''}lesson on ${date}`,
        };
      }),
  ];
}

/**
 * TASK-011 and TASK-013: what a family owes and how it pays. A payment is
 * created only for a total the family saw (the quote version), money first
 * becomes paid credit, and settlement then applies it to the items in quote
 * order. Settlement is idempotent and retried by the sweep, so a webhook that
 * fails after Stripe took the money never loses it.
 */
@Injectable()
export class FamilyBillingService implements OnModuleInit {
  private readonly logger = new Logger(FamilyBillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentProvidersService,
    private readonly stripe: StripePaymentProvider,
    private readonly observers: FamilyPaymentObservers,
  ) {}

  onModuleInit() {
    this.observers.register({
      onFamilyPayment: (event) =>
        event.outcome === 'paid' ? this.settle(event.paymentId) : Promise.resolve(),
    });
  }

  // ---------------------------------------------------------------- family

  async summary(authUserId: string, orgId: string, familyId: string) {
    await requireGuardianForFamily(this.prisma, { authUserId, orgId, familyId });
    return this.summaryOf(orgId, familyId);
  }

  async document(
    authUserId: string,
    orgId: string,
    familyId: string,
    documentId: string,
  ) {
    await requireGuardianForFamily(this.prisma, { authUserId, orgId, familyId });
    return readDocumentDetail(this.prisma, orgId, documentId, familyId);
  }

  async quote(
    authUserId: string,
    orgId: string,
    familyId: string,
    input: { currency: string; selection: FamilyPaymentSelection },
  ): Promise<FamilyPaymentQuoteVM> {
    await requireGuardianForFamily(this.prisma, { authUserId, orgId, familyId });
    const account = await this.account(orgId, familyId, input.currency);
    const cardFee = await readCardFeePolicy(this.prisma, orgId, account.currency);
    return this.quoteFor(this.prisma, account, input.selection, cardFee);
  }

  /** Opens Stripe Checkout for the quoted total; a repeat returns the same page. */
  async startPayment(
    authUserId: string,
    orgId: string,
    familyId: string,
    input: {
      currency: string;
      selection: FamilyPaymentSelection;
      quoteVersion: string;
      returnPath: string;
      ui?: CheckoutUi;
    },
  ): Promise<CheckoutStartVM> {
    const guardianId = await requireGuardianForFamily(this.prisma, {
      authUserId,
      orgId,
      familyId,
    });
    const stripeAccountId = await this.payments.requireStripeCheckoutAccount(orgId);
    const gateway = this.stripe.gateway;
    const origin = webOrigin();
    if (!gateway || !origin)
      throw new ServiceUnavailableException('Online payment is unavailable.');
    const returnUrl = webReturnUrl(origin, input.returnPath);
    if (!returnUrl)
      throw new BadRequestException('Return path must be a path on the web app');
    const account = await this.account(orgId, familyId, input.currency);
    const cardFee = await readCardFeePolicy(this.prisma, orgId, account.currency);

    const payment = await this.prisma.$transaction(async (tx) => {
      await this.lockAccount(tx, account);
      const quote = await this.quoteFor(tx, account, input.selection, cardFee);
      if (quote.quoteVersion !== input.quoteVersion)
        throw new ConflictException({
          code: 'stale_quote',
          message: 'What you owe has changed. Check the new total and pay again.',
        });
      if (quote.totalMinor <= 0) throw new ConflictException('Nothing is due.');
      const reusable = await tx.familyPayment.findFirst({
        where: {
          orgId,
          billingAccountId: account.id,
          origin: 'checkout',
          status: 'open',
          quoteVersion: quote.quoteVersion,
          stripeSessionId: { not: null },
          createdAt: { gt: new Date(Date.now() - CHECKOUT_LIFETIME_MS + 60 * 60_000) },
        },
      });
      if (reusable) return { reuse: reusable, created: null, quote: null };
      const created = await tx.familyPayment.create({
        data: {
          orgId,
          billingAccountId: account.id,
          currency: account.currency,
          payerAccountId: guardianId,
          provider: 'stripe',
          origin: 'checkout',
          quoteVersion: quote.quoteVersion,
          amountMinor: BigInt(quote.totalMinor),
          ...cardFeeColumns(cardFeeOn(quote.totalMinor, cardFee)),
          stripeAccountId,
        },
      });
      await this.createItems(tx, created.id, orgId, quote);
      return { reuse: null, created, quote };
    });

    return this.openCheckout(payment, {
      stripeAccountId,
      account,
      returnUrl,
      ui: input.ui,
      description:
        payment.quote?.items.length === 1
          ? payment.quote.items[0]!.description
          : `${payment.quote?.items.length ?? 0} items`,
      lines:
        payment.quote?.items.map((item) => ({
          name: item.description,
          amountMinor: item.outstandingMinor,
        })) ?? [],
      taxLabel: cardFee?.taxLabel ?? null,
      retry: () => this.startPayment(authUserId, orgId, familyId, input),
    });
  }

  /**
   * Adds credit now through Stripe Checkout, like topping up a prepaid balance.
   * The amount must be within the organization's bounds; a repeat for the same
   * amount returns the same Checkout page while it is open.
   */
  async addCredit(
    authUserId: string,
    orgId: string,
    familyId: string,
    input: { currency: string; amountMinor: number; returnPath: string; ui?: CheckoutUi },
  ): Promise<CheckoutStartVM> {
    const guardianId = await requireGuardianForFamily(this.prisma, {
      authUserId,
      orgId,
      familyId,
    });
    const amountError = topUpAmountError(
      input.amountMinor,
      await readCreditBounds(this.prisma, orgId),
    );
    if (amountError) throw new BadRequestException(amountError);
    const stripeAccountId = await this.payments.requireStripeCheckoutAccount(orgId);
    const origin = webOrigin();
    if (!this.stripe.gateway || !origin)
      throw new ServiceUnavailableException('Online payment is unavailable.');
    const returnUrl = webReturnUrl(origin, input.returnPath);
    if (!returnUrl)
      throw new BadRequestException('Return path must be a path on the web app');
    const account = await this.account(orgId, familyId, input.currency);
    const cardFee = await readCardFeePolicy(this.prisma, orgId, account.currency);
    const fee = cardFeeOn(input.amountMinor, cardFee);
    const quoteVersion = sha256(
      `credit:${account.id}:${input.amountMinor}${feeVersion(fee.chargeMinor)}`,
    );

    const payment = await this.prisma.$transaction(async (tx) => {
      await this.lockAccount(tx, account);
      const reusable = await tx.familyPayment.findFirst({
        where: {
          orgId,
          billingAccountId: account.id,
          origin: 'checkout',
          status: 'open',
          quoteVersion,
          stripeSessionId: { not: null },
          createdAt: { gt: new Date(Date.now() - CHECKOUT_LIFETIME_MS + 60 * 60_000) },
        },
      });
      if (reusable) return { reuse: reusable, created: null };
      const created = await tx.familyPayment.create({
        data: {
          orgId,
          billingAccountId: account.id,
          currency: account.currency,
          payerAccountId: guardianId,
          provider: 'stripe',
          origin: 'checkout',
          quoteVersion,
          amountMinor: BigInt(input.amountMinor),
          ...cardFeeColumns(fee),
          stripeAccountId,
        },
      });
      await this.createCreditItem(tx, created.id, orgId, input.amountMinor);
      return { reuse: null, created };
    });

    return this.openCheckout(payment, {
      stripeAccountId,
      account,
      returnUrl,
      ui: input.ui,
      description: 'Account credit',
      lines: [{ name: 'Account credit', amountMinor: input.amountMinor }],
      taxLabel: cardFee?.taxLabel ?? null,
      retry: () => this.addCredit(authUserId, orgId, familyId, input),
    });
  }

  /**
   * ADR-032: a credit payment another flow owns (a tutor's proposal the family is
   * accepting), created in that flow's transaction so the two commit together. When
   * it is paid, settlement adds it to the family's credit as any top-up.
   */
  async createLinkedCreditPayment(
    tx: Tx,
    input: {
      orgId: string;
      familyId: string;
      currency: string;
      payerAccountId: string;
      amountMinor: number;
      /** Ties the payment to what it pays for, so a repeat finds the same one. */
      purpose: string;
      /** ADR-035: the card fee policy, read before the caller's transaction. */
      cardFee?: CardFeePolicyVM | null;
    },
  ) {
    const stripeAccountId = await this.payments.requireStripeCheckoutAccount(input.orgId);
    if (!this.stripe.gateway || !webOrigin())
      throw new ServiceUnavailableException('Online payment is unavailable.');
    // A pay-after family may have no account yet: the payment opens one (ADR-032).
    const { id: billingAccountId } = await ensureBillingAccount(tx, {
      orgId: input.orgId,
      familyId: input.familyId,
      currency: input.currency.toUpperCase(),
    });
    const account = await tx.familyBillingAccount.findUniqueOrThrow({
      where: { id: billingAccountId },
    });
    await this.lockAccount(tx, account);
    const fee = cardFeeOn(input.amountMinor, input.cardFee ?? null);
    const created = await tx.familyPayment.create({
      data: {
        orgId: input.orgId,
        billingAccountId: account.id,
        currency: account.currency,
        payerAccountId: input.payerAccountId,
        provider: 'stripe',
        origin: 'checkout',
        quoteVersion: sha256(
          `${input.purpose}:${account.id}:${input.amountMinor}${feeVersion(fee.chargeMinor)}`,
        ),
        amountMinor: BigInt(input.amountMinor),
        ...cardFeeColumns(fee),
        stripeAccountId,
      },
    });
    await this.createCreditItem(tx, created.id, input.orgId, input.amountMinor);
    return { paymentId: created.id };
  }

  /**
   * Opens (or reopens) the payment page for a payment `createLinkedCreditPayment`
   * made. Null when the payment is no longer open: it was paid, or its page expired.
   */
  async openLinkedPayment(
    paymentId: string,
    input: { returnPath: string; ui?: CheckoutUi; description: string },
  ): Promise<CheckoutStartVM | null> {
    const payment = await this.prisma.familyPayment.findUnique({
      where: { id: paymentId },
    });
    if (!payment || payment.status !== 'open' || !payment.stripeAccountId) return null;
    const origin = webOrigin();
    const returnUrl = origin ? webReturnUrl(origin, input.returnPath) : null;
    if (!returnUrl)
      throw new BadRequestException('Return path must be a path on the web app');
    const account = await this.prisma.familyBillingAccount.findUniqueOrThrow({
      where: { id: payment.billingAccountId },
    });
    const amountMinor = Number(payment.amountMinor);
    return this.openCheckout(
      payment.stripeSessionId
        ? {
            reuse: { id: payment.id, stripeSessionId: payment.stripeSessionId },
            created: null,
          }
        : { reuse: null, created: payment },
      {
        stripeAccountId: payment.stripeAccountId,
        account,
        returnUrl,
        ui: input.ui,
        description: input.description,
        lines: [{ name: input.description, amountMinor }],
        taxLabel:
          (await readCardFeePolicy(this.prisma, account.orgId, account.currency))
            ?.taxLabel ?? null,
        // A page that can't be reopened leaves the payment expired; the caller starts again.
        retry: async () => {
          throw new ConflictException({
            code: 'checkout_closed',
            message: 'This payment page has closed. Accept the lessons again.',
          });
        },
      },
    );
  }

  /**
   * Reopens an open Checkout page, or creates one for a new payment. A page made
   * for the other UI (ADR-030) is closed and the payment made again.
   */
  private async openCheckout(
    payment:
      | { reuse: { id: string; stripeSessionId: string | null }; created: null }
      | {
          reuse: null;
          created: {
            id: string;
            amountMinor: bigint;
            cardFeeMinor?: bigint;
            cardFeeTaxMinor?: bigint;
          };
        },
    input: {
      stripeAccountId: string;
      account: Account;
      returnUrl: string;
      ui: CheckoutUi | undefined;
      description: string;
      lines: Array<{ name: string; amountMinor: number }>;
      /** The tax's name on the card fee line, from the fee policy. */
      taxLabel?: string | null;
      retry: () => Promise<CheckoutStartVM>;
    },
  ): Promise<CheckoutStartVM> {
    const gateway = this.stripe.gateway!;
    const client = await this.payments.checkoutClient(
      input.account.orgId,
      input.stripeAccountId,
    );
    const ui = checkoutUiFor(input.ui, client);
    if (payment.reuse) {
      const sessionId = payment.reuse.stripeSessionId!;
      const open = await gateway.openCheckoutSession({
        accountId: input.stripeAccountId,
        sessionId,
      });
      if (open && sessionUi(open) === ui) return toCheckoutStart(open, client);
      if (
        open &&
        !(await gateway.expireCheckoutSession({
          accountId: input.stripeAccountId,
          sessionId,
        }))
      )
        throw new ConflictException({
          code: 'checkout_closed',
          message: 'This payment was just completed. Refresh to see it.',
        });
      await this.prisma.familyPayment.updateMany({
        where: { id: payment.reuse.id, status: 'open' },
        data: { status: 'expired' },
      });
      return input.retry();
    }
    const customerId = await this.savedCustomerId(input.account.id);
    const amountMinor = Number(payment.created.amountMinor);
    const session = await gateway.createFamilyCheckoutSession({
      paymentId: payment.created.id,
      accountId: input.stripeAccountId,
      customerId: customerId ?? undefined,
      amountMinor,
      currency: input.account.currency,
      description: input.description,
      lines: input.lines,
      cardFeeLines: cardFeeLines(payment.created, input.taxLabel ?? null),
      successUrl: withQuery(input.returnUrl, { payment: 'success' }),
      cancelUrl: withQuery(input.returnUrl, { payment: 'cancelled' }),
      ui,
      adaptivePricing: await adaptivePricingEnabled(
        this.prisma,
        input.account.orgId,
        undefined,
        input.account.currency,
      ),
    });
    await this.prisma.familyPayment.update({
      where: { id: payment.created.id },
      data: { stripeSessionId: session.id },
    });
    return toCheckoutStart(session, client);
  }

  /**
   * Where a checkout session stands, for the page waiting on it (ADR-030). Only
   * a billing guardian of the family it belongs to may read it; anyone else is
   * told it doesn't exist, so session ids can't be probed.
   */
  async checkoutState(
    authUserId: string,
    orgId: string,
    sessionId: string,
  ): Promise<CheckoutStateVM> {
    const [attempt, payment, method] = await Promise.all([
      this.prisma.bookingCheckoutAttempt.findFirst({
        where: { orgId, stripeSessionId: sessionId },
        select: { holdId: true, settledAt: true, settlementOutcome: true },
      }),
      this.prisma.familyPayment.findFirst({
        where: { orgId, stripeSessionId: sessionId },
        select: { billingAccountId: true, status: true },
      }),
      this.prisma.familyPaymentMethod.findFirst({
        where: { orgId, stripeSetupSessionId: sessionId },
        select: { billingAccountId: true, status: true },
      }),
    ]);
    const notFound = () => new NotFoundException('Checkout not found');
    const owner = async (familyId: string | undefined) => {
      if (!familyId) throw notFound();
      try {
        await requireGuardianForFamily(this.prisma, { authUserId, orgId, familyId });
      } catch (error) {
        if (error instanceof ForbiddenException) throw notFound();
        throw error;
      }
    };
    const familyOf = async (billingAccountId: string) =>
      (
        await this.prisma.familyBillingAccount.findUnique({
          where: { id: billingAccountId },
          select: { familyId: true },
        })
      )?.familyId;

    if (attempt) {
      const hold = await this.prisma.bookingHold.findUnique({
        where: { id: attempt.holdId },
        select: { billingFamilyId: true, status: true },
      });
      await owner(hold?.billingFamilyId);
      if (attempt.settledAt)
        return {
          kind: 'booking',
          state: 'settled',
          bookingOutcome: attempt.settlementOutcome as 'confirmed' | 'credit_only',
        };
      return {
        kind: 'booking',
        // A hold that ended unpaid can't be paid any more; a late payment
        // still settles, as credit, and this reads settled again.
        state: hold?.status === 'held' ? 'pending' : 'expired',
        bookingOutcome: null,
      };
    }
    if (payment) {
      await owner(await familyOf(payment.billingAccountId));
      const states = {
        open: 'pending',
        paid: 'settled',
        failed: 'failed',
        expired: 'expired',
      } as const;
      return {
        kind: 'payment',
        state: states[payment.status as keyof typeof states] ?? 'pending',
        bookingOutcome: null,
      };
    }
    if (method) {
      await owner(await familyOf(method.billingAccountId));
      const states = {
        pending: 'pending',
        active: 'settled',
        removed: 'expired',
      } as const;
      return {
        kind: 'card',
        state: states[method.status as keyof typeof states] ?? 'pending',
        bookingOutcome: null,
      };
    }
    throw notFound();
  }

  /**
   * Opens a Stripe setup page to save a card for autopay (TASK-013). Consent sent
   * with it turns autopay on once the card is saved.
   */
  async startCardSetup(
    authUserId: string,
    orgId: string,
    familyId: string,
    input: {
      currency: string;
      returnPath: string;
      autopayConsentText?: string;
      /** The signed-in guardian's email, to fill in at Stripe. */
      payerEmail?: string;
      /** The form on our own page, or Stripe's hosted page (default). */
      ui?: CheckoutUi;
    },
  ): Promise<CheckoutStartVM> {
    const guardianId = await requireGuardianForFamily(this.prisma, {
      authUserId,
      orgId,
      familyId,
    });
    const consentText = acceptedAutopayConsent(input.autopayConsentText);
    const stripeAccountId = await this.payments.requireStripeCheckoutAccount(orgId);
    const gateway = this.stripe.gateway;
    const origin = webOrigin();
    if (!gateway || !origin)
      throw new ServiceUnavailableException('Saving a card is unavailable.');
    const returnUrl = webReturnUrl(origin, input.returnPath);
    if (!returnUrl)
      throw new BadRequestException('Return path must be a path on the web app');
    const account = await this.prisma.$transaction((tx) =>
      ensureBillingAccount(tx, {
        orgId,
        familyId,
        currency: input.currency.toUpperCase(),
      }),
    );
    const customerId =
      (await this.savedCustomerId(account.id)) ??
      (await gateway.ensureCustomer({
        accountId: stripeAccountId,
        billingAccountId: account.id,
        email: input.payerEmail,
      }));
    const method = await this.prisma.familyPaymentMethod.create({
      data: {
        orgId,
        billingAccountId: account.id,
        currency: account.currency,
        provider: 'stripe',
        stripeAccountId,
        stripeCustomerId: customerId,
        ...(consentText
          ? {
              autopayConsentedByAccountId: guardianId,
              autopayConsentedAt: new Date(),
              autopayConsentText: consentText,
            }
          : {}),
      },
    });
    const client: CheckoutClient | null = await this.payments.checkoutClient(
      orgId,
      stripeAccountId,
    );
    const session = await gateway.createSetupSession({
      methodId: method.id,
      accountId: stripeAccountId,
      customerId,
      currency: account.currency,
      successUrl: withQuery(returnUrl, { card: 'saved' }),
      cancelUrl: withQuery(returnUrl, { card: 'cancelled' }),
      ui: checkoutUiFor(input.ui, client),
    });
    await this.prisma.familyPaymentMethod.update({
      where: { id: method.id },
      data: { stripeSetupSessionId: session.id },
    });
    return toCheckoutStart(session, client);
  }

  /** Turns autopay on or off for the saved card; consent is recorded with its text. */
  async setAutopay(
    authUserId: string,
    orgId: string,
    familyId: string,
    input: { currency: string; enabled: boolean; consentText?: string },
  ) {
    const guardianId = await requireGuardianForFamily(this.prisma, {
      authUserId,
      orgId,
      familyId,
    });
    const account = await this.account(orgId, familyId, input.currency);
    const method = await this.prisma.familyPaymentMethod.findFirst({
      where: { orgId, billingAccountId: account.id, status: 'active' },
    });
    if (!method) throw new ConflictException('Save a card before turning on autopay.');
    const consentText = input.enabled ? acceptedAutopayConsent(input.consentText) : null;
    if (input.enabled && !consentText)
      throw new BadRequestException('Autopay needs the consent the family accepted.');
    await this.prisma.$transaction(async (tx) => {
      await tx.familyPaymentMethod.update({
        where: { id: method.id },
        data: input.enabled
          ? {
              autopayConsentedByAccountId: guardianId,
              autopayConsentedAt: new Date(),
              autopayConsentText: consentText,
            }
          : {
              autopayConsentedByAccountId: null,
              autopayConsentedAt: null,
              autopayConsentText: null,
            },
      });
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'guardian',
        actorId: guardianId,
        action: input.enabled ? 'autopay_enabled' : 'autopay_disabled',
        targetId: method.id,
        reason: input.enabled
          ? 'Guardian turned on autopay'
          : 'Guardian turned off autopay',
        requestSource: 'billing-api',
        beforeValues: { autopay: Boolean(method.autopayConsentedAt) },
        afterValues: { autopay: input.enabled },
      });
    });
    return this.summaryOf(orgId, familyId);
  }

  /**
   * Turns auto-reload on or off. The amounts must fit the organization's
   * bounds, and turning it on records the consent naming those amounts, which
   * also clears a pause from earlier failed charges.
   */
  async setAutoReload(
    authUserId: string,
    orgId: string,
    familyId: string,
    input: {
      currency: string;
      enabled: boolean;
      thresholdMinor?: number;
      reloadMinor?: number;
      weeklyCapMinor?: number;
      consentText?: string;
    },
  ) {
    const guardianId = await requireGuardianForFamily(this.prisma, {
      authUserId,
      orgId,
      familyId,
    });
    const account = await this.account(orgId, familyId, input.currency);
    const existing = await this.prisma.familyAutoReloadSetting.findUnique({
      where: { billingAccountId: account.id },
    });
    const amounts = {
      thresholdMinor: input.thresholdMinor ?? Number(existing?.thresholdMinor ?? NaN),
      reloadMinor: input.reloadMinor ?? Number(existing?.reloadMinor ?? NaN),
      weeklyCapMinor: input.weeklyCapMinor ?? Number(existing?.weeklyCapMinor ?? NaN),
    };
    if (!input.enabled && !existing) return this.summaryOf(orgId, familyId);
    if (input.enabled) {
      const method = await this.prisma.familyPaymentMethod.findFirst({
        where: { orgId, billingAccountId: account.id, status: 'active' },
        select: { id: true },
      });
      if (!method)
        throw new ConflictException('Save a card before turning on auto-reload.');
      const error = autoReloadSettingsError(
        amounts,
        await readCreditBounds(this.prisma, orgId),
      );
      if (error) throw new BadRequestException(error);
      if (
        input.consentText?.trim() !==
        autoReloadConsentText({ currency: account.currency, ...amounts })
      )
        throw new BadRequestException(
          'Auto-reload needs the consent for these amounts. Review them and try again.',
        );
    }
    const now = new Date();
    const values = input.enabled
      ? {
          enabled: true,
          thresholdMinor: BigInt(amounts.thresholdMinor),
          reloadMinor: BigInt(amounts.reloadMinor),
          weeklyCapMinor: BigInt(amounts.weeklyCapMinor),
          consentedByAccountId: guardianId,
          consentedAt: now,
          consentText: input.consentText!.trim(),
          updatedAt: now,
        }
      : {
          enabled: false,
          consentedByAccountId: null,
          consentedAt: null,
          consentText: null,
          updatedAt: now,
        };
    await this.prisma.$transaction(async (tx) => {
      if (existing)
        await tx.familyAutoReloadSetting.update({
          where: { billingAccountId: account.id },
          data: values,
        });
      // Without a row only turning it on gets here (turning off returned early).
      else
        await tx.familyAutoReloadSetting.create({
          data: {
            billingAccountId: account.id,
            orgId,
            currency: account.currency,
            thresholdMinor: BigInt(amounts.thresholdMinor),
            reloadMinor: BigInt(amounts.reloadMinor),
            weeklyCapMinor: BigInt(amounts.weeklyCapMinor),
            ...values,
          },
        });
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'guardian',
        actorId: guardianId,
        action: input.enabled ? 'auto_reload_enabled' : 'auto_reload_disabled',
        targetId: account.id,
        reason: input.enabled
          ? 'Guardian turned on auto-reload'
          : 'Guardian turned off auto-reload',
        requestSource: 'billing-api',
        beforeValues: existing
          ? {
              enabled: existing.enabled,
              thresholdMinor: Number(existing.thresholdMinor),
              reloadMinor: Number(existing.reloadMinor),
              weeklyCapMinor: Number(existing.weeklyCapMinor),
            }
          : {},
        afterValues: input.enabled ? { enabled: true, ...amounts } : { enabled: false },
      });
    });
    return this.summaryOf(orgId, familyId);
  }

  /** Removes the saved card; autopay stops with it. */
  async removeCard(
    authUserId: string,
    orgId: string,
    familyId: string,
    methodId: string,
  ) {
    const guardianId = await requireGuardianForFamily(this.prisma, {
      authUserId,
      orgId,
      familyId,
    });
    const [method] = await this.prisma.$queryRaw<
      Array<{
        id: string;
        billingAccountId: string;
        stripeAccountId: string;
        paymentMethodId: string | null;
      }>
    >`
      select method.id, method.billing_account_id as "billingAccountId",
             method.stripe_account_id as "stripeAccountId",
             method.stripe_payment_method_id as "paymentMethodId"
        from public.family_payment_methods method
        join public.family_billing_accounts account on account.id = method.billing_account_id
       where method.org_id = ${orgId}::uuid and method.id = ${methodId}::uuid
         and account.family_id = ${familyId}::uuid and method.status <> 'removed'
    `;
    if (!method) throw new NotFoundException('Card not found');
    await this.prisma.$transaction(async (tx) => {
      await tx.familyPaymentMethod.update({
        where: { id: method.id },
        data: {
          status: 'removed',
          autopayConsentedByAccountId: null,
          autopayConsentedAt: null,
          autopayConsentText: null,
        },
      });
      // Auto-reload charges the saved card; it stops with it.
      await tx.familyAutoReloadSetting.updateMany({
        where: { orgId, billingAccountId: method.billingAccountId, enabled: true },
        data: {
          enabled: false,
          consentedByAccountId: null,
          consentedAt: null,
          consentText: null,
          updatedAt: new Date(),
        },
      });
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'guardian',
        actorId: guardianId,
        action: 'payment_method_removed',
        targetId: method.id,
        reason: 'Guardian removed the saved card',
        requestSource: 'billing-api',
        beforeValues: { status: 'active' },
        afterValues: { status: 'removed' },
      });
    });
    if (method.paymentMethodId)
      await this.stripe.gateway
        ?.detachPaymentMethod({
          accountId: method.stripeAccountId,
          paymentMethodId: method.paymentMethodId,
        })
        .catch((error: unknown) =>
          this.logger.warn(`Detaching card ${method.id} failed: ${String(error)}`),
        );
    return this.summaryOf(orgId, familyId);
  }

  /**
   * The families the caller is a guardian in, and whether they may manage
   * billing for each (REQ-011): a guardian without billing permission is told
   * another guardian manages it instead of seeing amounts.
   */
  async myFamilies(authUserId: string, orgId: string): Promise<MyBillingFamiliesVM> {
    const rows = await this.prisma.$queryRaw<
      Array<{ familyId: string; displayName: string | null; canManageBilling: boolean }>
    >`
      select family.id as "familyId", family.display_name as "displayName",
             bool_or(link.permissions_scope is null
                     or 'billing' = any(link.permissions_scope)) as "canManageBilling"
        from public.accounts guardian
        join public.family_links link on link.org_id = guardian.org_id
         and link.guardian_account_id = guardian.id and link.deleted_at is null
         and link.child_account_id <> guardian.id
        join public.families family on family.org_id = link.org_id
         and family.id = link.family_id and family.deleted_at is null
       where guardian.org_id = ${orgId}::uuid and guardian.auth_user_id = ${authUserId}::uuid
         and guardian.status = 'active' and guardian.deleted_at is null
         and exists (
           select 1 from public.profiles profile
            where profile.org_id = guardian.org_id and profile.account_id = guardian.id
              and profile.kind = 'guardian' and profile.deleted_at is null
         )
       group by family.id, family.display_name
       order by family.display_name nulls last, family.id
    `;
    const org = await this.prisma.$queryRaw<Array<{ slug: string | null }>>`
      select slug from public.orgs where id = ${orgId}::uuid`;
    return { families: rows, orgSlug: org[0]?.slug ?? null };
  }

  // ----------------------------------------------------------------- staff

  /**
   * Payments staff must reconcile (TASK-024, REQ-026). Money is never kept
   * silently: what settlement could not apply or reserve stays listed here
   * until staff record what they did about it.
   */
  async paymentExceptions(
    authUserId: string,
    orgId: string,
  ): Promise<FamilyPaymentExceptionsVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        familyId: string;
        familyName: string | null;
        origin: FamilyPaymentVM['origin'];
        currency: string;
        amountMinor: bigint;
        unappliedMinor: bigint;
        unreservedLessonCount: number;
        paidAt: Date | null;
        settledAt: Date | null;
        settlementAttempts: number;
        lastError: string | null;
      }>
    >`
      select payment.id, account.family_id as "familyId", family.display_name as "familyName",
             payment.origin, payment.currency, payment.amount_minor as "amountMinor",
             payment.unapplied_minor as "unappliedMinor",
             payment.unreserved_lesson_count as "unreservedLessonCount",
             payment.paid_at as "paidAt", payment.settled_at as "settledAt",
             payment.settlement_attempts as "settlementAttempts",
             payment.settlement_last_error as "lastError"
        from public.family_payments payment
        join public.family_billing_accounts account on account.id = payment.billing_account_id
        left join public.families family
          on family.org_id = account.org_id and family.id = account.family_id
       where payment.org_id = ${orgId}::uuid and payment.status = 'paid'
         and payment.reconciled_at is null
         and (payment.settled_at is null or payment.unapplied_minor > 0
              or payment.unreserved_lesson_count > 0)
       order by payment.paid_at desc nulls last
       limit 200
    `;
    return {
      exceptions: rows.map((row) => ({
        paymentId: row.id,
        kinds: [
          ...(row.settledAt ? [] : (['settlement_failed'] as const)),
          ...(row.unappliedMinor > 0n ? (['unapplied_remainder'] as const) : []),
          ...(row.unreservedLessonCount > 0 ? (['lessons_not_reserved'] as const) : []),
        ],
        familyId: row.familyId,
        familyName: row.familyName,
        origin: row.origin,
        currency: row.currency,
        amountMinor: Number(row.amountMinor),
        unappliedMinor: Number(row.unappliedMinor),
        unreservedLessonCount: row.unreservedLessonCount,
        paidAt: row.paidAt?.toISOString() ?? null,
        settlementAttempts: row.settlementAttempts,
        lastError: row.lastError,
      })),
    };
  }

  /** Records what staff did about a payment exception; it then leaves the list. */
  async reconcilePayment(
    authUserId: string,
    orgId: string,
    paymentId: string,
    input: { note: string },
  ) {
    const staffId = await requireBillingStaff(
      authUserId,
      orgId,
      'billing.operate',
      await this.paymentFamily(orgId, paymentId),
    );
    const note = input.note.trim();
    if (!note) throw new BadRequestException('Describe what was done');
    await this.prisma.$transaction(async (tx) => {
      const [payment] = await tx.$queryRaw<
        Array<{
          settledAt: Date | null;
          reconciledAt: Date | null;
          unappliedMinor: bigint;
          unreservedLessonCount: number;
        }>
      >`
        select settled_at as "settledAt", reconciled_at as "reconciledAt",
               unapplied_minor as "unappliedMinor",
               unreserved_lesson_count as "unreservedLessonCount"
          from public.family_payments
         where org_id = ${orgId}::uuid and id = ${paymentId}::uuid and status = 'paid'
         for update
      `;
      if (!payment) throw new NotFoundException('Payment not found');
      if (payment.reconciledAt) throw new ConflictException('Already reconciled');
      // Money that never reached the ledger can't be signed off; retry settlement first.
      if (!payment.settledAt)
        throw new ConflictException(
          'Settle the payment before reconciling it; it is not on the ledger yet.',
        );
      await tx.familyPayment.update({
        where: { id: paymentId },
        data: {
          reconciledAt: new Date(),
          reconciledByAccountId: staffId,
          reconciliationNote: note.slice(0, 1000),
        },
      });
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'staff',
        actorId: staffId,
        action: 'family_payment_reconciled',
        targetId: paymentId,
        reason: note.slice(0, 1000),
        requestSource: 'billing-api',
        beforeValues: {
          unappliedMinor: Number(payment.unappliedMinor),
          unreservedLessonCount: payment.unreservedLessonCount,
        },
        afterValues: { reconciled: true },
      });
    });
    return { reconciled: paymentId };
  }

  /** Staff retry a payment whose settlement keeps failing, ignoring the sweep's limit. */
  async retrySettlement(authUserId: string, orgId: string, paymentId: string) {
    const staffId = await requireBillingStaff(
      authUserId,
      orgId,
      'billing.operate',
      await this.paymentFamily(orgId, paymentId),
    );
    const payment = await this.prisma.familyPayment.findFirst({
      where: { orgId, id: paymentId, status: 'paid' },
      select: { id: true },
    });
    if (!payment) throw new NotFoundException('Payment not found');
    const result = await this.settle(paymentId, {
      actor: { kind: 'staff', id: staffId },
      reason: 'Staff retried settlement',
    });
    return { settled: Boolean(result), unappliedMinor: result?.unappliedMinor ?? 0 };
  }

  /**
   * The family a payment is from, for a team's check (ADR-037). Unknown payments check the
   * role alone, and are then not found.
   */
  private async paymentFamily(orgId: string, paymentId: string) {
    if (!UUID.test(paymentId)) return undefined;
    const [row] = await this.prisma.$queryRaw<Array<{ familyId: string }>>`
      select account.family_id as "familyId"
        from public.family_payments payment
        join public.family_billing_accounts account on account.id = payment.billing_account_id
       where payment.org_id = ${orgId}::uuid and payment.id = ${paymentId}::uuid`;
    return row ? { familyId: row.familyId } : undefined;
  }

  async summaryForStaff(authUserId: string, orgId: string, familyId: string) {
    await requireBillingStaff(authUserId, orgId, 'billing.view', { familyId });
    return this.summaryOf(orgId, familyId);
  }

  async quoteForStaff(
    authUserId: string,
    orgId: string,
    familyId: string,
    input: { currency: string; selection: FamilyPaymentSelection },
  ) {
    await requireBillingStaff(authUserId, orgId, 'billing.view', { familyId });
    const account = await this.account(orgId, familyId, input.currency);
    return this.quoteFor(this.prisma, account, input.selection);
  }

  /**
   * Staff record money received outside Stripe, such as a bank transfer
   * (REQ-021). It settles like any payment; more than the quote becomes credit.
   */
  async recordExternalPayment(
    authUserId: string,
    orgId: string,
    familyId: string,
    input: {
      currency: string;
      selection: FamilyPaymentSelection;
      quoteVersion: string;
      amountMinor: number;
      externalReference: string;
      reason?: string;
    },
  ) {
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.operate', {
      familyId,
    });
    if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0)
      throw new BadRequestException(
        'Amount must be a positive whole number of minor units',
      );
    const reference = input.externalReference.trim();
    if (!reference) throw new BadRequestException('A payment reference is required');
    const account = await this.account(orgId, familyId, input.currency);
    const paymentId = await this.prisma.$transaction(async (tx) => {
      await this.lockAccount(tx, account);
      const existing = await tx.familyPayment.findFirst({
        where: {
          orgId,
          billingAccountId: account.id,
          origin: 'staff_record',
          externalReference: reference.slice(0, 200),
        },
        select: { id: true },
      });
      if (existing) {
        throw new ConflictException({
          code: 'payment_reference_used',
          message:
            'This payment reference was already recorded for this billing account.',
        });
      }
      const quote = await this.quoteFor(tx, account, input.selection);
      if (quote.quoteVersion !== input.quoteVersion)
        throw new ConflictException({
          code: 'stale_quote',
          message: 'What the family owes has changed. Check the new total.',
        });
      const payment = await tx.familyPayment.create({
        data: {
          orgId,
          billingAccountId: account.id,
          currency: account.currency,
          provider: 'manual',
          origin: 'staff_record',
          quoteVersion: quote.quoteVersion,
          amountMinor: BigInt(input.amountMinor),
          status: 'paid',
          paidAt: new Date(),
          externalReference: reference.slice(0, 200),
        },
      });
      await this.createItems(tx, payment.id, orgId, quote);
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'staff',
        actorId: staffId,
        action: 'family_payment_recorded',
        targetId: payment.id,
        reason: input.reason?.trim() || `Payment ${reference}`,
        requestSource: 'billing-api',
        beforeValues: {},
        afterValues: {
          amountMinor: input.amountMinor,
          currency: account.currency,
          externalReference: reference,
        },
      });
      return payment.id;
    });
    await this.settle(paymentId, {
      actor: { kind: 'staff', id: staffId },
      reason: input.reason?.trim() || `Payment ${reference} recorded`,
    });
    return this.summaryOf(orgId, familyId);
  }

  // ------------------------------------------------------------ settlement

  /**
   * Turns a paid payment into credit, then applies it to the quoted items in
   * order. A top-up's share stays as credit and reserves its lessons; a bill
   * or owed lesson's share is applied to it. Whatever no item can take (an
   * item was voided or paid meanwhile) stays as credit (REQ-026).
   */
  async settle(
    paymentId: string,
    by: { actor: LedgerActor; reason?: string } = { actor: { kind: 'stripe', id: null } },
  ) {
    try {
      return await this.prisma.$transaction((tx) => this.settleInTx(tx, paymentId, by), {
        timeout: 30_000,
        maxWait: 5_000,
      });
    } catch (error) {
      await this.prisma.familyPayment.updateMany({
        where: { id: paymentId, settledAt: null },
        data: {
          settlementAttempts: { increment: 1 },
          settlementLastError: String(error).slice(0, 500),
        },
      });
      throw error;
    }
  }

  private async settleInTx(
    tx: Tx,
    paymentId: string,
    { actor, reason }: { actor: LedgerActor; reason?: string },
  ) {
    const [payment] = await tx.$queryRaw<
      Array<{
        id: string;
        orgId: string;
        billingAccountId: string;
        status: string;
        settledAt: Date | null;
        amountMinor: bigint;
        cardFeeMinor: bigint;
        cardFeeTaxMinor: bigint;
        externalRef: string | null;
        origin: string;
      }>
    >`
      select id, org_id as "orgId", billing_account_id as "billingAccountId", status, origin,
             settled_at as "settledAt", amount_minor as "amountMinor",
             card_fee_minor as "cardFeeMinor", card_fee_tax_minor as "cardFeeTaxMinor",
             coalesce(stripe_payment_intent_id, external_reference) as "externalRef"
        from public.family_payments where id = ${paymentId}::uuid for update
    `;
    if (!payment || payment.status !== 'paid' || payment.settledAt) return null;
    const amount = Number(payment.amountMinor);
    const purchase = await postLedgerOperation(tx, {
      orgId: payment.orgId,
      billingAccountId: payment.billingAccountId,
      operationKey: `family-payment:${payment.id}:purchase`,
      operation: { type: 'purchase', amountMinor: amount },
      actor,
      reason,
      externalReference: payment.externalRef ?? undefined,
      requestSource: 'family-payment-settlement',
    });
    const items = await tx.$queryRaw<
      Array<{
        id: string;
        itemKind: string;
        documentId: string | null;
        documentKind: string | null;
        documentStatus: string | null;
        lessonChargeId: string | null;
        quotedMinor: bigint;
        position: number;
      }>
    >`
      select item.id, item.item_kind as "itemKind", item.document_id as "documentId",
             document.kind as "documentKind", document.status as "documentStatus",
             item.lesson_charge_id as "lessonChargeId", item.quoted_minor as "quotedMinor",
             item.position
        from public.family_payment_items item
        left join public.billing_documents document on document.id = item.document_id
       where item.payment_id = ${payment.id}::uuid
       order by item.position
    `;
    const account = await tx.familyBillingAccount.findUniqueOrThrow({
      where: { id: payment.billingAccountId },
    });
    const open = new Map(
      (await readOpenItems(tx, account)).map((item) => [item.id, item.outstandingMinor]),
    );
    // An owed lesson is paid against its current charge version.
    const currentCharge = await this.currentChargeIds(
      tx,
      items.flatMap((item) => item.lessonChargeId ?? []),
    );
    const outstandingOf = (item: (typeof items)[number]) =>
      item.itemKind === 'document'
        ? (open.get(item.documentId!) ?? 0)
        : item.itemKind === 'owed_lesson'
          ? (open.get(currentCharge.get(item.lessonChargeId!) ?? '') ?? 0)
          : Number(item.quotedMinor);
    let unreservedLessons = 0;
    const plan = applyPaymentToItems(
      amount,
      items.map((item) => ({
        position: item.position,
        quotedMinor: Number(item.quotedMinor),
        outstandingMinor: outstandingOf(item),
      })),
    );
    for (const item of items) {
      const applied = plan.applied.find(
        (row) => row.position === item.position,
      )!.appliedMinor;
      let postingId: string | null = null;
      const isTopUp =
        item.documentKind === 'credit_top_up' || item.documentKind === 'catch_up_top_up';
      if (applied > 0 && item.itemKind !== 'credit' && !isTopUp) {
        const posted = await postLedgerOperation(tx, {
          orgId: payment.orgId,
          billingAccountId: payment.billingAccountId,
          operationKey: `family-payment:${payment.id}:item:${item.position}`,
          operation: { type: 'applied_to_bill', amountMinor: applied },
          // Pay the bill from this payment's own purchase (CON-004), so a later
          // refund of unused credit can never return money that paid a bill.
          allocateFrom: purchase.postingId,
          actor,
          reason,
          requestSource: 'family-payment-settlement',
        });
        postingId = posted.postingId;
      }
      await tx.familyPaymentItem.update({
        where: { id: item.id },
        data: { appliedMinor: BigInt(applied), ledgerPostingId: postingId },
      });
      if (
        item.documentId &&
        applied > 0 &&
        (await documentOutstanding(tx, item.documentId)) <= 0
      ) {
        await tx.billingDocument.update({
          where: { id: item.documentId },
          data: { status: 'paid', paidAt: new Date() },
        });
        if (isTopUp)
          unreservedLessons += await reserveTopUpLessons(tx, {
            orgId: payment.orgId,
            billingAccountId: payment.billingAccountId,
            documentId: item.documentId,
          });
      }
    }
    // ADR-024: a family's own credit top-up may earn the academy's bonus.
    if (payment.origin === 'checkout')
      await grantTopUpBonus(tx, {
        orgId: payment.orgId,
        billingAccountId: payment.billingAccountId,
        paymentId: payment.id,
        creditMinor: items
          .filter((item) => item.itemKind === 'credit')
          .reduce(
            (total, item) =>
              total +
              (plan.applied.find((row) => row.position === item.position)?.appliedMinor ??
                0),
            0,
          ),
        now: new Date(),
      });
    await tx.familyPayment.update({
      where: { id: payment.id },
      data: {
        settledAt: new Date(),
        purchasePostingId: purchase.postingId,
        unappliedMinor: BigInt(plan.unappliedMinor),
        unreservedLessonCount: unreservedLessons,
        settlementLastError: null,
      },
    });
    // TASK-025: the receipt commits with the settlement it reports.
    await enqueueBillingNotice(tx, {
      orgId: payment.orgId,
      familyId: account.familyId,
      verb: 'billing.payment.received',
      dedupeKey: `billing_notice:${payment.id}:received`,
      // What the card was charged, card fee and tax included (ADR-035).
      amountMinor: chargedMinor(payment),
      currency: account.currency,
      paymentId: payment.id,
    });
    if (plan.unappliedMinor > 0)
      this.logger.warn(
        `Family payment ${payment.id} left ${plan.unappliedMinor} as credit to reconcile`,
      );
    return { paymentId: payment.id, unappliedMinor: plan.unappliedMinor };
  }

  /** The current charge version for each charge an item points at. */
  private async currentChargeIds(tx: Tx, chargeIds: string[]) {
    if (!chargeIds.length) return new Map<string, string>();
    const rows = await tx.$queryRaw<Array<{ itemChargeId: string; currentId: string }>>`
      select quoted.id as "itemChargeId", latest.id as "currentId"
        from public.lesson_charges quoted
        join lateral (
          select id from public.lesson_charges newer
           where newer.org_id = quoted.org_id and newer.enrollment_id = quoted.enrollment_id
             and newer.occurrence_key = quoted.occurrence_key
           order by newer.version desc limit 1
        ) latest on true
       where quoted.id = any(${chargeIds}::uuid[])
    `;
    return new Map(rows.map((row) => [row.itemChargeId, row.currentId]));
  }

  /**
   * From the dispatch worker: settles paid payments whose settlement failed,
   * expires abandoned checkouts, and runs autopay.
   */
  async sweep(now = new Date()) {
    const unsettled = await this.prisma.familyPayment.findMany({
      where: {
        status: 'paid',
        settledAt: null,
        settlementAttempts: { lt: SETTLE_MAX_ATTEMPTS },
      },
      select: { id: true, origin: true },
      orderBy: { paidAt: 'asc' },
      take: SWEEP_LIMIT,
    });
    let settled = 0;
    for (const payment of unsettled) {
      try {
        if (await this.settle(payment.id)) settled += 1;
      } catch (error) {
        this.logger.error(
          `Settling family payment ${payment.id} failed: ${String(error)}`,
        );
      }
    }
    const expired = await this.prisma.familyPayment.updateMany({
      where: {
        status: 'open',
        origin: 'checkout',
        createdAt: { lt: new Date(now.getTime() - CHECKOUT_LIFETIME_MS) },
      },
      data: { status: 'expired' },
    });
    // Reminders before autopay, so "autopay tomorrow" never trails the charge.
    const reminded = await this.sendPaymentReminders(now);
    const autopay = await this.runAutopay(now);
    // After autopay, so credit paying a due bill is not reloaded twice.
    const autoReload = await this.runAutoReload(now);
    return { settled, expired: expired.count, reminded, ...autopay, ...autoReload };
  }

  /**
   * TASK-017 and TASK-025: one combined reminder per family for each event and
   * day, with Pay all due; and REQ-015 card-expiry reminders. Both are billing
   * notices with dedupe keys, so running every few minutes sends each once.
   */
  async sendPaymentReminders(now = new Date()) {
    const reminders = await sendCombinedPaymentReminders(this.prisma, this.logger, now);
    const cards = await sendCardExpiryReminders(this.prisma, this.logger, now);
    return reminders + cards;
  }

  /**
   * TASK-013: charges the saved card for what is due, at most once a day per
   * family account, and pauses after repeated failures so a declined card is
   * not retried forever. A card needing the family's confirmation fails and
   * the family pays from their billing page instead.
   */
  async runAutopay(now = new Date()) {
    const gateway = this.stripe.gateway;
    if (!gateway) return { autopayCharged: 0, autopayFailed: 0 };
    let charged = 0;
    let failed = 0;
    // Every consenting account, a batch at a time, so none is left behind.
    for await (const method of inBatches(
      (after) =>
        this.prisma.familyPaymentMethod.findMany({
          where: { status: 'active', autopayConsentedAt: { not: null } },
          orderBy: { id: 'asc' },
          take: SWEEP_BATCH,
          ...(after ? { cursor: { id: after }, skip: 1 } : {}),
        }),
      (row) => row.id,
    )) {
      try {
        const result = await this.autopayOne(method, now);
        if (result === 'charged') charged += 1;
        if (result === 'failed') failed += 1;
      } catch (error) {
        this.logger.error(
          `Autopay for ${method.billingAccountId} failed: ${String(error)}`,
        );
      }
    }
    return { autopayCharged: charged, autopayFailed: failed };
  }

  private async autopayOne(
    method: Awaited<ReturnType<PrismaService['familyPaymentMethod']['findFirstOrThrow']>>,
    now: Date,
  ) {
    if (await this.autopayPaused(method.billingAccountId, method.autopayConsentedAt!))
      return null;
    const account = await this.prisma.familyBillingAccount.findUniqueOrThrow({
      where: { id: method.billingAccountId },
    });
    // Due dates are billing-timezone dates; a UTC date would charge a day
    // early west of UTC.
    const settings = await this.prisma.orgBillingSetting.findFirst({
      where: { orgId: account.orgId, effectiveFrom: { lte: now } },
      orderBy: { effectiveFrom: 'desc' },
      select: { billingTimezone: true },
    });
    const today =
      getLocalDate(now.toISOString(), settings?.billingTimezone ?? 'UTC') ??
      now.toISOString().slice(0, 10);
    const cardFee = await readCardFeePolicy(
      this.prisma,
      account.orgId,
      account.currency,
      now,
    );
    const created = await this.prisma.$transaction(async (tx) => {
      await this.lockAccount(tx, account);
      // Under the account lock: an overlapping sweep that already created this
      // account's payment has committed it, so it is seen here and not charged twice.
      const recent = await tx.familyPayment.count({
        where: {
          billingAccountId: account.id,
          origin: 'autopay',
          createdAt: { gt: new Date(now.getTime() - AUTOPAY_SPACING_MS) },
        },
      });
      if (recent) return null;
      const due = (await readOpenItems(tx, account)).filter(
        (item) => item.dueDate <= today,
      );
      if (!due.length) return null;
      const quote = quoteFamilyPayment(due, { payAll: true });
      const provider = await tx.orgPaymentProvider.findUnique({
        where: { orgId_provider: { orgId: account.orgId, provider: 'stripe' } },
        select: {
          status: true,
          externalAccountId: true,
        },
      });
      if (
        provider?.status !== 'active' ||
        provider.externalAccountId !== method.stripeAccountId
      )
        return null;
      const payment = await tx.familyPayment.create({
        data: {
          orgId: account.orgId,
          billingAccountId: account.id,
          currency: account.currency,
          provider: 'stripe',
          origin: 'autopay',
          // The sweep's clock, so spacing and pausing follow the run that charged.
          createdAt: now,
          quoteVersion: quote.version,
          amountMinor: BigInt(quote.totalMinor),
          ...cardFeeColumns(cardFeeOn(quote.totalMinor, cardFee)),
          stripeAccountId: method.stripeAccountId,
          stripeCustomerId: method.stripeCustomerId,
        },
      });
      await this.createItems(tx, payment.id, account.orgId, {
        items: quote.items,
        quoteVersion: quote.version,
        totalMinor: quote.totalMinor,
        currency: account.currency,
      });
      return payment;
    });
    if (!created) return null;
    return this.chargeSavedCard(created, method, account);
  }

  /**
   * Charges the saved card for an automatic payment (autopay or auto-reload)
   * and records the outcome: a failure is marked and the family told; a
   * success settles at once; a charge still processing waits for the webhook.
   */
  private async chargeSavedCard(
    created: {
      id: string;
      amountMinor: bigint;
      cardFeeMinor?: bigint;
      cardFeeTaxMinor?: bigint;
      currency: string;
    },
    method: {
      stripeAccountId: string;
      stripeCustomerId: string;
      stripePaymentMethodId: string | null;
    },
    account: Account,
  ): Promise<'charged' | 'failed'> {
    const gateway = this.stripe.gateway!;
    const result = await gateway.chargeSavedMethod({
      paymentId: created.id,
      accountId: method.stripeAccountId,
      customerId: method.stripeCustomerId,
      paymentMethodId: method.stripePaymentMethodId!,
      // ADR-035: the card is charged the payment plus its card fee and tax.
      amountMinor: chargedMinor(created),
      currency: created.currency,
    });
    const intentId = result.id || null;
    if (result.status === 'failed') {
      await this.prisma.$transaction(async (tx) => {
        const marked = await tx.familyPayment.updateMany({
          where: { id: created.id, status: 'open' },
          data: {
            status: 'failed',
            failureReason: result.reason,
            stripePaymentIntentId: intentId,
          },
        });
        if (marked.count)
          await notifyPaymentFailed(tx, {
            orgId: account.orgId,
            familyId: account.familyId,
            paymentId: created.id,
            amountMinor: chargedMinor(created),
            currency: created.currency,
          });
      });
      return 'failed';
    }
    if (result.status === 'succeeded') {
      await this.prisma.familyPayment.updateMany({
        where: { id: created.id, status: { in: ['open', 'failed'] } },
        data: { status: 'paid', paidAt: new Date(), stripePaymentIntentId: intentId },
      });
      await this.settle(created.id).catch((error: unknown) =>
        this.logger.error(`Settling payment ${created.id} failed: ${String(error)}`),
      );
      return 'charged';
    }
    // Processing: the payment_intent webhook records the result.
    await this.prisma.familyPayment.update({
      where: { id: created.id },
      data: { stripePaymentIntentId: intentId },
    });
    return 'charged';
  }

  /**
   * Auto-reload: adds the family's reload amount from the saved card when
   * available credit drops below their threshold, within the guard rails in
   * family-credit-plan.ts. Every charge sends a receipt when it settles, and a
   * failure tells the family; repeated failures pause it.
   */
  async runAutoReload(now = new Date()) {
    if (!this.stripe.gateway) return { autoReloadCharged: 0, autoReloadFailed: 0 };
    let charged = 0;
    let failed = 0;
    // Every enabled setting, a batch at a time: processing doesn't change a
    // setting, so a fixed first batch would starve the rest.
    for await (const setting of inBatches(
      (after) =>
        this.prisma.familyAutoReloadSetting.findMany({
          where: { enabled: true },
          orderBy: { billingAccountId: 'asc' },
          take: SWEEP_BATCH,
          ...(after ? { cursor: { billingAccountId: after }, skip: 1 } : {}),
        }),
      (row) => row.billingAccountId,
    )) {
      try {
        const result = await this.autoReloadOne(setting.billingAccountId, now);
        if (result === 'charged') charged += 1;
        if (result === 'failed') failed += 1;
      } catch (error) {
        this.logger.error(
          `Auto-reload for ${setting.billingAccountId} failed: ${String(error)}`,
        );
      }
    }
    return { autoReloadCharged: charged, autoReloadFailed: failed };
  }

  private async autoReloadOne(billingAccountId: string, now: Date) {
    const account = await this.prisma.familyBillingAccount.findUniqueOrThrow({
      where: { id: billingAccountId },
    });
    const method = await this.prisma.familyPaymentMethod.findFirst({
      where: { billingAccountId, status: 'active' },
    });
    if (!method) return null;
    const bounds = await readCreditBounds(this.prisma, account.orgId, now);
    const cardFee = await readCardFeePolicy(
      this.prisma,
      account.orgId,
      account.currency,
      now,
    );
    const created = await this.prisma.$transaction(async (tx) => {
      // Locked, so two sweeps cannot both see room under the weekly maximum.
      await this.lockAccount(tx, account);
      const balances = await readBalances(tx, account.id);
      const { setting, state } = await readAutoReloadState(tx, account, {
        availableMinor: balances.paid_available + balances.promo_available,
        bounds,
        now,
      });
      if (!setting?.enabled || !state) return null;
      const decision = planAutoReload(state);
      if (decision.action !== 'charge') return null;
      const provider = await tx.orgPaymentProvider.findUnique({
        where: { orgId_provider: { orgId: account.orgId, provider: 'stripe' } },
        select: {
          status: true,
          externalAccountId: true,
        },
      });
      if (
        provider?.status !== 'active' ||
        provider.externalAccountId !== method.stripeAccountId
      )
        return null;
      const payment = await tx.familyPayment.create({
        data: {
          orgId: account.orgId,
          billingAccountId: account.id,
          currency: account.currency,
          payerAccountId: setting.consentedByAccountId,
          provider: 'stripe',
          origin: 'auto_reload',
          // The sweep's clock, so the weekly and daily limits follow the run that charged.
          createdAt: now,
          quoteVersion: sha256(`auto_reload:${account.id}:${now.toISOString()}`),
          amountMinor: BigInt(decision.amountMinor),
          ...cardFeeColumns(cardFeeOn(decision.amountMinor, cardFee)),
          stripeAccountId: method.stripeAccountId,
          stripeCustomerId: method.stripeCustomerId,
        },
      });
      await this.createCreditItem(tx, payment.id, account.orgId, decision.amountMinor);
      return payment;
    });
    if (!created) return null;
    return this.chargeSavedCard(created, method, account);
  }

  /** Autopay pauses after repeated failures since consent or the last success. */
  private async autopayPaused(billingAccountId: string, consentedAt: Date) {
    const lastPaid = await this.prisma.familyPayment.findFirst({
      where: { billingAccountId, status: 'paid' },
      orderBy: { paidAt: 'desc' },
      select: { paidAt: true },
    });
    const since =
      lastPaid?.paidAt && lastPaid.paidAt > consentedAt ? lastPaid.paidAt : consentedAt;
    const failures = await this.prisma.familyPayment.count({
      where: {
        billingAccountId,
        origin: 'autopay',
        status: 'failed',
        createdAt: { gt: since },
      },
    });
    return failures >= AUTOPAY_MAX_FAILURES;
  }

  // --------------------------------------------------------------- helpers

  /**
   * What a payment of the selection costs. With a card fee policy (ADR-035) the
   * quote carries the fee and its version covers it, so a fee change is a stale
   * quote and an open page with the old fee isn't reused.
   */
  private async quoteFor(
    db: Db,
    account: Account,
    selection: FamilyPaymentSelection,
    cardFee: CardFeePolicyVM | null = null,
  ): Promise<FamilyPaymentQuoteVM> {
    const quote = quoteFamilyPayment(
      await readOpenItems(db, account),
      'payAll' in selection && selection.payAll
        ? { payAll: true }
        : { itemIds: 'itemIds' in selection ? selection.itemIds : [] },
    );
    const fee =
      cardFee && quote.totalMinor > 0 ? cardFeeOn(quote.totalMinor, cardFee) : null;
    return {
      currency: account.currency,
      items: quote.items,
      totalMinor: quote.totalMinor,
      quoteVersion: fee?.chargeMinor
        ? sha256(`${quote.version}${feeVersion(fee.chargeMinor)}`)
        : quote.version,
      ...(cardFee ? { cardFee: fee } : {}),
    };
  }

  private async createItems(
    tx: Tx,
    paymentId: string,
    orgId: string,
    quote: FamilyPaymentQuoteVM,
  ) {
    await tx.familyPaymentItem.createMany({
      data: quote.items.map((item) => ({
        orgId,
        paymentId,
        itemKind: item.kind,
        documentId: item.kind === 'document' ? item.id : null,
        lessonChargeId: item.kind === 'owed_lesson' ? item.id : null,
        quotedMinor: BigInt(item.outstandingMinor),
        position: item.position,
      })),
    });
  }

  /** One credit item: settlement adds it to available credit without paying a bill. */
  private async createCreditItem(
    tx: Tx,
    paymentId: string,
    orgId: string,
    amountMinor: number,
  ) {
    await tx.familyPaymentItem.create({
      data: {
        orgId,
        paymentId,
        itemKind: 'credit',
        quotedMinor: BigInt(amountMinor),
        position: 0,
      },
    });
  }

  private async account(orgId: string, familyId: string, currency: string) {
    const account = await this.prisma.familyBillingAccount.findUnique({
      where: {
        orgId_familyId_currency: { orgId, familyId, currency: currency.toUpperCase() },
      },
    });
    if (!account) throw new NotFoundException('No billing account in this currency');
    return account;
  }

  private async lockAccount(tx: Tx, account: Account) {
    await tx.$queryRaw`
      select id from public.family_billing_accounts
       where org_id = ${account.orgId}::uuid and id = ${account.id}::uuid for update
    `;
  }

  private async savedCustomerId(billingAccountId: string) {
    const method = await this.prisma.familyPaymentMethod.findFirst({
      where: { billingAccountId, status: { in: ['active', 'pending'] } },
      orderBy: { createdAt: 'desc' },
      select: { stripeCustomerId: true },
    });
    return method?.stripeCustomerId ?? null;
  }

  private async summaryOf(
    orgId: string,
    familyId: string,
  ): Promise<FamilyBillingSummaryVM> {
    const accounts = await this.prisma.familyBillingAccount.findMany({
      where: { orgId, familyId },
      orderBy: { createdAt: 'asc' },
    });
    const provider = await this.prisma.orgPaymentProvider.findUnique({
      where: { orgId_provider: { orgId, provider: 'stripe' } },
      select: { status: true, chargesEnabled: true },
    });
    // TASK-022: what each classroom costs: its lesson price, credit set aside
    // for it, and its lines on top-ups and bills still open.
    const classroomRows = await this.prisma.$queryRaw<
      Array<
        Omit<
          FamilyBillingSummaryVM['classrooms'][number],
          'lessonPriceMinor' | 'reservedCreditMinor' | 'openMinor'
        > & { lessonPrice: string | null; reserved: bigint; open: bigint }
      >
    >`
      select enrollment.id as "enrollmentId", enrollment.classroom_id as "classroomId",
             space.title as "classroomTitle", enrollment.billing_currency as currency,
             coalesce(nullif(learner.display_name, ''), learner.first_name) as "learnerName",
             enrollment.learner_profile_id::text as "learnerProfileId",
             enrollment.payment_option as "paymentOption", enrollment.status,
             -- ADR-035: a class moved to another currency shows its re-quoted price.
             case when enrollment.billing_currency = hold.currency
                  then enrollment.quote -> 'lessons' -> -1 ->> 'priceMinor'
                  else (select change.preview -> 'lessons' -> 0 ->> 'newPriceMinor'
                          from public.tutoring_enrollment_changes change
                         where change.org_id = enrollment.org_id
                           and change.enrollment_id = enrollment.id
                           and change.kind = 'billing_currency'
                         order by change.created_at desc limit 1)
             end as "lessonPrice",
             coalesce((
               select sum(line.amount) from public.billing_ledger_postings posting
                 join public.billing_ledger_lines line on line.posting_id = posting.id
                where posting.org_id = enrollment.org_id and posting.enrollment_id = enrollment.id
                  and line.bucket in ('paid_reserved', 'promo_reserved')
             ), 0)::bigint as reserved,
             coalesce((
               select sum(line.amount_minor) from public.billing_document_lines line
                 join public.billing_documents document on document.id = line.document_id
                where line.enrollment_id = enrollment.id and document.status = 'issued'
                  and document.kind <> 'credit_note'
             ), 0)::bigint as open,
             coalesce((
               select array_agg(distinct document.id) from public.billing_document_lines line
                 join public.billing_documents document on document.id = line.document_id
                where line.enrollment_id = enrollment.id and document.status = 'issued'
                  and document.kind <> 'credit_note'
             ), '{}')::text[] as "openDocumentIds",
             coalesce((
               select array_agg(link.channel_id) from public.learning_space_channels link
                where link.org_id = enrollment.org_id
                  and link.learning_space_id = enrollment.classroom_id
             ), '{}')::text[] as "channelIds"
        from public.tutoring_enrollments enrollment
        join public.booking_holds hold on hold.org_id = enrollment.org_id and hold.id = enrollment.hold_id
        left join public.learning_spaces space on space.id = enrollment.classroom_id
        left join public.profiles learner on learner.id = enrollment.learner_profile_id
       where enrollment.org_id = ${orgId}::uuid and enrollment.billing_family_id = ${familyId}::uuid
         and enrollment.status <> 'withdrawn'
       order by learner.display_name nulls last, space.title nulls last
    `;
    const classrooms = classroomRows.map(({ lessonPrice, reserved, open, ...row }) => ({
      ...row,
      lessonPriceMinor: lessonPrice === null ? null : Number(lessonPrice),
      reservedCreditMinor: Math.max(Number(reserved), 0),
      openMinor: Number(open),
    }));
    const offers = await this.familyOffers(orgId, classrooms, accounts);
    const cardFees = await this.cardFeesFor(orgId, accounts);
    return {
      familyId,
      classrooms,
      ...(offers ? { offers } : {}),
      ...(cardFees ? { cardFees } : {}),
      onlinePayments:
        Boolean(this.stripe.gateway) &&
        provider?.status === 'active' &&
        Boolean(provider.chargesEnabled),
      accounts: await Promise.all(accounts.map((account) => this.accountVM(account))),
    };
  }

  /** ADR-035: the card fee in force per account currency; null when none applies. */
  private async cardFeesFor(
    orgId: string,
    accounts: Account[],
  ): Promise<FamilyBillingSummaryVM['cardFees'] | null> {
    const policies: NonNullable<FamilyBillingSummaryVM['cardFees']> = {};
    for (const currency of new Set(accounts.map((account) => account.currency))) {
      const policy = await readCardFeePolicy(this.prisma, orgId, currency);
      if (policy) policies[policy.currency] = policy;
    }
    return Object.keys(policies).length ? policies : null;
  }

  /** ADR-024: monthly progress per child and the top-up bonus, when they are on. */
  private async familyOffers(
    orgId: string,
    classrooms: FamilyBillingSummaryVM['classrooms'],
    accounts: Account[],
  ): Promise<FamilyBillingSummaryVM['offers'] | null> {
    const now = new Date();
    const settings = await this.prisma.orgBillingSetting.findFirst({
      where: { orgId, effectiveFrom: { lte: now } },
      orderBy: { effectiveFrom: 'desc' },
      select: { billingTimezone: true },
    });
    const today =
      getLocalDate(now.toISOString(), settings?.billingTimezone ?? 'UTC') ??
      now.toISOString().slice(0, 10);
    const learners = new Map(
      classrooms.flatMap((row) =>
        row.learnerProfileId ? [[row.learnerProfileId, row.learnerName] as const] : [],
      ),
    );
    const progress = await readMonthlyProgress(this.prisma, {
      orgId,
      learnerProfileIds: [...learners.keys()],
      today,
      now,
    });
    const { rows } = await readOfferRules(this.prisma, orgId, now);
    const bonus = topUpBonusRuleOn(rows, today);
    const usedThisMonth = bonus
      ? (await this.prisma.tutoringTopupBonus.count({
          where: {
            orgId,
            billingAccountId: { in: accounts.map((account) => account.id) },
            month: new Date(`${today.slice(0, 7)}-01T00:00:00.000Z`),
          },
        })) > 0
      : false;
    if (!progress.size && !bonus) return null;
    return {
      monthly: [...progress].map(([learnerProfileId, row]) => ({
        learnerProfileId,
        learnerName: learners.get(learnerProfileId) ?? null,
        label: row.label,
        basisPoints: row.basisPoints,
        minCount: row.minCount,
        expected: row.expected,
        month: row.month,
      })),
      ...(bonus
        ? {
            topUpBonus: {
              label: bonus.label,
              basisPoints: bonus.basisPoints,
              minAmountMinor: bonus.minAmountMinor!,
              usedThisMonth,
            },
          }
        : {}),
    };
  }

  private async accountVM(account: Account): Promise<FamilyBillingAccountVM> {
    const [balances, openItems, documents, payments, method] = await Promise.all([
      readBalances(this.prisma, account.id),
      readOpenItems(this.prisma, account),
      this.prisma.$queryRaw<
        Array<{
          id: string;
          kind: BillingDocumentVM['kind'];
          status: BillingDocumentVM['status'];
          number: bigint | null;
          periodMonth: Date;
          dueDate: Date | null;
          subtotalMinor: bigint;
          creditAppliedMinor: bigint;
          totalDueMinor: bigint;
          paidMinor: bigint;
          issuedAt: Date | null;
        }>
      >`
        select document.id, document.kind, document.status, document.number,
               document.period_month as "periodMonth", document.due_date as "dueDate",
               document.subtotal_minor as "subtotalMinor",
               document.credit_applied_minor as "creditAppliedMinor",
               document.total_due_minor as "totalDueMinor",
               coalesce((select sum(item.applied_minor) from public.family_payment_items item
                          where item.document_id = document.id), 0)::bigint as "paidMinor",
               document.issued_at as "issuedAt"
          from public.billing_documents document
         where document.org_id = ${account.orgId}::uuid
           and document.billing_account_id = ${account.id}::uuid
           and document.status <> 'draft'
         order by document.issued_at desc nulls last
         limit 24
      `,
      this.prisma.familyPayment.findMany({
        where: { billingAccountId: account.id },
        orderBy: { createdAt: 'desc' },
        take: 24,
      }),
      this.prisma.familyPaymentMethod.findFirst({
        where: { billingAccountId: account.id, status: 'active' },
      }),
    ]);
    let savedCard: SavedCardVM | null = null;
    if (method)
      savedCard = {
        id: method.id,
        brand: method.cardBrand,
        last4: method.cardLast4,
        expMonth: method.cardExpMonth,
        expYear: method.cardExpYear,
        autopay: Boolean(method.autopayConsentedAt),
        autopayPaused: method.autopayConsentedAt
          ? await this.autopayPaused(account.id, method.autopayConsentedAt)
          : false,
      };
    const items: FamilyOpenItemVM[] = [...openItems].sort((a, b) =>
      a.dueDate.localeCompare(b.dueDate),
    );
    const credit = await readCreditVM(
      this.prisma,
      account,
      balances.paid_available + balances.promo_available,
    );
    return {
      ...credit,
      currency: account.currency,
      availableCreditMinor: balances.paid_available,
      promoCreditMinor: balances.promo_available,
      reservedCreditMinor: balances.paid_reserved + balances.promo_reserved,
      totalDueMinor: items.reduce((total, item) => total + item.outstandingMinor, 0),
      openItems: items,
      documents: documents.map((row) => ({
        id: row.id,
        kind: row.kind,
        status: row.status,
        number: row.number === null ? null : Number(row.number),
        currency: account.currency,
        familyId: account.familyId,
        familyName: null,
        periodMonth: row.periodMonth.toISOString().slice(0, 7),
        dueDate: row.dueDate?.toISOString().slice(0, 10) ?? null,
        subtotalMinor: Number(row.subtotalMinor),
        creditAppliedMinor: Number(row.creditAppliedMinor),
        totalDueMinor: Number(row.totalDueMinor),
        outstandingMinor:
          row.status === 'issued'
            ? Math.max(Number(row.totalDueMinor) - Number(row.paidMinor), 0)
            : 0,
        issuedAt: row.issuedAt?.toISOString() ?? null,
      })),
      payments: payments.map(
        (row): FamilyPaymentVM => ({
          id: row.id,
          origin: row.origin as FamilyPaymentVM['origin'],
          status: row.status as FamilyPaymentVM['status'],
          currency: row.currency,
          amountMinor: Number(row.amountMinor),
          cardFeeMinor: Number(row.cardFeeMinor),
          cardFeeTaxMinor: Number(row.cardFeeTaxMinor),
          unappliedMinor: Number(row.unappliedMinor),
          failureReason: row.failureReason,
          createdAt: row.createdAt.toISOString(),
          paidAt: row.paidAt?.toISOString() ?? null,
        }),
      ),
      savedCard,
    };
  }
}

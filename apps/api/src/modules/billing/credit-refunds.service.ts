import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  StaffRefundPortionVM,
  StaffRefundRequestsVM,
  StaffRefundRequestVM,
} from '@iconicedu/shared-types';
import { RefundUpdateObservers } from '@iconicedu/api/modules/payments/paid-checkout-observers';
import type { ProviderRefundUpdate } from '@iconicedu/api/modules/payments/stripe/stripe-connect.gateway';
import { StripePaymentProvider } from '@iconicedu/api/modules/payments/stripe/stripe-payment-provider';
import { requireGuardianForFamily } from '@iconicedu/api/modules/booking/booking-access';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { enqueueBillingNotice } from './billing-notice-event';
import {
  ensureBillingAccount,
  postLedgerOperation,
  readAllocationSources,
  readBalances,
  type LedgerActor,
} from './credit-ledger.repository';
import {
  addBusinessDays,
  planRefundPortions,
  portionStatusFor,
  refundComplete,
  REFUND_SEND_BUSINESS_DAYS,
  UNPLACED_CREDIT_REFUND_DAYS,
  UNPLACED_CREDIT_WARNING_DAYS,
} from './credit-refund-plan';
import { billingScope, requireBillingStaff } from './require-billing-staff';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Tx = Prisma.TransactionClient;
type Decider = { kind: 'staff'; accountId: string } | { kind: 'system' };

const SWEEP_LIMIT = 25;
const POLL_AFTER_MS = 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

/** The organization's refund target (REQ-013), defaulting to 5 business days. */
async function refundTargetDays(tx: Tx, orgId: string, now: Date) {
  const setting = await tx.orgBillingSetting.findFirst({
    where: { orgId, effectiveFrom: { lte: now } },
    orderBy: { effectiveFrom: 'desc' },
    select: { refundTargetBusinessDays: true },
  });
  return setting?.refundTargetBusinessDays ?? REFUND_SEND_BUSINESS_DAYS;
}

/**
 * The online payment that bought a credit purchase posting: a booking checkout,
 * or a family payment (Add credit, auto-reload, autopay). Null when neither
 * paid it through Stripe, so the refund is paid out manually.
 */
async function findCreditPayment(
  tx: Tx,
  orgId: string,
  purchasePostingId: string,
): Promise<CreditPayment | null> {
  const select = {
    stripeAccountId: true,
    stripePaymentIntentId: true,
    amountMinor: true,
    cardFeeMinor: true,
    cardFeeTaxMinor: true,
  } as const;
  const attempt = await tx.bookingCheckoutAttempt.findFirst({
    where: { orgId, purchasePostingId },
    select,
  });
  if (attempt?.stripePaymentIntentId) return creditPaymentOf(attempt);
  const family = await tx.familyPayment.findFirst({
    where: {
      orgId,
      purchasePostingId,
      provider: 'stripe',
      stripeAccountId: { not: null },
      stripePaymentIntentId: { not: null },
    },
    select,
  });
  if (family?.stripeAccountId && family.stripePaymentIntentId)
    return creditPaymentOf({ ...family, stripeAccountId: family.stripeAccountId });
  return attempt ? creditPaymentOf(attempt) : null;
}

type CreditPayment = {
  stripeAccountId: string;
  stripePaymentIntentId: string | null;
  /** What the payment bought, without its card fee. */
  amountMinor: number;
  /** ADR-035: the card fee and its tax the payment was charged. */
  cardFeeChargedMinor: number;
};

function creditPaymentOf(row: {
  stripeAccountId: string;
  stripePaymentIntentId: string | null;
  amountMinor: bigint;
  cardFeeMinor: bigint;
  cardFeeTaxMinor: bigint;
}): CreditPayment {
  return {
    stripeAccountId: row.stripeAccountId,
    stripePaymentIntentId: row.stripePaymentIntentId,
    amountMinor: Number(row.amountMinor),
    cardFeeChargedMinor: Number(row.cardFeeMinor) + Number(row.cardFeeTaxMinor),
  };
}

/**
 * ADR-035 phase 2b: the refund portion that brings a card payment's refunded
 * amount up to everything it bought returns its card fee and tax too, unless
 * staff chose to keep it. Earlier, smaller portions keep the fee, and a fee is
 * returned at most once: what earlier portions returned is subtracted.
 */
export function cardFeeRefundFor(
  payment: Pick<CreditPayment, 'amountMinor' | 'cardFeeChargedMinor'> | null,
  portionMinor: number,
  includeCardFee: boolean,
  earlier: { refundedMinor: number; cardFeeRefundedMinor: number } = {
    refundedMinor: 0,
    cardFeeRefundedMinor: 0,
  },
) {
  if (!payment || !includeCardFee || payment.cardFeeChargedMinor <= 0) return 0;
  if (earlier.refundedMinor + portionMinor < payment.amountMinor) return 0;
  return Math.max(0, payment.cardFeeChargedMinor - earlier.cardFeeRefundedMinor);
}

/** What earlier refund portions already returned from one purchase posting. */
async function refundedFrom(tx: Tx, orgId: string, sourcePostingId: string) {
  const earlier = await tx.creditRefundPortion.aggregate({
    where: { orgId, sourcePostingId },
    _sum: { amountMinor: true, cardFeeRefundMinor: true },
  });
  return {
    refundedMinor: Number(earlier._sum.amountMinor ?? 0),
    cardFeeRefundedMinor: Number(earlier._sum.cardFeeRefundMinor ?? 0),
  };
}

function errorMessage(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).slice(0, 500);
}

/** Stripe rejects a refund it can never make (already refunded, disputed, too old). */
function isPermanentRefundError(error: unknown) {
  const type = (error as { type?: string })?.type;
  return type === 'StripeInvalidRequestError' || type === 'StripePermissionError';
}

/**
 * TASK-012: refunds of unused credit. Guardians with billing permission ask,
 * billing staff approve, and approval posts the ledger refund at once so the
 * credit cannot be spent twice. Each original credit purchase drawn on gets a
 * Stripe refund against its payment, or a manual payout when Stripe can't
 * refund it. Provider status follows the webhook and a polling sweep.
 */
@Injectable()
export class CreditRefundsService implements OnModuleInit {
  private readonly logger = new Logger(CreditRefundsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stripe: StripePaymentProvider,
    private readonly refundUpdates: RefundUpdateObservers,
  ) {}

  onModuleInit() {
    this.refundUpdates.register({
      onRefundUpdate: (update) => this.applyProviderUpdate(update),
    });
  }

  /** A guardian asks for unused credit back (REQ-010). */
  async requestByGuardian(
    authUserId: string,
    orgId: string,
    familyId: string,
    input: { currency: string; amountMinor: number; reason?: string },
  ) {
    const guardianId = await requireGuardianForFamily(this.prisma, {
      authUserId,
      orgId,
      familyId,
    });
    const request = await this.createRequest(orgId, familyId, input, {
      origin: 'family',
      requestedByKind: 'guardian',
      requestedByAccountId: guardianId,
    });
    return this.toVM(request.id, orgId, true);
  }

  /** Staff refund credit for a family directly, for example on withdrawal. */
  async refundByStaff(
    authUserId: string,
    orgId: string,
    input: {
      familyId: string;
      currency: string;
      amountMinor: number;
      reason: string;
      /** ADR-035: return the card fee with a whole payment's refund (default true). */
      includeCardFee?: boolean;
    },
  ) {
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.refund', {
      familyId: input.familyId,
    });
    const request = await this.createRequest(orgId, input.familyId, input, {
      origin: 'staff',
      requestedByKind: 'staff',
      requestedByAccountId: staffId,
    });
    await this.approveRequest(
      orgId,
      request.id,
      { kind: 'staff', accountId: staffId },
      input.reason,
    );
    return this.toVM(request.id, orgId);
  }

  async cancelByGuardian(
    authUserId: string,
    orgId: string,
    familyId: string,
    requestId: string,
  ) {
    const guardianId = await requireGuardianForFamily(this.prisma, {
      authUserId,
      orgId,
      familyId,
    });
    const updated = await this.prisma.$executeRaw`
      update public.credit_refund_requests request
         set status = 'cancelled'
        from public.family_billing_accounts account
       where request.org_id = ${orgId}::uuid and request.id = ${requestId}::uuid
         and request.status = 'requested'
         and account.org_id = request.org_id and account.id = request.billing_account_id
         and account.family_id = ${familyId}::uuid
    `;
    if (!updated)
      throw new ConflictException('This refund request can no longer be cancelled.');
    await recordBillingAudit(this.prisma, {
      orgId,
      actorKind: 'guardian',
      actorId: guardianId,
      action: 'credit_refund_cancelled',
      targetId: requestId,
      reason: 'Family cancelled the refund request',
      requestSource: 'billing-api',
      beforeValues: { status: 'requested' },
      afterValues: { status: 'cancelled' },
    });
    return this.toVM(requestId, orgId, true);
  }

  async approve(authUserId: string, orgId: string, requestId: string, reason?: string) {
    const staffId = await requireBillingStaff(
      authUserId,
      orgId,
      'billing.refund',
      await this.requestFamily(orgId, { requestId }),
    );
    await this.approveRequest(
      orgId,
      requestId,
      { kind: 'staff', accountId: staffId },
      reason,
    );
    return this.toVM(requestId, orgId);
  }

  async reject(authUserId: string, orgId: string, requestId: string, reason: string) {
    const staffId = await requireBillingStaff(
      authUserId,
      orgId,
      'billing.refund',
      await this.requestFamily(orgId, { requestId }),
    );
    await this.prisma.$transaction(async (tx) => {
      const request = await this.lockRequest(tx, orgId, requestId);
      if (request.status !== 'requested')
        throw new ConflictException('Only a requested refund can be rejected.');
      await tx.creditRefundRequest.update({
        where: { id: requestId },
        data: {
          status: 'rejected',
          decidedByKind: 'staff',
          decidedByAccountId: staffId,
          decidedAt: new Date(),
          decisionReason: reason.trim(),
        },
      });
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'staff',
        actorId: staffId,
        action: 'credit_refund_rejected',
        targetId: requestId,
        reason: reason.trim(),
        requestSource: 'billing-api',
        beforeValues: { status: 'requested' },
        afterValues: { status: 'rejected' },
      });
    });
    return this.toVM(requestId, orgId);
  }

  /** Staff record a payout Stripe could not make, with its reference. */
  async recordManualPayout(
    authUserId: string,
    orgId: string,
    portionId: string,
    reference: string,
  ) {
    const staffId = await requireBillingStaff(
      authUserId,
      orgId,
      'billing.refund',
      await this.requestFamily(orgId, { portionId }),
    );
    const requestId = await this.prisma.$transaction(async (tx) => {
      const [portion] = await tx.$queryRaw<Array<{ requestId: string; status: string }>>`
        select request_id as "requestId", status from public.credit_refund_portions
         where org_id = ${orgId}::uuid and id = ${portionId}::uuid for update
      `;
      if (!portion) throw new NotFoundException('Refund not found');
      if (portion.status !== 'manual_payout_required')
        throw new ConflictException('This refund does not need a manual payout.');
      await tx.creditRefundPortion.update({
        where: { id: portionId },
        data: {
          status: 'paid_out',
          manualReference: reference.trim(),
          paidOutByAccountId: staffId,
          paidOutAt: new Date(),
        },
      });
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'staff',
        actorId: staffId,
        action: 'credit_refund_paid_out',
        targetId: portionId,
        reason: `Manual payout ${reference.trim()}`,
        requestSource: 'billing-api',
        beforeValues: { status: 'manual_payout_required' },
        afterValues: { status: 'paid_out', reference: reference.trim() },
      });
      return portion.requestId;
    });
    await this.completeIfDone(orgId, requestId);
    return this.toVM(requestId, orgId);
  }

  /** Staff list: requests awaiting a decision, open refunds and their portions. */
  async list(
    authUserId: string,
    orgId: string,
    status?: string,
  ): Promise<StaffRefundRequestsVM> {
    // Everyone's from the role, or those of the families a team gives refunds on (ADR-037).
    const families = await billingScope(authUserId, orgId, 'family', 'billing.refund');
    const accounts = families
      ? (
          await this.prisma.familyBillingAccount.findMany({
            where: { orgId, familyId: { in: families } },
            select: { id: true },
          })
        ).map((account) => account.id)
      : null;
    const requests = await this.prisma.creditRefundRequest.findMany({
      where: {
        orgId,
        ...(status ? { status } : {}),
        ...(accounts ? { billingAccountId: { in: accounts } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const portions = await this.prisma.creditRefundPortion.findMany({
      where: { orgId, requestId: { in: requests.map((request) => request.id) } },
      orderBy: { createdAt: 'asc' },
    });
    const now = Date.now();
    return {
      // The staff view always carries each portion's id and provider details.
      refunds: requests.map(
        (request) =>
          this.requestVM(
            request,
            portions.filter((portion) => portion.requestId === request.id),
            now,
          ) as StaffRefundRequestVM,
      ),
    };
  }

  /** Requests a family made, for the family Billing screen. */
  async listForFamily(authUserId: string, orgId: string, familyId: string) {
    await requireGuardianForFamily(this.prisma, { authUserId, orgId, familyId });
    const requests = await this.prisma.$queryRaw<Array<{ id: string }>>`
      select request.id from public.credit_refund_requests request
        join public.family_billing_accounts account
          on account.org_id = request.org_id and account.id = request.billing_account_id
       where request.org_id = ${orgId}::uuid and account.family_id = ${familyId}::uuid
       order by request.created_at desc limit 100
    `;
    return {
      refunds: await Promise.all(requests.map((row) => this.toVM(row.id, orgId, true))),
    };
  }

  /** Webhook: a Stripe refund changed status. */
  async applyProviderUpdate(update: ProviderRefundUpdate) {
    const portion = await this.prisma.creditRefundPortion.findUnique({
      where: { providerRefundId: update.refundId },
    });
    if (!portion || portion.status === 'paid_out') return;
    const status = portionStatusFor(update.status);
    if (status !== portion.status)
      await this.prisma.creditRefundPortion.update({
        where: { id: portion.id },
        data: { status, failureReason: update.failureReason ?? portion.failureReason },
      });
    await this.completeIfDone(portion.orgId, portion.requestId);
  }

  /**
   * Runs from the dispatch worker: refunds payments kept as credit for 7 days
   * (DEP-003), submits Stripe refunds whose first call failed, and polls
   * refunds Stripe has not reported back on.
   */
  async sweep(now = new Date()) {
    await this.warnUnplacedCredit(now);
    const automatic = await this.refundUnplacedCredit(now);
    const pending = await this.prisma.creditRefundPortion.findMany({
      where: {
        method: 'stripe',
        status: 'pending',
        OR: [
          { providerRefundId: null },
          { updatedAt: { lte: new Date(now.getTime() - POLL_AFTER_MS) } },
        ],
      },
      orderBy: { updatedAt: 'asc' },
      take: SWEEP_LIMIT,
      select: {
        id: true,
        providerRefundId: true,
        stripeAccountId: true,
        orgId: true,
        requestId: true,
      },
    });
    let submitted = 0;
    for (const portion of pending) {
      if (!portion.providerRefundId) {
        await this.submitPortion(portion.id);
        submitted += 1;
        continue;
      }
      const gateway = this.stripe.gateway;
      if (!gateway) break;
      try {
        const refund = await gateway.retrieveRefund({
          accountId: portion.stripeAccountId!,
          refundId: portion.providerRefundId,
        });
        await this.applyProviderUpdate({
          refundId: refund.id,
          status: refund.status,
          failureReason: refund.failureReason,
        });
        // Touch the row so a still-pending refund is polled again an hour later.
        await this.prisma.creditRefundPortion.updateMany({
          where: { id: portion.id, status: 'pending' },
          data: { attempts: { increment: 1 } },
        });
      } catch (error) {
        this.logger.warn(
          `Refund ${portion.providerRefundId} poll failed: ${errorMessage(error)}`,
        );
      }
    }
    return { automatic, submitted, polled: pending.length - submitted };
  }

  /**
   * TASK-025: two days before unplaced credit is refunded automatically, tell
   * the family, so they can still book with it instead.
   */
  private async warnUnplacedCredit(now: Date) {
    const due = await this.unplacedCredit(
      new Date(now.getTime() - UNPLACED_CREDIT_REFUND_DAYS * DAY_MS),
      new Date(
        now.getTime() -
          (UNPLACED_CREDIT_REFUND_DAYS - UNPLACED_CREDIT_WARNING_DAYS) * DAY_MS,
      ),
    );
    for (const row of due)
      await this.prisma.$transaction((tx) =>
        enqueueBillingNotice(tx, {
          orgId: row.orgId,
          familyId: row.familyId,
          verb: 'billing.refund.upcoming',
          dedupeKey: `billing_notice:checkout:${row.attemptId}:refund_upcoming`,
          amountMinor: Number(row.remaining),
          currency: row.currency,
        }),
      );
  }

  /** Payments kept as credit (credit_only) settled in the window, with credit still unused. */
  private unplacedCredit(settledAfter: Date | null, settledBy: Date) {
    return this.prisma.$queryRaw<
      Array<{
        attemptId: string;
        orgId: string;
        familyId: string;
        currency: string;
        remaining: bigint;
      }>
    >`
      select attempt.id as "attemptId", attempt.org_id as "orgId",
             hold.billing_family_id as "familyId", attempt.currency,
             (funded.amount - coalesce(allocated.total, 0))::bigint as remaining
        from public.booking_checkout_attempts attempt
        join public.booking_holds hold on hold.org_id = attempt.org_id and hold.id = attempt.hold_id
        join lateral (
          select sum(amount) as amount from public.billing_ledger_lines
           where posting_id = attempt.purchase_posting_id and bucket = 'paid_available' and amount > 0
        ) funded on true
        left join lateral (
          select sum(amount) as total from public.billing_credit_allocations
           where source_posting_id = attempt.purchase_posting_id
        ) allocated on true
       where attempt.settlement_outcome = 'credit_only'
         and attempt.settled_at <= ${settledBy}::timestamptz
         and (${settledAfter}::timestamptz is null or attempt.settled_at > ${settledAfter}::timestamptz)
         and not exists (
           select 1 from public.credit_refund_requests request
            where request.booking_checkout_attempt_id = attempt.id
         )
         and funded.amount - coalesce(allocated.total, 0) > 0
       order by attempt.settled_at
       limit ${SWEEP_LIMIT}
    `;
  }

  private async refundUnplacedCredit(now: Date) {
    const due = await this.unplacedCredit(
      null,
      new Date(now.getTime() - UNPLACED_CREDIT_REFUND_DAYS * DAY_MS),
    );
    let refunded = 0;
    for (const row of due) {
      try {
        const balances = await this.prisma.$transaction(async (tx) => {
          const account = await ensureBillingAccount(tx, {
            orgId: row.orgId,
            familyId: row.familyId,
            currency: row.currency,
          });
          return readBalances(tx, account.id);
        });
        // Credit the family has since used for another booking is not refunded.
        const amountMinor = Math.min(Number(row.remaining), balances.paid_available);
        if (amountMinor <= 0) continue;
        const request = await this.createRequest(
          row.orgId,
          row.familyId,
          {
            currency: row.currency,
            amountMinor,
            reason:
              'Payment kept as credit after the booking lapsed; not used within 7 days',
          },
          {
            origin: 'unplaced_checkout',
            requestedByKind: 'system',
            requestedByAccountId: null,
            bookingCheckoutAttemptId: row.attemptId,
          },
        );
        await this.approveRequest(
          row.orgId,
          request.id,
          { kind: 'system' },
          'Automatic refund of unused credit (DEP-003)',
        );
        refunded += 1;
      } catch (error) {
        this.logger.error(
          `Automatic refund for checkout ${row.attemptId} failed: ${errorMessage(error)}`,
        );
      }
    }
    return refunded;
  }

  private async createRequest(
    orgId: string,
    familyId: string,
    input: {
      currency: string;
      amountMinor: number;
      reason?: string;
      includeCardFee?: boolean;
    },
    by: {
      origin: 'family' | 'staff' | 'unplaced_checkout';
      requestedByKind: 'guardian' | 'staff' | 'system';
      requestedByAccountId: string | null;
      bookingCheckoutAttemptId?: string;
    },
  ) {
    const currency = input.currency.toUpperCase();
    return this.prisma.$transaction(async (tx) => {
      const account = await ensureBillingAccount(tx, { orgId, familyId, currency });
      await tx.$queryRaw`
        select id from public.family_billing_accounts where id = ${account.id}::uuid for update
      `;
      const balances = await readBalances(tx, account.id);
      const open = await tx.creditRefundRequest.aggregate({
        where: { orgId, billingAccountId: account.id, status: 'requested' },
        _sum: { amountMinor: true },
      });
      const requestable = balances.paid_available - Number(open._sum.amountMinor ?? 0n);
      if (input.amountMinor > requestable)
        throw new ConflictException({
          code: 'not_enough_credit',
          message: 'The refund is more than the unused credit.',
          availableMinor: Math.max(requestable, 0),
        });
      const request = await tx.creditRefundRequest.create({
        data: {
          orgId,
          billingAccountId: account.id,
          currency,
          amountMinor: BigInt(input.amountMinor),
          origin: by.origin,
          requestedByKind: by.requestedByKind,
          requestedByAccountId: by.requestedByAccountId,
          requestReason: input.reason?.trim() || null,
          includeCardFee: input.includeCardFee ?? true,
          bookingCheckoutAttemptId: by.bookingCheckoutAttemptId ?? null,
        },
      });
      await recordBillingAudit(tx, {
        orgId,
        actorKind: by.requestedByKind,
        actorId: by.requestedByAccountId,
        action: 'credit_refund_requested',
        targetId: request.id,
        reason: input.reason?.trim() || 'Refund of unused credit requested',
        requestSource: 'billing-api',
        beforeValues: { paidAvailableMinor: balances.paid_available },
        afterValues: { amountMinor: input.amountMinor, currency, origin: by.origin },
      });
      return request;
    });
  }

  /**
   * The family a refund request (or one of its portions) is for, for a team's check
   * (ADR-037). Unknown requests check the role alone, and are then not found.
   */
  private async requestFamily(
    orgId: string,
    of: { requestId: string } | { portionId: string },
  ) {
    const id = 'requestId' in of ? of.requestId : of.portionId;
    if (!UUID.test(id)) return undefined;
    const [row] =
      'requestId' in of
        ? await this.prisma.$queryRaw<Array<{ familyId: string }>>`
            select account.family_id as "familyId"
              from public.credit_refund_requests request
              join public.family_billing_accounts account on account.id = request.billing_account_id
             where request.org_id = ${orgId}::uuid and request.id = ${id}::uuid`
        : await this.prisma.$queryRaw<Array<{ familyId: string }>>`
            select account.family_id as "familyId"
              from public.credit_refund_portions portion
              join public.credit_refund_requests request on request.id = portion.request_id
              join public.family_billing_accounts account on account.id = request.billing_account_id
             where portion.org_id = ${orgId}::uuid and portion.id = ${id}::uuid`;
    return row ? { familyId: row.familyId } : undefined;
  }

  private async lockRequest(tx: Tx, orgId: string, requestId: string) {
    const [request] = await tx.$queryRaw<
      Array<{
        id: string;
        status: string;
        billingAccountId: string;
        amountMinor: bigint;
        includeCardFee: boolean;
        bookingCheckoutAttemptId: string | null;
      }>
    >`
      select id, status, billing_account_id as "billingAccountId", amount_minor as "amountMinor",
             include_card_fee as "includeCardFee",
             booking_checkout_attempt_id as "bookingCheckoutAttemptId"
        from public.credit_refund_requests
       where org_id = ${orgId}::uuid and id = ${requestId}::uuid
       for update
    `;
    if (!request) throw new NotFoundException('Refund not found');
    return request;
  }

  /**
   * Approval posts one ledger refund per credit purchase drawn on and records
   * how each goes back, in one transaction; the Stripe calls follow it.
   */
  private async approveRequest(
    orgId: string,
    requestId: string,
    by: Decider,
    reason?: string,
  ) {
    const now = new Date();
    const actor: LedgerActor =
      by.kind === 'staff'
        ? { kind: 'staff', id: by.accountId }
        : { kind: 'system', id: null };
    const decisionReason = reason?.trim() || 'Refund of unused credit approved';
    await this.prisma.$transaction(
      async (tx) => {
        const request = await this.lockRequest(tx, orgId, requestId);
        if (request.status !== 'requested')
          throw new ConflictException('Only a requested refund can be approved.');
        await tx.$queryRaw`
          select id from public.family_billing_accounts
           where org_id = ${orgId}::uuid and id = ${request.billingAccountId}::uuid for update
        `;
        const balances = await readBalances(tx, request.billingAccountId);
        const amountMinor = Number(request.amountMinor);
        if (amountMinor > balances.paid_available)
          throw new ConflictException({
            code: 'not_enough_credit',
            message: 'The family no longer has this much unused credit.',
            availableMinor: balances.paid_available,
          });
        const onlyFrom = request.bookingCheckoutAttemptId
          ? ((
              await tx.bookingCheckoutAttempt.findUniqueOrThrow({
                where: { id: request.bookingCheckoutAttemptId },
                select: { purchasePostingId: true },
              })
            ).purchasePostingId ?? undefined)
          : undefined;
        const portions = planRefundPortions(
          await readAllocationSources(tx, request.billingAccountId),
          amountMinor,
          onlyFrom,
        );
        for (const portion of portions) {
          const payment = await findCreditPayment(tx, orgId, portion.sourcePostingId);
          const posted = await postLedgerOperation(tx, {
            orgId,
            billingAccountId: request.billingAccountId,
            operationKey: `credit-refund:${requestId}:${portion.sourcePostingId}`,
            operation: { type: 'refund', amountMinor: portion.amount },
            allocateFrom: portion.sourcePostingId,
            actor,
            reason: decisionReason,
            externalReference: payment?.stripePaymentIntentId ?? undefined,
            requestSource: 'billing-api',
          });
          const online = Boolean(payment?.stripePaymentIntentId);
          const cardFeeRefundMinor = online
            ? cardFeeRefundFor(
                payment,
                portion.amount,
                request.includeCardFee,
                await refundedFrom(tx, orgId, portion.sourcePostingId),
              )
            : 0;
          await tx.creditRefundPortion.create({
            data: {
              orgId,
              requestId,
              billingAccountId: request.billingAccountId,
              sourcePostingId: portion.sourcePostingId,
              ledgerPostingId: posted.postingId,
              amountMinor: BigInt(portion.amount),
              cardFeeRefundMinor: BigInt(cardFeeRefundMinor),
              method: online ? 'stripe' : 'manual',
              stripeAccountId: online ? payment!.stripeAccountId : null,
              paymentIntentId: online ? payment!.stripePaymentIntentId : null,
              status: online ? 'pending' : 'manual_payout_required',
              failureReason: online
                ? null
                : 'This credit was not paid online; pay it out manually.',
            },
          });
        }
        await tx.creditRefundRequest.update({
          where: { id: requestId },
          data: {
            status: 'approved',
            decidedByKind: by.kind,
            decidedByAccountId: by.kind === 'staff' ? by.accountId : null,
            decidedAt: now,
            decisionReason,
            sendBy: addBusinessDays(now, await refundTargetDays(tx, orgId, now)),
          },
        });
        await recordBillingAudit(tx, {
          orgId,
          actorKind: by.kind,
          actorId: by.kind === 'staff' ? by.accountId : null,
          action: 'credit_refund_approved',
          targetId: requestId,
          reason: decisionReason,
          requestSource: by.kind === 'system' ? 'refund-sweep' : 'billing-api',
          beforeValues: {
            status: 'requested',
            paidAvailableMinor: balances.paid_available,
          },
          afterValues: {
            status: 'approved',
            amountMinor,
            portions: portions.map((portion) => ({
              sourcePostingId: portion.sourcePostingId,
              amountMinor: portion.amount,
            })),
            includeCardFee: request.includeCardFee,
          },
        });
      },
      { timeout: 20_000, maxWait: 5_000 },
    );
    const stripePortions = await this.prisma.creditRefundPortion.findMany({
      where: { orgId, requestId, method: 'stripe', providerRefundId: null },
      select: { id: true },
    });
    for (const portion of stripePortions) await this.submitPortion(portion.id);
    await this.completeIfDone(orgId, requestId);
  }

  /** One Stripe refund per portion; the idempotency key makes a retry return the same refund. */
  private async submitPortion(portionId: string) {
    const portion = await this.prisma.creditRefundPortion.findUniqueOrThrow({
      where: { id: portionId },
    });
    if (
      portion.method !== 'stripe' ||
      portion.providerRefundId ||
      portion.status !== 'pending'
    )
      return;
    const gateway = this.stripe.gateway;
    if (!gateway) return;
    try {
      const refund = await gateway.createRefund({
        accountId: portion.stripeAccountId!,
        paymentIntentId: portion.paymentIntentId!,
        // ADR-035: the card fee and tax go back with a whole payment's refund.
        amountMinor: Number(portion.amountMinor) + Number(portion.cardFeeRefundMinor),
        idempotencyKey: `credit-refund-portion:${portion.id}`,
        metadata: { org_id: portion.orgId, credit_refund_portion_id: portion.id },
      });
      await this.prisma.creditRefundPortion.update({
        where: { id: portion.id },
        data: {
          providerRefundId: refund.id,
          status: portionStatusFor(refund.status),
          failureReason: refund.failureReason,
          attempts: { increment: 1 },
        },
      });
    } catch (error) {
      const permanent = isPermanentRefundError(error);
      this.logger.warn(`Refund portion ${portion.id} not sent: ${errorMessage(error)}`);
      await this.prisma.creditRefundPortion.update({
        where: { id: portion.id },
        data: {
          // Stripe will never make this refund: staff pay it out instead (RISK-005).
          status: permanent ? 'manual_payout_required' : 'pending',
          failureReason: errorMessage(error),
          attempts: { increment: 1 },
        },
      });
    }
    await this.completeIfDone(portion.orgId, portion.requestId);
  }

  private async completeIfDone(orgId: string, requestId: string) {
    await this.prisma.$transaction(async (tx) => {
      const request = await this.lockRequest(tx, orgId, requestId);
      if (request.status !== 'approved') return;
      const portions = await tx.creditRefundPortion.findMany({
        where: { orgId, requestId },
        select: { status: true, cardFeeRefundMinor: true },
      });
      if (!refundComplete(portions)) return;
      await tx.creditRefundRequest.update({
        where: { id: requestId },
        data: { status: 'completed', completedAt: new Date() },
      });
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'system',
        actorId: null,
        action: 'credit_refund_completed',
        targetId: requestId,
        reason: 'Every part of the refund was sent',
        requestSource: 'refund-sweep',
        beforeValues: { status: 'approved' },
        afterValues: { status: 'completed' },
      });
      // TASK-025: a mandatory notice once every part of the refund has gone out.
      const [account] = await tx.$queryRaw<Array<{ familyId: string; currency: string }>>`
        select family_id as "familyId", currency from public.family_billing_accounts
         where id = ${request.billingAccountId}::uuid
      `;
      if (account)
        await enqueueBillingNotice(tx, {
          orgId,
          familyId: account.familyId,
          verb: 'billing.refund.sent',
          dedupeKey: `billing_notice:refund:${requestId}:sent`,
          amountMinor:
            Number(request.amountMinor) +
            portions.reduce(
              (total, portion) => total + Number(portion.cardFeeRefundMinor),
              0,
            ),
          currency: account.currency,
          refundId: requestId,
        });
    });
  }

  private requestVM(
    request: Prisma.CreditRefundRequestGetPayload<object>,
    portions: Prisma.CreditRefundPortionGetPayload<object>[],
    now: number,
    forFamily = false,
  ) {
    return {
      id: request.id,
      status: request.status as StaffRefundRequestVM['status'],
      origin: request.origin,
      amountMinor: Number(request.amountMinor),
      currency: request.currency,
      requestReason: request.requestReason,
      decisionReason: request.decisionReason,
      createdAt: request.createdAt.toISOString(),
      decidedAt: request.decidedAt?.toISOString() ?? null,
      sendBy: request.sendBy?.toISOString() ?? null,
      completedAt: request.completedAt?.toISOString() ?? null,
      overdue:
        request.status === 'approved' &&
        request.sendBy !== null &&
        request.sendBy.getTime() < now,
      portions: portions.map((portion) => ({
        ...(forFamily
          ? {}
          : {
              id: portion.id,
              method: portion.method as StaffRefundPortionVM['method'],
              paymentIntentId: portion.paymentIntentId,
              providerRefundId: portion.providerRefundId,
              failureReason: portion.failureReason,
              manualReference: portion.manualReference,
            }),
        amountMinor: Number(portion.amountMinor),
        cardFeeRefundMinor: Number(portion.cardFeeRefundMinor),
        status: portion.status as StaffRefundPortionVM['status'],
        sentAt:
          portion.status === 'succeeded'
            ? portion.updatedAt.toISOString()
            : (portion.paidOutAt?.toISOString() ?? null),
      })),
    };
  }

  private async toVM(requestId: string, orgId: string, forFamily = false) {
    const request = await this.prisma.creditRefundRequest.findUniqueOrThrow({
      where: { orgId_id: { orgId, id: requestId } },
    });
    const portions = await this.prisma.creditRefundPortion.findMany({
      where: { orgId, requestId },
      orderBy: { createdAt: 'asc' },
    });
    return this.requestVM(request, portions, Date.now(), forFamily);
  }
}

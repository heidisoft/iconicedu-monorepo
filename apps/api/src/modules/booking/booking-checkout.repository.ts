import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { CardFeePolicyVM } from '@iconicedu/shared-types';
import { cardFeeOn } from '@iconicedu/api/modules/billing/card-fee';
import { toHoldVM } from './booking-holds.service';
import { requireGuardianForFamily } from './booking-access';

type CheckoutScope = {
  orgId: string;
  holdId: string;
  authUserId: string;
  quoteVersion: string;
};

/** Validate the accepted quote inside the transaction that writes the attempt. */
export async function readCheckoutQuote(
  tx: Prisma.TransactionClient,
  scope: CheckoutScope,
) {
  const { orgId, holdId, authUserId, quoteVersion } = scope;
  const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
    select id from public.booking_holds where org_id = ${orgId}::uuid
      and id = ${holdId}::uuid for update
  `;
  if (!locked) throw new NotFoundException('Booking not found');
  const row = await tx.bookingHold.findUniqueOrThrow({ where: { id: holdId } });
  const payer = await requireGuardianForFamily(tx, {
    authUserId,
    orgId,
    familyId: row.billingFamilyId,
  });
  const hold = toHoldVM(row);
  if (hold.status !== 'held' || row.expiresAt.getTime() <= Date.now()) {
    throw new ConflictException({
      code: 'hold_expired',
      message: 'Choose a time again.',
    });
  }
  const option = hold.firstPurchaseOptions.find(
    (quote) => quote.option === hold.selectedFirstPurchase,
  );
  if (
    hold.paymentOption !== 'lesson_credit' ||
    hold.quoteVersion !== quoteVersion ||
    !option?.coveredLessonStarts?.length ||
    !Number.isSafeInteger(option.chargeTodayMinor) ||
    option.chargeTodayMinor <= 0
  ) {
    throw new ConflictException({
      code: 'checkout_quote_unavailable',
      message: 'Review the current booking quote before paying.',
    });
  }
  return { payer, amountMinor: option.chargeTodayMinor, currency: hold.currency };
}

type CheckoutAttempt = {
  id: string;
  stripeSessionId: string | null;
};

/**
 * Record a single provider attempt before making any charge-capable request to
 * Stripe. ADR-035 phase 2: the card fee in force is fixed on the attempt, so a
 * repeated click reopens the same total.
 */
export function prepareBookingCheckout(
  prisma: Pick<PrismaClient, '$transaction'>,
  scope: CheckoutScope & { stripeAccountId: string; cardFee?: CardFeePolicyVM | null },
) {
  return prisma.$transaction(async (tx) => {
    const quote = await readCheckoutQuote(tx, scope);
    const fee = cardFeeOn(quote.amountMinor, scope.cardFee ?? null);
    const [created] = await tx.$queryRaw<CheckoutAttempt[]>`
      insert into public.booking_checkout_attempts
        (org_id, hold_id, payer_account_id, quote_version, currency, amount_minor, stripe_account_id,
         card_fee_minor, card_fee_tax_minor)
      values (${scope.orgId}::uuid, ${scope.holdId}::uuid, ${quote.payer}::uuid,
        ${scope.quoteVersion}, ${quote.currency}, ${quote.amountMinor}::bigint, ${scope.stripeAccountId},
        ${fee.feeMinor}::bigint, ${fee.taxMinor}::bigint)
      on conflict (org_id, hold_id) do nothing
      returning id, stripe_session_id as "stripeSessionId"
    `;
    if (created) return created;
    const [existing] = await tx.$queryRaw<CheckoutAttempt[]>`
      select id, stripe_session_id as "stripeSessionId"
        from public.booking_checkout_attempts
       where org_id = ${scope.orgId}::uuid and hold_id = ${scope.holdId}::uuid
         and payer_account_id = ${quote.payer}::uuid and quote_version = ${scope.quoteVersion}
         and stripe_account_id = ${scope.stripeAccountId}
    `;
    if (!existing)
      throw new ConflictException('Checkout was already started for this booking');
    return existing;
  });
}

export async function attachBookingCheckoutSession(
  prisma: Pick<PrismaClient, '$executeRaw'>,
  input: {
    orgId: string;
    attemptId: string;
    stripeAccountId: string;
    stripeSessionId: string;
    /** A session this one replaces; it must already be expired at Stripe. */
    replacesSessionId?: string;
  },
) {
  const changed = await prisma.$executeRaw`
    update public.booking_checkout_attempts
       set stripe_session_id = ${input.stripeSessionId},
           application_fee_minor = 0
     where org_id = ${input.orgId}::uuid and id = ${input.attemptId}::uuid
       and stripe_account_id = ${input.stripeAccountId}
       and (stripe_session_id is null or stripe_session_id = ${input.stripeSessionId}
         or stripe_session_id = ${input.replacesSessionId ?? null}::text)
  `;
  if (changed !== 1)
    throw new ConflictException('Checkout session does not match the booking attempt');
}

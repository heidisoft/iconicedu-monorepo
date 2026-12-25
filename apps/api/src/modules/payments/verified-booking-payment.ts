import type { PrismaClient } from '@prisma/client';
import type { PaidBookingCheckout } from './stripe/stripe-connect.gateway';

/** Keep verified funds available for settlement even when the booking hold has expired. */
export async function recordVerifiedBookingPayment(
  prisma: Pick<PrismaClient, '$executeRaw'>,
  accountId: string,
  payment: PaidBookingCheckout,
) {
  const recorded = await prisma.$executeRaw`
    update public.booking_checkout_attempts
       set stripe_payment_intent_id = ${payment.paymentIntentId},
           payment_verified_at = coalesce(payment_verified_at, now())
     where id = ${payment.attemptId}::uuid
       and stripe_account_id = ${accountId}
       and stripe_session_id = ${payment.sessionId}
       and amount_minor + card_fee_minor + card_fee_tax_minor = ${payment.amountMinor}::bigint
       and currency = ${payment.currency}
       and (stripe_payment_intent_id is null
         or stripe_payment_intent_id = ${payment.paymentIntentId})
  `;
  if (recorded !== 1)
    throw new Error('Verified Stripe payment does not match a booking checkout attempt');
}

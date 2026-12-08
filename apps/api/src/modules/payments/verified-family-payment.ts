import type { Prisma, PrismaClient } from '@prisma/client';
import { notifyPaymentFailed } from '@iconicedu/api/modules/billing/billing-notice-event';
import type {
  FamilyPaymentEvent,
  SavedCard,
  SavedPaymentMethodEvent,
} from './stripe/stripe-connect.gateway';

/**
 * Records a family payment's verified result before anything reacts to it,
 * so a failed settlement is retried by the sweep instead of being lost
 * (TASK-011, TASK-013). A paid result must match the payment's account,
 * amount and currency; a late failure never overwrites a payment already paid.
 */
export async function recordFamilyPaymentResult(
  prisma: Prisma.TransactionClient,
  accountId: string,
  event: FamilyPaymentEvent,
) {
  if (event.outcome === 'failed') {
    const [failed] = await prisma.$queryRaw<
      Array<{ orgId: string; familyId: string; amountMinor: bigint; currency: string }>
    >`
      update public.family_payments payment
         set status = 'failed', failure_reason = ${event.reason.slice(0, 500)},
             stripe_payment_intent_id = coalesce(payment.stripe_payment_intent_id, ${event.paymentIntentId})
        from public.family_billing_accounts account
       where payment.id = ${event.paymentId}::uuid and payment.stripe_account_id = ${accountId}
         and payment.status = 'open' and account.id = payment.billing_account_id
      returning payment.org_id as "orgId", account.family_id as "familyId",
                payment.amount_minor as "amountMinor", payment.currency
    `;
    // TASK-025: only the first failure notifies; a repeat finds no open payment.
    if (failed)
      await notifyPaymentFailed(prisma, {
        orgId: failed.orgId,
        familyId: failed.familyId,
        paymentId: event.paymentId,
        amountMinor: Number(failed.amountMinor),
        currency: failed.currency,
      });
    return;
  }
  const recorded = await prisma.$executeRaw`
    update public.family_payments
       set status = 'paid', paid_at = coalesce(paid_at, now()), failure_reason = null,
           stripe_payment_intent_id = ${event.paymentIntentId},
           stripe_customer_id = coalesce(stripe_customer_id, ${event.customerId})
     where id = ${event.paymentId}::uuid
       and stripe_account_id = ${accountId}
       and amount_minor = ${event.amountMinor}::bigint
       and currency = ${event.currency}
       and status in ('open', 'failed', 'expired', 'paid')
       and (stripe_payment_intent_id is null or stripe_payment_intent_id = ${event.paymentIntentId})
  `;
  if (recorded !== 1)
    throw new Error('Verified Stripe payment does not match a family payment');
}

/** Activates a saved card once its setup session completes; the previous card stops being used. */
export async function recordSavedPaymentMethod(
  prisma: Pick<PrismaClient, '$transaction'>,
  accountId: string,
  event: SavedPaymentMethodEvent,
  card: SavedCard,
) {
  await prisma.$transaction(async (tx) => {
    const [method] = await tx.$queryRaw<
      Array<{ orgId: string; billingAccountId: string; status: string }>
    >`
      select org_id as "orgId", billing_account_id as "billingAccountId", status
        from public.family_payment_methods
       where id = ${event.methodId}::uuid and stripe_account_id = ${accountId}
         and stripe_setup_session_id = ${event.setupSessionId}
       for update
    `;
    if (!method) throw new Error('Saved card does not match a setup request');
    if (method.status !== 'pending') return;
    await tx.$executeRaw`
      update public.family_payment_methods set status = 'removed'
       where org_id = ${method.orgId}::uuid and billing_account_id = ${method.billingAccountId}::uuid
         and status = 'active' and id <> ${event.methodId}::uuid
    `;
    await tx.$executeRaw`
      update public.family_payment_methods
         set status = 'active', stripe_payment_method_id = ${card.paymentMethodId},
             card_brand = ${card.brand}, card_last4 = ${card.last4},
             card_exp_month = ${card.expMonth}, card_exp_year = ${card.expYear}
       where id = ${event.methodId}::uuid
    `;
  });
}

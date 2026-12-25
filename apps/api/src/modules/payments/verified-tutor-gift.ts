import type { Prisma } from '@prisma/client';
import { notifyGiftReceived } from '@iconicedu/api/modules/gifts/gift-notices';
import type { TutorGiftEvent } from './stripe/stripe-connect.gateway';

/**
 * ADR-033: records a gift Stripe verified as paid, and tells the tutor once.
 * The payment must match the gift's account, total (gift plus fee) and
 * currency. Recording again is a no-op, so a webhook delivered twice notifies
 * once; a late payment for a gift whose page expired is still recorded.
 */
export async function recordTutorGiftPayment(
  tx: Prisma.TransactionClient,
  accountId: string,
  event: TutorGiftEvent,
) {
  const [gift] = await tx.$queryRaw<
    Array<{ id: string; orgId: string; wasPaid: boolean }>
  >`
    with target as (
      select id, status = 'paid' as was_paid from public.tutor_gifts
       where id = ${event.giftId}::uuid for update
    )
    update public.tutor_gifts gift
       set status = 'paid', paid_at = coalesce(gift.paid_at, now()), failure_reason = null,
           stripe_payment_intent_id = ${event.paymentIntentId}
      from target
     where gift.id = target.id
       and gift.stripe_account_id = ${accountId}
       and gift.gift_minor + gift.fee_minor = ${event.amountMinor}::bigint
       and gift.currency = ${event.currency}
       and (gift.stripe_payment_intent_id is null
            or gift.stripe_payment_intent_id = ${event.paymentIntentId})
    returning gift.id, gift.org_id as "orgId", target.was_paid as "wasPaid"
  `;
  if (!gift) throw new Error('Verified Stripe payment does not match a gift');
  if (!gift.wasPaid) await notifyGiftReceived(tx, gift.orgId, gift.id);
}

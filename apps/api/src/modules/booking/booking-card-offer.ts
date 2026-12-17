import type { BookingCardOfferVM } from '@iconicedu/shared-types';
import type { Prisma } from '@prisma/client';

/**
 * Whether booking should ask the family for a card or offer autopay. Null when
 * the organization cannot take card payments now. A card saved on another Stripe
 * account (the organization reconnected) can't be charged, so it is not counted.
 */
export async function readBookingCardOffer(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  orgId: string,
  holdId: string,
): Promise<BookingCardOfferVM | null> {
  const [row] = await db.$queryRaw<
    Array<{
      familyId: string;
      methodId: string | null;
      brand: string | null;
      last4: string | null;
      autopay: boolean;
    }>
  >`
    select hold.billing_family_id as "familyId", method.id as "methodId",
           method.card_brand as brand, method.card_last4 as last4,
           method.autopay_consented_at is not null as autopay
      from public.booking_holds hold
      join public.org_payment_providers provider
        on provider.org_id = hold.org_id and provider.provider = 'stripe'
       and provider.status = 'active' and provider.charges_enabled
      left join public.family_billing_accounts account
        on account.org_id = hold.org_id and account.family_id = hold.billing_family_id
       and account.currency = hold.currency
      left join public.family_payment_methods method
        on method.org_id = hold.org_id and method.billing_account_id = account.id
       and method.status = 'active'
       and method.stripe_account_id = provider.external_account_id
     where hold.org_id = ${orgId}::uuid and hold.id = ${holdId}::uuid
  `;
  if (!row) return null;
  return {
    familyId: row.familyId,
    savedCard: row.methodId ? { brand: row.brand, last4: row.last4 } : null,
    autopay: row.autopay,
  };
}

import type { BookingCardOfferVM } from '@iconicedu/shared-types';
import type { Prisma } from '@prisma/client';
import {
  readCreditBounds,
  readWeeklyLessonsMinor,
} from '@iconicedu/api/modules/billing/family-credit.repository';
import { suggestCredit } from '@iconicedu/api/modules/billing/family-credit-plan';

/**
 * Whether booking should ask the family for a card, and offer autopay or, where
 * lessons are paid from credit, auto-reload. Its amounts count this class. Null when
 * the organization cannot take card payments now. A card saved on another Stripe
 * account (the organization reconnected) can't be charged, so it is not counted.
 */
export async function readBookingCardOffer(
  db: Prisma.TransactionClient,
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
      currency: string;
      accountId: string | null;
      paymentOption: string;
      lessonMinor: string | null;
      autoReload: boolean;
    }>
  >`
    select hold.billing_family_id as "familyId", method.id as "methodId",
           method.card_brand as brand, method.card_last4 as last4,
           method.autopay_consented_at is not null as autopay,
           hold.currency, account.id as "accountId", hold.payment_option as "paymentOption",
           hold.quote -> 'lessons' -> -1 ->> 'priceMinor' as "lessonMinor",
           coalesce(reload.enabled, false) as "autoReload"
      from public.booking_holds hold
      join public.org_payment_providers provider
        on provider.org_id = hold.org_id and provider.provider = 'stripe'
       and provider.status = 'active' and provider.charges_enabled
      left join public.family_billing_accounts account
        on account.org_id = hold.org_id and account.family_id = hold.billing_family_id
       and account.currency = hold.currency
      left join public.family_auto_reload_settings reload
        on reload.billing_account_id = account.id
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
    autoReload:
      row.paymentOption === 'lesson_credit' && !row.autoReload
        ? await suggestedAutoReload(db, orgId, row)
        : null,
  };
}

async function suggestedAutoReload(
  db: Prisma.TransactionClient,
  orgId: string,
  row: {
    familyId: string;
    accountId: string | null;
    currency: string;
    lessonMinor: string | null;
  },
) {
  const booked = row.accountId
    ? await readWeeklyLessonsMinor(db, {
        id: row.accountId,
        orgId,
        familyId: row.familyId,
        currency: row.currency,
      })
    : 0;
  const weekly = booked + Number(row.lessonMinor ?? 0);
  return suggestCredit(weekly, await readCreditBounds(db, orgId)).suggested;
}

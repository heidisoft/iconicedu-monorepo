import type { Prisma } from '@prisma/client';

type Db = Pick<Prisma.TransactionClient, '$queryRaw'>;

/**
 * ADR-040 §9: the academy currency can change only until something is priced or
 * paid in it. From the first booking hold, family credit account, lesson charge or
 * payment, prices, ledgers and payouts are kept in it.
 */
export async function academyCurrencyLocked(db: Db, orgId: string) {
  const [row] = await db.$queryRaw<Array<{ locked: boolean }>>`
    select exists (select 1 from public.booking_holds where org_id = ${orgId}::uuid)
        or exists (select 1 from public.family_billing_accounts where org_id = ${orgId}::uuid)
        or exists (select 1 from public.lesson_charges where org_id = ${orgId}::uuid)
        or exists (select 1 from public.family_payments where org_id = ${orgId}::uuid)
        as locked
  `;
  return row?.locked ?? true;
}

export const ACADEMY_CURRENCY_LOCKED =
  'The academy currency can’t change after the first booking or payment: prices, ledgers and payouts are kept in it.';

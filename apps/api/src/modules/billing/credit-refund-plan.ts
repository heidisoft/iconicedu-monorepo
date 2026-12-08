import { planAllocations, type AllocationSource, type Allocation } from './credit-ledger';

/** Default refund target: sent within 5 business days of approval (REQ-010, DEP-003); a tenant setting. */
export const REFUND_SEND_BUSINESS_DAYS = 5;
/** A payment kept as credit after its hold lapsed is refunded if unused after 7 days (DEP-003). */
export const UNPLACED_CREDIT_REFUND_DAYS = 7;
/** The family is told this many days before that automatic refund (TASK-025): on day 5. */
export const UNPLACED_CREDIT_WARNING_DAYS = 2;

/** Adds business days (Monday to Friday, UTC) to an instant. */
export function addBusinessDays(from: Date, days: number) {
  const next = new Date(from.getTime());
  let remaining = days;
  while (remaining > 0) {
    next.setUTCDate(next.getUTCDate() + 1);
    const weekday = next.getUTCDay();
    if (weekday !== 0 && weekday !== 6) remaining -= 1;
  }
  return next;
}

/**
 * Splits a refund across the credit purchases it returns money to, newest
 * purchase first, using only paid credit not already used or refunded
 * (TASK-012). Promotional credit is never refunded as cash (REQ-014).
 */
export function planRefundPortions(
  sources: readonly AllocationSource[],
  amountMinor: number,
  onlyFrom?: string,
): Allocation[] {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0)
    throw new RangeError('Invalid refund amount');
  const paid = sources.filter(
    (source) => source.credit === 'paid' && (!onlyFrom || source.postingId === onlyFrom),
  );
  return planAllocations(paid, { paid: amountMinor, promo: 0 }, 'newest_first');
}

/** Whether every portion of a refund has reached the family or been paid out by staff. */
export function refundComplete(portions: ReadonlyArray<{ status: string }>) {
  return (
    portions.length > 0 &&
    portions.every(
      (portion) => portion.status === 'succeeded' || portion.status === 'paid_out',
    )
  );
}

/** The portion status a provider refund maps to; a failed refund becomes a manual payout. */
export function portionStatusFor(providerStatus: 'pending' | 'succeeded' | 'failed') {
  if (providerStatus === 'succeeded') return 'succeeded' as const;
  if (providerStatus === 'failed') return 'manual_payout_required' as const;
  return 'pending' as const;
}

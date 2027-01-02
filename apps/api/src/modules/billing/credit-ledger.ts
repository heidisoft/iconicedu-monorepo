/**
 * Pure planning for the family credit ledger. The database enforces balance,
 * non-negative buckets and immutability; these functions decide which lines and
 * allocations a business operation produces so every writer posts the same shape.
 */

export const LEDGER_BUCKETS = [
  'funding',
  'promotion',
  'paid_available',
  'paid_reserved',
  'promo_available',
  'promo_reserved',
  'recognized',
  'bill_settlement',
] as const;
export type LedgerBucket = (typeof LEDGER_BUCKETS)[number];

export interface LedgerLine {
  bucket: LedgerBucket;
  amount: number;
}

export type LedgerBalances = Record<LedgerBucket, number>;

/** Credit held for one lesson, split by where it came from. */
export interface LessonReservation {
  paidMinor: number;
  promoMinor: number;
}

export type LedgerOperation =
  | { type: 'purchase'; amountMinor: number }
  | { type: 'promotional_grant'; amountMinor: number }
  | { type: 'reservation'; amountMinor: number }
  | { type: 'release' }
  | { type: 'use' }
  | { type: 'refund'; amountMinor: number }
  | { type: 'applied_to_bill'; amountMinor: number }
  | { type: 'staff_adjustment'; credit: 'paid' | 'promo'; deltaMinor: number };

export function emptyBalances(): LedgerBalances {
  return Object.fromEntries(
    LEDGER_BUCKETS.map((bucket) => [bucket, 0]),
  ) as LedgerBalances;
}

function requireAmount(value: number, name: string, allowNegative = false) {
  if (!Number.isSafeInteger(value) || value === 0 || (!allowNegative && value < 0)) {
    throw new RangeError(`Invalid ${name}`);
  }
  return value;
}

function compact(lines: LedgerLine[]) {
  return lines.filter((line) => line.amount !== 0);
}

function insufficient(): never {
  throw new RangeError('Insufficient available credit');
}

/**
 * Plans the balanced lines for one operation. `balances` is the account's
 * current derived balance and `lesson` the credit already reserved for the
 * lesson a release or use refers to. Paid credit is spent before promotional
 * credit, and promotional credit is never refunded as cash (REQ-014, REQ-026).
 */
export function planLedgerLines(
  operation: LedgerOperation,
  balances: LedgerBalances,
  lesson: LessonReservation = { paidMinor: 0, promoMinor: 0 },
): LedgerLine[] {
  switch (operation.type) {
    case 'purchase': {
      const amount = requireAmount(operation.amountMinor, 'purchase amount');
      return [
        { bucket: 'funding', amount: -amount },
        { bucket: 'paid_available', amount },
      ];
    }
    case 'promotional_grant': {
      const amount = requireAmount(operation.amountMinor, 'promotional amount');
      return [
        { bucket: 'promotion', amount: -amount },
        { bucket: 'promo_available', amount },
      ];
    }
    case 'reservation': {
      const amount = requireAmount(operation.amountMinor, 'reservation amount');
      const paid = Math.min(amount, Math.max(balances.paid_available, 0));
      const promo = amount - paid;
      if (promo > balances.promo_available) insufficient();
      return compact([
        { bucket: 'paid_available', amount: -paid },
        { bucket: 'paid_reserved', amount: paid },
        { bucket: 'promo_available', amount: -promo },
        { bucket: 'promo_reserved', amount: promo },
      ]);
    }
    case 'release':
    case 'use': {
      const { paidMinor, promoMinor } = lesson;
      if (paidMinor < 0 || promoMinor < 0 || paidMinor + promoMinor === 0) {
        throw new RangeError('No credit is reserved for this lesson');
      }
      const destination = operation.type === 'use' ? 'recognized' : null;
      return compact([
        { bucket: 'paid_reserved', amount: -paidMinor },
        { bucket: destination ?? 'paid_available', amount: paidMinor },
        { bucket: 'promo_reserved', amount: -promoMinor },
        { bucket: destination ?? 'promo_available', amount: promoMinor },
      ]);
    }
    case 'refund': {
      const amount = requireAmount(operation.amountMinor, 'refund amount');
      if (amount > balances.paid_available) insufficient();
      return [
        { bucket: 'paid_available', amount: -amount },
        { bucket: 'funding', amount },
      ];
    }
    case 'applied_to_bill': {
      const amount = requireAmount(operation.amountMinor, 'bill amount');
      const paid = Math.min(amount, Math.max(balances.paid_available, 0));
      const promo = amount - paid;
      if (promo > balances.promo_available) insufficient();
      return compact([
        { bucket: 'paid_available', amount: -paid },
        { bucket: 'promo_available', amount: -promo },
        { bucket: 'bill_settlement', amount },
      ]);
    }
    case 'staff_adjustment': {
      const delta = requireAmount(operation.deltaMinor, 'adjustment amount', true);
      const available =
        operation.credit === 'paid' ? 'paid_available' : 'promo_available';
      const contra = operation.credit === 'paid' ? 'funding' : 'promotion';
      if (delta < 0 && -delta > balances[available]) insufficient();
      return [
        { bucket: available, amount: delta },
        { bucket: contra, amount: -delta },
      ];
    }
  }
}

/** A reversal negates the original posting's lines exactly. */
export function planReversalLines(original: readonly LedgerLine[]): LedgerLine[] {
  if (original.length < 2) throw new RangeError('Nothing to reverse');
  return original.map((line) => ({ bucket: line.bucket, amount: -line.amount }));
}

export function applyLines(balances: LedgerBalances, lines: readonly LedgerLine[]) {
  const next = { ...balances };
  for (const line of lines) next[line.bucket] += line.amount;
  return next;
}

export interface AllocationSource {
  postingId: string;
  credit: 'paid' | 'promo';
  /** Funded amount not yet allocated to a permanent outflow. */
  remainingMinor: number;
  createdAt: Date;
}

export interface Allocation {
  sourcePostingId: string;
  amount: number;
}

/** Paid and promotional amounts that leave the family permanently in a posting. */
export function outflowOf(lines: readonly LedgerLine[]) {
  let paid = 0;
  let promo = 0;
  for (const { bucket, amount } of lines) {
    if (amount >= 0) continue;
    if (bucket === 'paid_available' || bucket === 'paid_reserved') paid -= amount;
    if (bucket === 'promo_available' || bucket === 'promo_reserved') promo -= amount;
  }
  const inflow = (target: LedgerBucket) =>
    lines.some((line) => line.bucket === target && line.amount > 0);
  // Only credit that leaves the account is traced to its source; moving it
  // between available and reserved is not an outflow.
  const permanent =
    inflow('recognized') ||
    inflow('bill_settlement') ||
    inflow('funding') ||
    inflow('promotion');
  return permanent ? { paid, promo } : { paid: 0, promo: 0 };
}

/**
 * Traces an outflow to the postings that funded it. Lesson use and bill
 * settlement draw on the oldest credit first; refunds and removals draw on the
 * newest purchase first, so a refund goes back to the most recent payment (TASK-012).
 */
export function planAllocations(
  sources: readonly AllocationSource[],
  need: { paid: number; promo: number },
  order: 'oldest_first' | 'newest_first',
): Allocation[] {
  const sorted = [...sources].sort((a, b) => {
    const byTime = a.createdAt.getTime() - b.createdAt.getTime();
    const ordered = byTime || a.postingId.localeCompare(b.postingId);
    return order === 'oldest_first' ? ordered : -ordered;
  });
  const allocations: Allocation[] = [];
  for (const credit of ['paid', 'promo'] as const) {
    let remaining = need[credit];
    for (const source of sorted) {
      if (remaining <= 0) break;
      if (source.credit !== credit || source.remainingMinor <= 0) continue;
      const amount = Math.min(remaining, source.remainingMinor);
      allocations.push({ sourcePostingId: source.postingId, amount });
      remaining -= amount;
    }
    if (remaining > 0) throw new RangeError(`Unfunded ${credit} credit outflow`);
  }
  return allocations;
}

export function allocationOrderFor(type: LedgerOperation['type']) {
  return type === 'refund' || type === 'staff_adjustment'
    ? 'newest_first'
    : 'oldest_first';
}

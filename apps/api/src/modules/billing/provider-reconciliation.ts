import type { ProviderActivity } from '@iconicedu/api/modules/payments/stripe/stripe-connect.gateway';

/**
 * TASK-028: the daily comparison of the provider's succeeded payments and
 * refunds with what billing recorded. Pure, so the matching rules are tested
 * without Stripe or a database.
 *
 * The provider timestamp (when Stripe created the payment intent or refund)
 * and the billing timestamp (when the payment was confirmed or the refund
 * succeeded) differ by minutes or hours, so both sides are read with a day of
 * padding and only items whose own timestamp falls in the run's day are
 * reported. An item near midnight is then matched across the boundary instead
 * of being reported missing on one side.
 */

export const RECONCILIATION_PADDING_MS = 24 * 60 * 60_000;

/** A payment or refund as billing recorded it. */
export type LedgerActivity = ProviderActivity;

export type ReconciliationDifferenceKind =
  | 'missing_in_ledger'
  | 'missing_at_provider'
  | 'amount_mismatch';

export interface ReconciliationDifference {
  kind: ReconciliationDifferenceKind;
  objectKind: ProviderActivity['objectKind'];
  providerObjectId: string;
  providerAmountMinor: number | null;
  ledgerAmountMinor: number | null;
  currency: string;
  occurredAt: Date;
}

/** The run's day: [from, to) in UTC, for the day before `now`. */
export function reconciliationDay(now: Date) {
  const to = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const from = new Date(to.getTime() - 24 * 60 * 60_000);
  return { runDate: from.toISOString().slice(0, 10), from, to };
}

function keyOf(item: { objectKind: string; id: string }) {
  return `${item.objectKind}:${item.id}`;
}

function inDay(at: Date, from: Date, to: Date) {
  return at.getTime() >= from.getTime() && at.getTime() < to.getTime();
}

/**
 * Differences for the day [from, to). `provider` and `ledger` may hold items
 * from the padded window; billing items for provider ids outside the window
 * should be included too, so a late-recorded payment still matches.
 */
export function compareProviderActivity(input: {
  provider: ProviderActivity[];
  ledger: LedgerActivity[];
  from: Date;
  to: Date;
}): ReconciliationDifference[] {
  const ledgerByKey = new Map(input.ledger.map((item) => [keyOf(item), item]));
  const providerByKey = new Map(input.provider.map((item) => [keyOf(item), item]));
  const differences: ReconciliationDifference[] = [];

  for (const item of input.provider) {
    if (!inDay(item.occurredAt, input.from, input.to)) continue;
    const recorded = ledgerByKey.get(keyOf(item));
    if (!recorded) {
      differences.push({
        kind: 'missing_in_ledger',
        objectKind: item.objectKind,
        providerObjectId: item.id,
        providerAmountMinor: item.amountMinor,
        ledgerAmountMinor: null,
        currency: item.currency,
        occurredAt: item.occurredAt,
      });
    } else if (
      recorded.amountMinor !== item.amountMinor ||
      recorded.currency !== item.currency
    ) {
      differences.push({
        kind: 'amount_mismatch',
        objectKind: item.objectKind,
        providerObjectId: item.id,
        providerAmountMinor: item.amountMinor,
        ledgerAmountMinor: recorded.amountMinor,
        currency: item.currency,
        occurredAt: item.occurredAt,
      });
    }
  }

  for (const item of input.ledger) {
    if (!inDay(item.occurredAt, input.from, input.to)) continue;
    if (providerByKey.has(keyOf(item))) continue;
    differences.push({
      kind: 'missing_at_provider',
      objectKind: item.objectKind,
      providerObjectId: item.id,
      providerAmountMinor: null,
      ledgerAmountMinor: item.amountMinor,
      currency: item.currency,
      occurredAt: item.occurredAt,
    });
  }

  return differences.sort(
    (a, b) =>
      a.occurredAt.getTime() - b.occurredAt.getTime() ||
      a.providerObjectId.localeCompare(b.providerObjectId),
  );
}

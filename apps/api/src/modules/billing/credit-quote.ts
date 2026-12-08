interface CreditQuoteItem {
  /** The amount still uncovered after this occurrence's existing reservations. */
  uncoveredMinor: number;
}

/** Nets a server-selected set of occurrences against unreserved family credit. */
export function quoteCreditPurchase(
  occurrences: readonly CreditQuoteItem[],
  availableMinor: number,
) {
  if (!Number.isSafeInteger(availableMinor) || availableMinor < 0) {
    throw new RangeError('Invalid available credit');
  }
  const uncoveredMinor = occurrences.reduce((total, occurrence) => {
    const amount = occurrence.uncoveredMinor;
    if (
      !Number.isSafeInteger(amount) ||
      amount < 0 ||
      !Number.isSafeInteger(total + amount)
    ) {
      throw new RangeError('Invalid uncovered lesson amount');
    }
    return total + amount;
  }, 0);
  const availableCreditAppliedMinor = Math.min(availableMinor, uncoveredMinor);
  return {
    uncoveredMinor,
    availableCreditAppliedMinor,
    purchaseMinor: uncoveredMinor - availableCreditAppliedMinor,
  };
}

/**
 * ADR-033: the processing fee a family adds to a gift, so the tutor receives the
 * whole gift. `round(gift × basisPoints / 10000) + fixed`, rounded half up, in
 * minor units. The API charges exactly this and the gift form shows it.
 */
export function giftProcessingFeeMinor(
  giftMinor: number,
  rule: { feeBasisPoints: number; feeFixedMinor: number },
): number {
  if (!Number.isSafeInteger(giftMinor) || giftMinor <= 0)
    throw new RangeError('A gift is a whole amount above zero');
  if (!Number.isInteger(rule.feeBasisPoints) || rule.feeBasisPoints < 0)
    throw new RangeError('Invalid fee rate');
  if (!Number.isSafeInteger(rule.feeFixedMinor) || rule.feeFixedMinor < 0)
    throw new RangeError('Invalid fixed fee');
  return Math.round((giftMinor * rule.feeBasisPoints) / 10_000) + rule.feeFixedMinor;
}

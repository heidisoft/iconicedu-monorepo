import { describe, expect, it } from 'vitest';
import { giftProcessingFeeMinor } from './gift-fee';

describe('giftProcessingFeeMinor', () => {
  it('adds the percentage and the fixed part', () => {
    expect(giftProcessingFeeMinor(2500, { feeBasisPoints: 290, feeFixedMinor: 30 })).toBe(
      103,
    );
  });

  it('rounds half up', () => {
    // 1250 × 2.9% = 36.25 -> 36; 1500 × 2.9% = 43.5 -> 44
    expect(giftProcessingFeeMinor(1250, { feeBasisPoints: 290, feeFixedMinor: 0 })).toBe(
      36,
    );
    expect(giftProcessingFeeMinor(1500, { feeBasisPoints: 290, feeFixedMinor: 0 })).toBe(
      44,
    );
  });

  it('is zero when the academy charges no fee', () => {
    expect(giftProcessingFeeMinor(5000, { feeBasisPoints: 0, feeFixedMinor: 0 })).toBe(0);
  });

  it('refuses a gift that is not a whole amount above zero', () => {
    const rule = { feeBasisPoints: 290, feeFixedMinor: 30 };
    expect(() => giftProcessingFeeMinor(0, rule)).toThrow(RangeError);
    expect(() => giftProcessingFeeMinor(12.5, rule)).toThrow(RangeError);
  });
});

import { applicationFeeFor } from './payment-provider';

describe('applicationFeeFor', () => {
  it('rounds the platform fee down and charges nothing at a zero rate', () => {
    expect(applicationFeeFor(4500, 250)).toBe(112);
    expect(applicationFeeFor(4500, 0)).toBe(0);
    expect(applicationFeeFor(1, 2000)).toBe(0);
  });

  it('refuses rates outside what platform operations may set', () => {
    expect(() => applicationFeeFor(4500, 2001)).toThrow(RangeError);
    expect(() => applicationFeeFor(4500, -1)).toThrow(RangeError);
    expect(() => applicationFeeFor(0, 100)).toThrow(RangeError);
  });
});

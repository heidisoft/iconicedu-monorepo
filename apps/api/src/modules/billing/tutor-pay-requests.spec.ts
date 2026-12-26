import { rateForBaseMinutes } from './tutor-pay-requests.service';

describe('rate for a subject’s base lesson from an hourly rate (ADR-026 step 2c)', () => {
  it('scales by the base lesson length, rounding half up', () => {
    expect(rateForBaseMinutes(200_000, 60)).toBe(200_000);
    expect(rateForBaseMinutes(200_000, 45)).toBe(150_000);
    expect(rateForBaseMinutes(1_001, 30)).toBe(501);
  });

  it('refuses a zero rate or lesson length', () => {
    expect(() => rateForBaseMinutes(0, 60)).toThrow(RangeError);
    expect(() => rateForBaseMinutes(1000, 0)).toThrow(RangeError);
  });
});

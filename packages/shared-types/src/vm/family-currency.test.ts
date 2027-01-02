import { describe, expect, it } from 'vitest';
import { defaultFamilyRoundingStepMinor } from './family-currency';

describe('family price rounding steps (ADR-035)', () => {
  it('rounds to a whole major unit by default, so $11.54 is $12', () => {
    expect(defaultFamilyRoundingStepMinor('USD', 2)).toBe(100);
    expect(defaultFamilyRoundingStepMinor('AUD', 2)).toBe(100);
    expect(defaultFamilyRoundingStepMinor('KWD', 3)).toBe(1000);
  });

  it('uses a larger built-in step where one unit is too fine', () => {
    expect(defaultFamilyRoundingStepMinor('LKR', 2)).toBe(5000);
    expect(defaultFamilyRoundingStepMinor('inr', 2)).toBe(1000);
    expect(defaultFamilyRoundingStepMinor('JPY', 0)).toBe(50);
  });

  it('rounds a currency with no minor unit to one unit', () => {
    expect(defaultFamilyRoundingStepMinor('XAF', 0)).toBe(1);
  });
});

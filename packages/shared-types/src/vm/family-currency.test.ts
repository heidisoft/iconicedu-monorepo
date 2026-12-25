import { describe, expect, it } from 'vitest';
import { defaultFamilyRoundingStepMinor } from './family-currency';

describe('family price rounding steps (ADR-035 phase 3)', () => {
  it('rounds to half a major unit by default', () => {
    expect(defaultFamilyRoundingStepMinor('USD', 2)).toBe(50);
    expect(defaultFamilyRoundingStepMinor('AUD', 2)).toBe(50);
    expect(defaultFamilyRoundingStepMinor('KWD', 3)).toBe(500);
  });

  it('uses a larger built-in step where half a unit is too fine', () => {
    expect(defaultFamilyRoundingStepMinor('LKR', 2)).toBe(5000);
    expect(defaultFamilyRoundingStepMinor('inr', 2)).toBe(1000);
    expect(defaultFamilyRoundingStepMinor('JPY', 0)).toBe(50);
  });

  it('rounds a currency with no minor unit to one unit', () => {
    expect(defaultFamilyRoundingStepMinor('XAF', 0)).toBe(1);
  });
});

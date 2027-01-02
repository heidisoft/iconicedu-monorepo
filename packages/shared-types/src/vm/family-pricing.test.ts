import { describe, expect, it } from 'vitest';
import {
  describeFamilyPricingRule,
  familyHourlyMinor,
  familyPricingRuleOf,
  familyPricingVersions,
} from './family-pricing';

describe('family pricing rules (ADR-035)', () => {
  it('reads each stored kind as its method', () => {
    const from = '2026-01-01';
    expect(
      familyPricingRuleOf({
        kind: 'tutor_subject_family_price',
        amount: 2500,
        effectiveFrom: from,
      }),
    ).toEqual({ method: 'fixed_rate', amount: 2500, effectiveFrom: from });
    expect(
      familyPricingRuleOf({
        kind: 'subject_margin',
        amount: 500,
        marginUnit: 'fixed',
        effectiveFrom: from,
      }).method,
    ).toBe('plus_amount');
    expect(
      familyPricingRuleOf({
        kind: 'tutor_subject_margin',
        amount: 2000,
        marginUnit: 'percentage',
        effectiveFrom: from,
      }).method,
    ).toBe('plus_percent');
    expect(
      familyPricingRuleOf({
        kind: 'tutor_subject_family_price',
        amount: 0,
        effectiveFrom: from,
      }).method,
    ).toBe('none');
  });

  it('takes the newer of a family price and a margin as the rule', () => {
    const versions = familyPricingVersions(
      [
        { kind: 'tutor_subject_family_price', amount: 3000, effectiveFrom: '2026-01-01' },
        {
          kind: 'tutor_subject_margin',
          amount: 2000,
          marginUnit: 'percentage',
          effectiveFrom: '2026-02-01',
        },
        { kind: 'tutor_subject_family_price', amount: 0, effectiveFrom: '2026-04-01' },
      ],
      '2026-03-01',
    );
    expect(versions.current).toEqual({
      method: 'plus_percent',
      amount: 2000,
      effectiveFrom: '2026-02-01',
    });
    expect(versions.upcoming).toEqual({
      method: 'none',
      amount: 0,
      effectiveFrom: '2026-04-01',
    });
  });

  it('has no rule once the override is removed', () => {
    const versions = familyPricingVersions(
      [
        {
          kind: 'tutor_subject_margin',
          amount: 500,
          marginUnit: 'fixed',
          effectiveFrom: '2026-01-01',
        },
        { kind: 'tutor_subject_family_price', amount: 0, effectiveFrom: '2026-02-01' },
      ],
      '2026-03-01',
    );
    expect(versions).toEqual({ current: null, upcoming: null });
  });

  it('describes rules for staff and works out an hour', () => {
    expect(describeFamilyPricingRule({ method: 'fixed_rate', amount: 2500 }, 'USD')).toBe(
      'USD 25.00 an hour',
    );
    expect(describeFamilyPricingRule({ method: 'plus_amount', amount: 500 }, 'USD')).toBe(
      'Tutor rate + USD 5.00 a lesson',
    );
    expect(
      describeFamilyPricingRule({ method: 'plus_percent', amount: 1250 }, 'USD'),
    ).toBe('Tutor rate + 12.5%');
    expect(familyHourlyMinor({ method: 'fixed_rate', amount: 2500 }, 2000)).toBe(2500);
    expect(familyHourlyMinor({ method: 'plus_amount', amount: 500 }, 2000)).toBe(2500);
    expect(familyHourlyMinor({ method: 'plus_percent', amount: 2000 }, 2000)).toBe(2400);
  });
});

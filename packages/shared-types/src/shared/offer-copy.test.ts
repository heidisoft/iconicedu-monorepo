import { describe, expect, it } from 'vitest';

import { OFFER_COPY, offerPercent, topUpBonusMinor } from './offer-copy';

const money = (minor: number) => `$${(minor / 100).toFixed(2)}`;

describe('offer copy', () => {
  it('formats percentages without trailing zeros', () => {
    expect(offerPercent(1000)).toBe('10%');
    expect(offerPercent(250)).toBe('2.5%');
    expect(offerPercent(1)).toBe('0.01%');
  });

  it('says how many more weekly classes reach the next saving', () => {
    expect(
      OFFER_COPY.next({ classesNeeded: 1, basisPoints: 1000, label: 'Plan' }).title,
    ).toBe('Add one more weekly class and save 10%');
    expect(
      OFFER_COPY.next({ classesNeeded: 2, basisPoints: 1000, label: 'Plan' }).title,
    ).toBe('Add 2 more weekly classes and save 10%');
  });

  it('counts down to the monthly saving and confirms when it is reached', () => {
    const row = {
      learnerProfileId: 'a',
      learnerName: null,
      label: 'Monthly',
      basisPoints: 500,
      minCount: 8,
      expected: 6,
      month: '2027-01-01',
    };
    expect(OFFER_COPY.monthlyProgress(row)).toBe(
      'Your child has 6 of 8 lessons this month. 2 more lessons this month gets 5% of the month back as credit.',
    );
    expect(OFFER_COPY.monthlyProgress({ ...row, expected: 8 })).toMatch(
      /^Your child is on track for 8 lessons/,
    );
  });

  it('rounds the top-up bonus half up, as the API does', () => {
    expect(topUpBonusMinor(20_010, 250)).toBe(500);
    expect(topUpBonusMinor(20_020, 250)).toBe(501);
    const bonus = {
      label: 'Top-up bonus',
      basisPoints: 500,
      minAmountMinor: 10_000,
      usedThisMonth: false,
    };
    expect(OFFER_COPY.topUpBonus(bonus, 20_000, money)).toBe(
      'Top-up bonus: you get $10.00 extra credit with this top-up.',
    );
    expect(OFFER_COPY.topUpBonus(bonus, 5_000, money)).toBe(
      'Top-up bonus: add $100.00 or more to get 5% extra credit, once a month.',
    );
  });
});

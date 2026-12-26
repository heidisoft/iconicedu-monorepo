import { withAcademyMargin } from './lesson-charge.reader';

describe('withAcademyMargin (ADR-035 phase 3)', () => {
  const price = {
    familyPriceMinor: 3850,
    tutorPayMinor: 3077,
    marginMinor: 773,
    discountMinor: 0,
  };
  const fx = { payCurrency: 'USD', billingCurrency: 'AUD', rate: '0.65', rateId: 'fx-1' };

  it('keeps the margin in the academy currency at the locked month rate', () => {
    expect(
      withAcademyMargin(
        price,
        'AUD',
        {
          currency: 'AUD',
          academy: { currency: 'USD', fx: new Map([['2027-01-12', fx]]) },
        },
        '2027-01-12',
      ),
    ).toEqual({
      ...price,
      academyCurrency: 'USD',
      academyFxRateId: 'fx-1',
      marginAcademyMinor: 502,
    });
  });

  it('leaves academy-currency charges, and months without a locked rate, unchanged', () => {
    expect(withAcademyMargin(price, 'USD', { currency: 'USD' }, '2027-01-12')).toBe(
      price,
    );
    const estimate = { ...fx, rateId: undefined };
    expect(
      withAcademyMargin(
        price,
        'AUD',
        {
          currency: 'AUD',
          academy: { currency: 'USD', fx: new Map([['2027-01-12', estimate]]) },
        },
        '2027-01-12',
      ),
    ).toBe(price);
  });
});

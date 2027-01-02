import { academyTotals, chargeInAcademy } from './academy-currency-figures';

// The academy reports in USD; this family pays in AUD.
const aud = {
  currency: 'AUD',
  familyPriceMinor: 6950,
  marginMinor: 796,
  marginAcademyMinor: 517,
  monthRate: '0.65',
  quoteRate: '0.66',
};

describe('chargeInAcademy (ADR-035 phase 3b)', () => {
  it('keeps a charge in the academy currency as it is', () => {
    expect(
      chargeInAcademy(
        { ...aud, currency: 'USD', marginAcademyMinor: null, monthRate: null },
        'USD',
      ),
    ).toEqual({ familyPriceMinor: 6950, marginMinor: 796, exchangeMinor: 0 });
  });

  it('converts at the month rate and shows what the move since the quote cost', () => {
    // A$69.50 is US$45.18 at 0.65, but was US$45.87 at the quoted 0.66.
    expect(chargeInAcademy(aud, 'USD')).toEqual({
      familyPriceMinor: 4518,
      marginMinor: 517,
      exchangeMinor: -69,
    });
    expect(chargeInAcademy({ ...aud, quoteRate: '0.64' }, 'USD')).toMatchObject({
      exchangeMinor: 70,
    });
  });

  it('has no exchange difference for a lesson priced at the month rate', () => {
    expect(chargeInAcademy({ ...aud, quoteRate: '0.65' }, 'USD')).toMatchObject({
      exchangeMinor: 0,
    });
    expect(chargeInAcademy({ ...aud, quoteRate: null }, 'USD')).toMatchObject({
      exchangeMinor: 0,
    });
  });

  it('never guesses a charge whose month has no locked rate', () => {
    expect(chargeInAcademy({ ...aud, marginAcademyMinor: null }, 'USD')).toBeNull();
    expect(chargeInAcademy({ ...aud, monthRate: null }, 'USD')).toBeNull();
  });
});

describe('academyTotals', () => {
  it('adds every converted charge and counts the rest', () => {
    expect(
      academyTotals(
        [
          { ...aud, currency: 'USD', familyPriceMinor: 4500, marginMinor: 500 },
          aud,
          { ...aud, monthRate: null },
        ],
        'USD',
      ),
    ).toEqual({
      currency: 'USD',
      familyPriceMinor: 9018,
      marginMinor: 1017,
      exchangeMinor: -69,
      unconvertedCount: 1,
    });
  });
});

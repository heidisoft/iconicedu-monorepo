import { priceLessons, slotQuoteVersion } from './weekly-slot-pricing';

function quotesWith(version: string, tutorRateMinor: number, marginMinor: number) {
  return new Map([
    [
      '2027-01-05',
      {
        version,
        snapshot: {
          lessonDate: '2027-01-05',
          tutorRateSettingId: `rate-${tutorRateMinor}`,
          marginSettingId: `margin-${marginMinor}`,
          familySubtotalMinor: tutorRateMinor + marginMinor,
        },
      },
    ],
  ]) as unknown as Parameters<typeof priceLessons>[2];
}

const lessons = [
  { startAt: '2027-01-05T17:00:00.000Z', endAt: '2027-01-05T18:00:00.000Z' },
];

function versionFor(quotes: Parameters<typeof priceLessons>[2]) {
  const priced = priceLessons(lessons, 'UTC', quotes)!;
  return {
    priced,
    version: slotQuoteVersion({
      tutorProfileId: 'tutor-a',
      recurrenceWeekday: 'TU',
      recurrenceLocalTime: '12:00',
      recurrenceTimezone: 'UTC',
      currency: 'USD',
      paymentOption: 'pay_after',
      trialPriceMinor: null,
      durationMinutes: 60,
      ...priced,
    }),
  };
}

function versionWithRecurrence(
  recurrence: Partial<{
    recurrenceWeekday: string;
    recurrenceLocalTime: string;
    recurrenceTimezone: string;
  }> = {},
) {
  const priced = priceLessons(lessons, 'UTC', quotesWith('v1', 4000, 500))!;
  return slotQuoteVersion({
    tutorProfileId: 'tutor-a',
    recurrenceWeekday: 'TU',
    recurrenceLocalTime: '12:00',
    recurrenceTimezone: 'UTC',
    currency: 'USD',
    paymentOption: 'pay_after',
    trialPriceMinor: null,
    durationMinutes: 60,
    ...priced,
    ...recurrence,
  });
}

describe('weekly slot pricing provenance', () => {
  it('keeps the settings behind each price apart from what families see', () => {
    const { priced } = versionFor(quotesWith('v1', 4000, 500));
    expect(priced.lessons).toEqual([
      { ...lessons[0], billingDate: '2027-01-05', priceMinor: 4500 },
    ]);
    expect(priced.pricing[0]).toMatchObject({
      billingDate: '2027-01-05',
      pricingVersion: 'v1',
      snapshot: { tutorRateSettingId: 'rate-4000', marginSettingId: 'margin-500' },
    });
  });

  it('changes the quote version when the rate and margin change at the same family price', () => {
    const before = versionFor(quotesWith('v1', 4000, 500));
    const after = versionFor(quotesWith('v2', 4200, 300));
    expect(after.priced.lessons[0]!.priceMinor).toBe(
      before.priced.lessons[0]!.priceMinor,
    );
    expect(after.version).not.toBe(before.version);
  });

  it.each([
    ['weekday', { recurrenceWeekday: 'WE' }],
    ['wall-clock time', { recurrenceLocalTime: '13:00' }],
    ['timezone', { recurrenceTimezone: 'America/New_York' }],
  ])('binds the selected family recurrence %s into the quote', (_label, change) => {
    expect(versionWithRecurrence(change)).not.toBe(versionWithRecurrence());
  });

  it('keeps the quote stable for the same family recurrence', () => {
    expect(versionWithRecurrence()).toBe(versionWithRecurrence());
  });

  it('refuses to price a slot when any lesson has no quote', () => {
    expect(priceLessons(lessons, 'UTC', new Map() as never)).toBeNull();
  });
});

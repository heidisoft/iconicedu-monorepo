import { bookingCheckoutBreakdown } from './checkout-price-breakdown';
import type { LessonPricingProvenance } from './weekly-slot-pricing';

const FIRST = '2027-01-05T17:00:00.000Z';
const SECOND = '2027-01-12T17:00:00.000Z';
const LATER = '2027-01-19T17:00:00.000Z';

function provenance(
  startAt: string,
  snapshot: Partial<LessonPricingProvenance['snapshot']>,
): LessonPricingProvenance {
  return {
    startAt,
    billingDate: startAt.slice(0, 10),
    pricingVersion: 'v1',
    snapshot: {
      discountMinor: 0,
      taxMinor: 0,
      ...snapshot,
    } as LessonPricingProvenance['snapshot'],
  };
}

const lesson = (startAt: string, priceMinor: number, taxMinor?: number) => ({
  startAt,
  endAt: startAt,
  priceMinor,
  ...(taxMinor ? { taxMinor } : {}),
});

describe('bookingCheckoutBreakdown (ADR-009)', () => {
  it('sums discounts by label, the introductory offer, and tax over the covered lessons only', () => {
    const breakdown = bookingCheckoutBreakdown(
      {
        lessons: [
          lesson(FIRST, 1_100, 100),
          lesson(SECOND, 2_200, 200),
          lesson(LATER, 2_200, 200),
        ],
        pricing: [
          provenance(FIRST, {
            discountMinor: 1_500,
            discounts: [
              {
                settingId: 's1',
                scope: 'subject',
                label: 'Launch offer',
                discountMinor: 500,
              },
            ],
            taxMinor: 100,
            taxLabel: 'GST',
          }),
          provenance(SECOND, {
            discountMinor: 500,
            discounts: [
              {
                settingId: 's1',
                scope: 'subject',
                label: 'Launch offer',
                discountMinor: 500,
              },
            ],
            taxMinor: 200,
            taxLabel: 'GST',
          }),
          provenance(LATER, {
            discountMinor: 500,
            discounts: [
              {
                settingId: 's1',
                scope: 'subject',
                label: 'Launch offer',
                discountMinor: 500,
              },
            ],
          }),
        ],
      },
      { coveredLessonStarts: [FIRST, SECOND], availableCreditAppliedMinor: 300 },
    );

    expect(breakdown).toEqual({
      discounts: [
        { label: 'Launch offer', amountMinor: 1_000 },
        { label: 'Introductory offer', amountMinor: 1_000 },
      ],
      taxMinor: 300,
      taxLabel: 'GST',
      creditAppliedMinor: 300,
    });
  });

  it('names an unlabelled discount by its scope and omits tax when none applies', () => {
    const breakdown = bookingCheckoutBreakdown(
      {
        lessons: [lesson(FIRST, 1_000)],
        pricing: [
          provenance(FIRST, {
            discountMinor: 200,
            discounts: [{ settingId: 's2', scope: 'organization', discountMinor: 200 }],
          }),
        ],
      },
      { coveredLessonStarts: [FIRST], availableCreditAppliedMinor: 0 },
    );

    expect(breakdown).toEqual({
      discounts: [{ label: 'Discount', amountMinor: 200 }],
      taxMinor: 0,
      taxLabel: null,
    });
  });
});

import {
  addBusinessDays,
  planRefundPortions,
  portionStatusFor,
  refundComplete,
} from './credit-refund-plan';

const source = (
  postingId: string,
  remainingMinor: number,
  day: number,
  credit: 'paid' | 'promo' = 'paid',
) => ({
  postingId,
  credit,
  remainingMinor,
  createdAt: new Date(Date.UTC(2027, 0, day)),
});

describe('addBusinessDays', () => {
  it('skips weekends', () => {
    // Thursday 7 Jan 2027 + 5 business days = Thursday 14 Jan.
    expect(addBusinessDays(new Date('2027-01-07T10:00:00Z'), 5).toISOString()).toBe(
      '2027-01-14T10:00:00.000Z',
    );
    // Saturday + 1 business day = Monday.
    expect(addBusinessDays(new Date('2027-01-09T10:00:00Z'), 1).toISOString()).toBe(
      '2027-01-11T10:00:00.000Z',
    );
  });
});

describe('planRefundPortions', () => {
  const sources = [
    source('older', 4500, 1),
    source('newer', 3000, 5),
    source('promo', 9000, 6, 'promo'),
  ];

  it('returns money to the newest purchase first and never refunds promotional credit', () => {
    expect(planRefundPortions(sources, 5000)).toEqual([
      { sourcePostingId: 'newer', amount: 3000 },
      { sourcePostingId: 'older', amount: 2000 },
    ]);
  });

  it('can be limited to one purchase, as an automatic refund of a lapsed payment is', () => {
    expect(planRefundPortions(sources, 4500, 'older')).toEqual([
      { sourcePostingId: 'older', amount: 4500 },
    ]);
  });

  it('refuses more than the refundable paid credit', () => {
    expect(() => planRefundPortions(sources, 8000)).toThrow(RangeError);
    expect(() => planRefundPortions(sources, 0)).toThrow(RangeError);
  });
});

describe('refund status', () => {
  it('is complete only when every portion reached the family', () => {
    expect(refundComplete([{ status: 'succeeded' }, { status: 'paid_out' }])).toBe(true);
    expect(refundComplete([{ status: 'succeeded' }, { status: 'pending' }])).toBe(false);
    expect(refundComplete([])).toBe(false);
  });
  it('sends a failed provider refund to staff for a manual payout', () => {
    expect(portionStatusFor('failed')).toBe('manual_payout_required');
    expect(portionStatusFor('succeeded')).toBe('succeeded');
    expect(portionStatusFor('pending')).toBe('pending');
  });
});

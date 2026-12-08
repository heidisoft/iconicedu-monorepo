import {
  applyLines,
  emptyBalances,
  outflowOf,
  planAllocations,
  planLedgerLines,
  planReversalLines,
  type LedgerLine,
} from './credit-ledger';

const sum = (lines: LedgerLine[]) =>
  lines.reduce((total, line) => total + line.amount, 0);

describe('planLedgerLines', () => {
  it('produces balanced lines for every operation', () => {
    const balances = { ...emptyBalances(), paid_available: 9000, promo_available: 2000 };
    const lesson = { paidMinor: 4000, promoMinor: 500 };
    const operations = [
      { type: 'purchase', amountMinor: 4500 },
      { type: 'promotional_grant', amountMinor: 2000 },
      { type: 'reservation', amountMinor: 4500 },
      { type: 'release' },
      { type: 'use' },
      { type: 'refund', amountMinor: 1000 },
      { type: 'applied_to_bill', amountMinor: 3000 },
      { type: 'staff_adjustment', credit: 'paid', deltaMinor: -500 },
    ] as const;
    for (const operation of operations) {
      const lines = planLedgerLines(operation, balances, lesson);
      expect(lines.length).toBeGreaterThanOrEqual(2);
      expect(sum(lines)).toBe(0);
    }
  });

  it('reserves paid credit before promotional credit', () => {
    const balances = { ...emptyBalances(), paid_available: 3000, promo_available: 2000 };
    expect(planLedgerLines({ type: 'reservation', amountMinor: 4500 }, balances)).toEqual(
      [
        { bucket: 'paid_available', amount: -3000 },
        { bucket: 'paid_reserved', amount: 3000 },
        { bucket: 'promo_available', amount: -1500 },
        { bucket: 'promo_reserved', amount: 1500 },
      ],
    );
  });

  it('refuses a reservation that available credit cannot cover', () => {
    const balances = { ...emptyBalances(), paid_available: 1000, promo_available: 500 };
    expect(() =>
      planLedgerLines({ type: 'reservation', amountMinor: 1600 }, balances),
    ).toThrow('Insufficient available credit');
  });

  it('never refunds promotional credit as cash', () => {
    const balances = { ...emptyBalances(), paid_available: 1000, promo_available: 5000 };
    expect(() =>
      planLedgerLines({ type: 'refund', amountMinor: 1500 }, balances),
    ).toThrow('Insufficient available credit');
  });

  it('uses or releases exactly the credit reserved for the lesson', () => {
    const lesson = { paidMinor: 4000, promoMinor: 500 };
    expect(planLedgerLines({ type: 'use' }, emptyBalances(), lesson)).toEqual([
      { bucket: 'paid_reserved', amount: -4000 },
      { bucket: 'recognized', amount: 4000 },
      { bucket: 'promo_reserved', amount: -500 },
      { bucket: 'recognized', amount: 500 },
    ]);
    expect(planLedgerLines({ type: 'release' }, emptyBalances(), lesson)).toEqual([
      { bucket: 'paid_reserved', amount: -4000 },
      { bucket: 'paid_available', amount: 4000 },
      { bucket: 'promo_reserved', amount: -500 },
      { bucket: 'promo_available', amount: 500 },
    ]);
  });

  it('refuses to use a lesson with nothing reserved, so a replay cannot charge twice', () => {
    expect(() => planLedgerLines({ type: 'use' }, emptyBalances())).toThrow(
      'No credit is reserved for this lesson',
    );
  });

  it('rejects zero, fractional and unsafe amounts', () => {
    for (const amountMinor of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() =>
        planLedgerLines({ type: 'purchase', amountMinor }, emptyBalances()),
      ).toThrow(RangeError);
    }
  });

  it('reverses a posting exactly', () => {
    const original = planLedgerLines(
      { type: 'purchase', amountMinor: 4500 },
      emptyBalances(),
    );
    const reversal = planReversalLines(original);
    expect(applyLines(applyLines(emptyBalances(), original), reversal)).toEqual(
      emptyBalances(),
    );
  });
});

describe('outflowOf', () => {
  it('traces only credit that leaves the family', () => {
    const balances = { ...emptyBalances(), paid_available: 5000 };
    expect(
      outflowOf(planLedgerLines({ type: 'reservation', amountMinor: 4000 }, balances)),
    ).toEqual({
      paid: 0,
      promo: 0,
    });
    expect(
      outflowOf(
        planLedgerLines({ type: 'use' }, balances, { paidMinor: 4000, promoMinor: 500 }),
      ),
    ).toEqual({ paid: 4000, promo: 500 });
    expect(
      outflowOf(planLedgerLines({ type: 'refund', amountMinor: 1000 }, balances)),
    ).toEqual({
      paid: 1000,
      promo: 0,
    });
  });
});

describe('planAllocations', () => {
  const sources = [
    {
      postingId: 'p-old',
      credit: 'paid' as const,
      remainingMinor: 3000,
      createdAt: new Date('2026-12-01'),
    },
    {
      postingId: 'p-new',
      credit: 'paid' as const,
      remainingMinor: 2000,
      createdAt: new Date('2026-12-05'),
    },
    {
      postingId: 'promo',
      credit: 'promo' as const,
      remainingMinor: 1000,
      createdAt: new Date('2026-11-01'),
    },
  ];

  it('uses the oldest paid credit first for lessons', () => {
    expect(planAllocations(sources, { paid: 4000, promo: 500 }, 'oldest_first')).toEqual([
      { sourcePostingId: 'p-old', amount: 3000 },
      { sourcePostingId: 'p-new', amount: 1000 },
      { sourcePostingId: 'promo', amount: 500 },
    ]);
  });

  it('refunds the newest purchase first', () => {
    expect(planAllocations(sources, { paid: 2500, promo: 0 }, 'newest_first')).toEqual([
      { sourcePostingId: 'p-new', amount: 2000 },
      { sourcePostingId: 'p-old', amount: 500 },
    ]);
  });

  it('refuses an outflow larger than its funding', () => {
    expect(() =>
      planAllocations(sources, { paid: 6000, promo: 0 }, 'oldest_first'),
    ).toThrow('Unfunded paid credit outflow');
  });
});
